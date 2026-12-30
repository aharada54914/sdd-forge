#!/usr/bin/env node
/**
 * Unified deterministic runner for SDD Core's sdd-gate (v2 Lightweight Guardrails).
 * Uses the packaged domain validator for features with a Concept Test record.
 *
 * Runs in one invocation:
 *   1. Task precondition check (Approval: Approved, Status: Implementation Complete|Done)
 *   2. Spec Drift check (checkSpecDrift — catches silent goalpost moving)
 *   3. Placeholder scan on changed code files (tracked + untracked)
 *   4. Non-functional static sensors (SQL destructive DDL / unguarded UPDATE/DELETE,
 *      Cloud wildcard IAM / open admin ports, hardcoded secrets)
 *   5. Risk: high Provisional OQ-NNN fail-closed check
 *   6. Project verification commands (--cmd "label=command")
 *   7. Non-fatal telemetry logging to .sdd/factory-metrics.jsonl
 *
 * Usage:
 *   node run-sdd-gate.mjs --feature <feature> --task <T-NNN> [--root <dir>]
 *                         [--cmd "label=command"] [--changed-files "a.js,b.js"] [--base <git-ref>]
 *                         [--baseline <path>] [--output <json-path>]
 *                         [--skip-drift] [--skip-sensors]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkAntiTampering, checkSpecDrift, readProtectedDiff } from './check-spec-drift.mjs';
import {
  assertValidFeatureName,
  createFsReadonlyIo,
  loadGuardrailsConfig,
  normalizeNewlines,
  normalizeRelPath,
  resolveExplicitOrAutoRoot,
  isMainModule,
} from './guardrails-lib.mjs';
import { checkWriteScope } from './check-traceability.mjs';
import { mergeOpenQuestions, parseOpenQuestions } from './render-decision-view.mjs';
import { profilePhase, recordStartup } from './runtime-profile.mjs';
import { openScanCache } from './scan-cache.mjs';
import { runAgentLint } from './run-agent-lint.mjs';
import { discoverStateMachines, requiresFormalCheck } from './discover-state-machines.mjs';
import { runFormalGate } from './run-formal-gate.mjs';
import { runSecurityGate } from './run-security-gate.mjs';
import { acquireLock, releaseLock } from './task-lock.mjs';
import { extractScopePaths, isApprovedValue, normalizeRiskTier, taskEvidenceInputs } from './v2-readonly-core.mjs';
import { escapeRegExp, globToRegExp, splitSpecAmendments } from './v2-pure-lib.mjs';

const SAMPLE_COUNT = 20;
const DEFAULT_RATIO = 1.10;
const PROTECTED_INPUTS = ['contracts/**', 'tests/golden/**', 'nfr-budget.json', '**/nfr-budget.json'];

function git(root, args) {
  return execFileSync('git', ['-c', `core.hooksPath=${os.devNull}`, ...args], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
  }).trimEnd();
}

function immutableChanges(projectRoot, baseRef, budgetFile) {
  const { revision, changedEntries } = readProtectedDiff(projectRoot, baseRef, [...PROTECTED_INPUTS, budgetFile]);
  const paths = changedEntries.map(entry => entry.relPath).filter(rel =>
    rel.startsWith('contracts/') || rel.startsWith('tests/golden/') ||
    path.posix.basename(rel) === 'nfr-budget.json' || rel === budgetFile);
  return { revision, paths: [...new Set(paths)].sort() };
}

function readBudget(checkout, rel, explicit) {
  const file = path.resolve(checkout, rel);
  if (!explicit && !fs.existsSync(file)) return {};
  if (fs.realpathSync(file) !== file || !fs.statSync(file).isFile()) throw new Error('Invalid rebuilt NFR budget file');
  const budget = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!budget || typeof budget !== 'object' || Array.isArray(budget)) throw new Error('Invalid NFR budget');
  for (const key of ['max_duration_ms', 'max_regression_ratio']) {
    if (key in budget && !(Number.isFinite(budget[key]) && budget[key] > 0)) throw new Error(`Invalid NFR budget: ${key}`);
  }
  return budget;
}

function withFilePair(paths, flags, action) {
  const first = fs.openSync(paths[0], flags, 0o600);
  try {
    const second = fs.openSync(paths[1], flags, 0o600);
    try {
      return action(first, second);
    } finally {
      fs.closeSync(second);
    }
  } finally {
    fs.closeSync(first);
  }
}

function measure(cmd, cwd, deadline, files) {
  return withFilePair(files, 'w', (stdout, stderr) => {
    const start = performance.now();
    if (start >= deadline) throw new Error('Rebuild sampling exceeded its five-minute budget');
    const res = spawnSync(cmd, {
      cwd, shell: true, timeout: Math.ceil(Math.min(120000, deadline - start)),
      stdio: ['ignore', stdout, stderr],
    });
    const durationMs = performance.now() - start;
    if (res.error) throw new Error('Rebuild command execution failed: ' + res.error.message);
    if (res.status === null) throw new Error('Rebuild command terminated by signal: ' + res.signal);
    return { durationMs, exitCode: res.status };
  });
}

function readBlock(fd, buffer, size) {
  let offset = 0;
  while (offset < size) {
    const count = fs.readSync(fd, buffer, offset, size - offset, null);
    if (count === 0) throw new Error('Rebuild output ended before the recorded size');
    offset += count;
  }
}

function sameOutput(first, second, deadline) {
  return withFilePair([first, second], 'r', (a, b) => {
    const size = fs.fstatSync(a).size;
    if (size !== fs.fstatSync(b).size) return false;
    if (size === 0) return true;
    const left = Buffer.allocUnsafe(Math.min(65536, size));
    const right = Buffer.allocUnsafe(left.length);
    for (let offset = 0; offset < size; offset += left.length) {
      if (performance.now() >= deadline) throw new Error('Rebuild sampling exceeded its five-minute budget');
      const count = Math.min(left.length, size - offset);
      readBlock(a, left, count);
      readBlock(b, right, count);
      if (!left.subarray(0, count).equals(right.subarray(0, count))) return false;
    }
    return true;
  });
}

function summarize(durations, exitCode) {
  const sorted = [...durations].sort((a, b) => a - b);
  const p95Ms = sorted[Math.ceil(sorted.length * 0.95) - 1];
  return { exitCode, durationMs: p95Ms, p95Ms, samples: sorted.length };
}

function compareCommands(baselineCmd, candidateCmd, baselineRoot, projectRoot, budget, temp) {
  const deadline = performance.now() + 300000;
  const baselineTimes = [];
  const candidateTimes = [];
  const oldFiles = ['baseline.stdout', 'baseline.stderr'].map(name => path.join(temp, name));
  const newFiles = ['candidate.stdout', 'candidate.stderr'].map(name => path.join(temp, name));
  let oldRun, newRun, differentialMatched;
  for (let index = 0; index < SAMPLE_COUNT; index++) {
    // Alternate order so a systematically warmer second run does not favor one side.
    if (index % 2 === 0) oldRun = measure(baselineCmd, baselineRoot, deadline, oldFiles);
    newRun = measure(candidateCmd, projectRoot, deadline, newFiles);
    if (index % 2 !== 0) oldRun = measure(baselineCmd, baselineRoot, deadline, oldFiles);
    baselineTimes.push(oldRun.durationMs);
    candidateTimes.push(newRun.durationMs);
    differentialMatched = oldRun.exitCode === 0 && newRun.exitCode === 0 &&
      sameOutput(oldFiles[0], newFiles[0], deadline) && sameOutput(oldFiles[1], newFiles[1], deadline);
    if (!differentialMatched) break;
  }
  const baseline = summarize(baselineTimes, oldRun.exitCode);
  const candidate = summarize(candidateTimes, newRun.exitCode);
  const nfrViolations = [];
  const ratio = budget.max_regression_ratio ?? DEFAULT_RATIO;
  if (candidate.samples === SAMPLE_COUNT) {
    if (candidate.p95Ms > baseline.p95Ms * ratio) nfrViolations.push(`Candidate p95 exceeds ${ratio}x baseline`);
    if (candidate.p95Ms > (budget.max_duration_ms ?? Infinity)) nfrViolations.push('Candidate p95 exceeds max_duration_ms');
  }
  const nfrPassed = candidate.samples === SAMPLE_COUNT && nfrViolations.length === 0;
  return { baseline, candidate, differentialMatched, nfrPassed, nfrViolations, passed: differentialMatched && nfrPassed };
}

/** Run the old command at the actual Git revision and the new command in the candidate tree. */
export function runRebuildDifferentialCheck({ projectRoot, baseRef = 'HEAD', baselineCmd, candidateCmd, nfrBudgetPath = null }) {
  const failure = { passed: false, differentialMatched: false, nfrPassed: false, immutablePaths: [] };
  if (!baselineCmd || !candidateCmd) return { ...failure, error: 'rebuild mode requires both --baseline-cmd and --candidate-cmd' };
  try {
    const budgetPath = path.resolve(projectRoot, nfrBudgetPath || 'nfr-budget.json');
    const canonicalParent = fs.realpathSync(path.dirname(budgetPath));
    const rel = path.relative(fs.realpathSync(projectRoot), path.join(canonicalParent, path.basename(budgetPath))).split(path.sep).join('/');
    if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) throw new Error('NFR budget must be inside the project');
    const before = immutableChanges(projectRoot, baseRef || 'HEAD', rel);
    if (before.paths.length) return { ...failure, immutablePaths: before.paths };
    const prefix = git(projectRoot, ['rev-parse', '--show-prefix']);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-rebuild-'));
    const checkout = path.join(fs.realpathSync(temp), 'baseline');
    try {
      git(projectRoot, ['worktree', 'add', '--quiet', '--detach', checkout, before.revision]);
      try {
        const baselineRoot = path.join(checkout, prefix);
        const budget = readBudget(baselineRoot, rel, nfrBudgetPath !== null);
        const report = compareCommands(baselineCmd, candidateCmd, baselineRoot, projectRoot, budget, temp);
        const after = immutableChanges(projectRoot, before.revision, rel);
        return { ...report, immutablePaths: after.paths, passed: report.passed && after.paths.length === 0 };
      } finally {
        git(projectRoot, ['worktree', 'remove', '--force', checkout]);
      }
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  } catch (err) {
    return { ...failure, error: err.message };
  }
}

// The detector is itself scanned. Keep the expression distinct from the text it matches.
const PLACEHOLDER_RE =
  /\bTODO\b|\bFIXME\b|\bTBD\b|NotImplemented(?:Error)|throw\s+new\s+Error\(\s*['"]Not implemented|unimplemented!\(\)/;
const MAX_OUTPUT_CHARS = 8192;

const SECRET_SENSOR_RULES = [
  { id: 'SECRET_AWS_KEY', re: /\bAKIA[0-9A-Z]{16}\b/, msg: 'Hardcoded AWS Access Key ID detected' },
  { id: 'SECRET_PRIVATE_KEY', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, msg: 'Private key material detected' },
  { id: 'SECRET_AZURE_KEY', re: /AccountKey=[A-Za-z0-9+/=]{20,}/, msg: 'Hardcoded Azure Storage AccountKey detected' },
];

const SQL_DESTRUCTIVE_RE = /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA|COLUMN)|TRUNCATE\s+(?:TABLE\s+)?[A-Za-z0-9_."`[\]]+)\b/i;

const CLOUD_WILDCARD_IAM_RE =
  /(?:["']?Action["']?|actions|dataActions)\s*[:=]\s*(?:['"]\*['"]|\[[^\]]*['"]\*['"][^\]]*\]|\r?\n[ \t]*-[ \t]*['"]?\*['"]?(?:[ \t]*$|\r?\n))/m;

const PUBLIC_CIDR_RE =
  /(?:0\.0\.0\.0\/0|::\/0|Peer\.anyIpv[46]\(\)|sourceAddressPrefix\s*[:=]\s*['"]\*['"])/i;

const ADMIN_PORT_RE =
  /(?:(?:from_?port|to_?port|port|Port\.tcp|destinationPortRange|destinationPortRanges|portRange)\s*[:=(]\s*['"\[]?(?:22|3389)\b|\b(?:ssh|rdp|port)\b[^0-9\n]{0,12}(?:22|3389)\b)/i;

function truncateTail(text) {
  const s = String(text || '');
  if (s.length <= MAX_OUTPUT_CHARS) return s;
  return `...[truncated ${s.length - MAX_OUTPUT_CHARS} chars]...\n${s.slice(-MAX_OUTPUT_CHARS)}`;
}

export function parseTaskBlock(tasksContent, taskId) {
  const { beforeAmendments, afterAmendments } = splitSpecAmendments(tasksContent || '');
  const body = afterAmendments ? `${beforeAmendments}\n\n${afterAmendments}` : beforeAmendments;
  const escaped = escapeRegExp(taskId);
  // The ID must end at whitespace or end of line, exactly like the planner and
  // MCP (parseTasksSummary): `T-001` must never match `## T-001.1` (#821).
  const headerRe = new RegExp(`^##[ \\t]+${escaped}(?:[ \\t].*)?$`, 'im');
  const match = headerRe.exec(body);
  if (!match) return null;

  const rest = body.slice(match.index + match[0].length);
  const nextH2 = /^##[ \t]+\S/m.exec(rest);
  const block = nextH2 ? rest.slice(0, nextH2.index) : rest;

  const approvalMatch = block.match(/^[ \t]*Approval:[ \t]*(.+)$/m);
  const statusMatch = block.match(/^[ \t]*Status:[ \t]*(.+)$/m);
  const riskMatch = block.match(/^[ \t]*Risk:[ \t]*(.+)$/m);

  return {
    taskId: taskId.toUpperCase(),
    approval: approvalMatch ? approvalMatch[1].trim() : null,
    status: statusMatch ? statusMatch[1].trim() : null,
    // Same tiering as the planner and MCP: legacy `critical` is `high` (#824).
    risk: normalizeRiskTier(riskMatch ? riskMatch[1] : '', 'standard'),
    scopePaths: extractScopePaths(block),
    formalRequired: requiresFormalCheck(block),
  };
}

/**
 * Single-invocation Git status parser using `--porcelain=v2 -z` (ADR-0055).
 * Returns tracked/modified/renamed/untracked paths relative to the Git repo root.
 */
export function readGitStatusPorcelainV2(projectRoot) {
  const out = execFileSync(
    'git',
    ['-c', 'core.quotePath=false', 'status', '--porcelain=v2', '-z', '--untracked-files=all'],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  const tokens = out.split('\0');
  const paths = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry) continue;
    if (entry.startsWith('? ') || entry.startsWith('! ')) {
      paths.push(entry.slice(2));
    } else if (entry.startsWith('1 ')) {
      const parts = entry.split(' ');
      if (parts.length >= 9) paths.push(parts.slice(8).join(' '));
    } else if (entry.startsWith('2 ')) {
      const parts = entry.split(' ');
      if (parts.length >= 10) paths.push(parts.slice(9).join(' '));
      // Rename/copy entries are followed by an extra NUL-terminated original path token.
      i += 1;
    } else if (entry.startsWith('u ')) {
      const parts = entry.split(' ');
      if (parts.length >= 11) paths.push(parts.slice(10).join(' '));
    }
  }
  return paths;
}

/**
 * Single-invocation Git blob reader using `git cat-file --batch` (ADR-0055).
 * Reads multiple object IDs in one process instead of spawning `cat-file blob` per OID.
 */
export function readGitBlobsBatch(projectRoot, oids, { env = null } = {}) {
  const list = Array.isArray(oids) ? oids.filter((o) => typeof o === 'string' && /^[0-9a-f]{40,64}$/i.test(o)) : [];
  const blobs = new Map();
  if (list.length === 0) return blobs;
  const cleanEnv =
    env || Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const raw = execFileSync(
    'git',
    ['--no-replace-objects', '--literal-pathspecs', '-C', projectRoot, 'cat-file', '--batch'],
    {
      input: `${list.join('\n')}\n`,
      env: cleanEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  let offset = 0;
  let idx = 0;
  while (offset < raw.length && idx < list.length) {
    const nl = raw.indexOf(0x0a, offset);
    if (nl === -1) break;
    const header = raw.subarray(offset, nl).toString('utf8');
    offset = nl + 1;
    const requestedOid = list[idx++];
    if (header.endsWith(' missing')) continue;
    const parts = header.split(' ');
    const size = Number.parseInt(parts[2] || '', 10);
    if (!Number.isFinite(size) || size < 0) break;
    blobs.set(requestedOid, raw.subarray(offset, offset + size).toString('utf8'));
    offset += size + 1; // trailing LF after each object payload
  }
  return blobs;
}

/**
 * Async file collector using native `fs.promises.glob` with optional timeout signal (ADR-0055).
 */
export async function collectFilesWithGlob(projectRoot, patterns, { timeoutMs = 30000 } = {}) {
  const list = Array.isArray(patterns) ? patterns : [patterns];
  const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : null;
  const collected = new Set();
  for (const pattern of list) {
    if (signal?.aborted) throw signal.reason || new Error('Glob scan timed out');
    for await (const entry of fs.promises.glob(pattern, { cwd: projectRoot })) {
      if (signal?.aborted) throw signal.reason || new Error('Glob scan timed out');
      collected.add(normalizeRelPath(entry));
    }
  }
  return [...collected].sort();
}

/**
 * Concurrency-bounded async placeholder scanner using `node:sqlite` incremental
 * scan cache and `AbortSignal.timeout()` (ADR-0055).
 */
export async function scanPlaceholdersAsync(
  projectRoot,
  changedFiles,
  { concurrency = 16, timeoutMs = 30000, scanCache = null } = {},
) {
  const targets = changedFiles.filter(isPlaceholderScanTarget);
  const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : null;
  const ownCache = !scanCache;
  const cache = scanCache || openScanCache(projectRoot);
  const findings = [];
  let cursor = 0;

  async function worker() {
    while (cursor < targets.length) {
      if (signal?.aborted) throw signal.reason || new Error('Placeholder scan timed out');
      const rel = targets[cursor++];
      const abs = path.join(projectRoot, rel);
      let stat;
      try {
        stat = await fs.promises.stat(abs);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const cached = cache.get(rel, 'placeholders:v1', stat.mtimeMs, stat.size);
      if (Array.isArray(cached)) {
        findings.push(...cached);
        continue;
      }
      const raw = await fs.promises.readFile(abs, { encoding: 'utf8', signal: signal || undefined });
      const lines = normalizeNewlines(raw).split('\n');
      const fileFindings = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (PLACEHOLDER_RE.test(lines[i])) {
          fileFindings.push({ file: rel, line: i + 1, text: lines[i].trim().slice(0, 160) });
        }
      }
      cache.set(rel, 'placeholders:v1', stat.mtimeMs, stat.size, fileFindings);
      findings.push(...fileFindings);
    }
  }

  try {
    const workerCount = Math.max(1, Math.min(concurrency, targets.length || 1));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  } finally {
    if (ownCache) cache.close();
  }

  findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return {
    passed: findings.length === 0,
    scannedFiles: targets,
    findings,
  };
}

export function discoverChangedFiles(projectRoot, explicitFiles, { baseRef = null } = {}) {
  if (Array.isArray(explicitFiles) && explicitFiles.length > 0) {
    return [...new Set(explicitFiles.map((f) => normalizeRelPath(f)).filter(Boolean))];
  }
  // Fast single-process path when checking uncommitted changes against HEAD (#ADR-0055).
  if (baseRef === null) {
    try {
      const prefix = execFileSync('git', ['rev-parse', '--show-prefix'], {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      const rawPaths = readGitStatusPorcelainV2(projectRoot);
      const files = new Set();
      for (const entry of rawPaths) {
        let rel = normalizeRelPath(entry);
        if (!rel) continue;
        if (prefix) {
          if (!rel.startsWith(prefix)) continue;
          rel = normalizeRelPath(rel.slice(prefix.length));
        }
        if (rel) files.add(rel);
      }
      return [...files];
    } catch {
      // Fall through to diff/ls-files fallback if git status cannot run
    }
  }
  // Default: uncommitted changes against HEAD. --base <ref> widens it to every
  // change since that commit, for a task that committed part of its work
  // before the gate ran (#826). History is never widened implicitly.
  let diffBase = 'HEAD';
  if (baseRef !== null) {
    if (!/^[A-Za-z0-9._/~^@{}][A-Za-z0-9._/~^@{}-]*$/.test(String(baseRef))) {
      throw new Error(`Invalid --base ref: ${baseRef}`);
    }
    try {
      diffBase = execFileSync('git', ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`], {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      throw new Error(`--base ref does not name a commit: ${baseRef}`);
    }
  }
  const files = new Set();
  // -z + core.quotePath=false: non-ASCII names arrive verbatim instead of as
  // C-quoted strings the scanner cannot open (#822). --relative: paths are
  // relative to projectRoot even when it is a subdirectory of the Git root,
  // and changes outside the project are excluded (#828).
  for (const args of [
    ['-c', 'core.quotePath=false', 'diff', '--name-only', '-z', '--relative', diffBase],
    ['-c', 'core.quotePath=false', 'ls-files', '-z', '--others', '--exclude-standard'],
  ]) {
    try {
      const out = execFileSync('git', args, {
        cwd: projectRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const entry of out.split('\0')) {
        const rel = normalizeRelPath(entry);
        if (rel) files.add(rel);
      }
    } catch {
      // ignore if not a git repo or HEAD unborn
    }
  }
  return [...files];
}

/**
 * A Scope entry is a file, a directory (`src/` or `src`) or a glob. A plain
 * bullet may carry prose after the path (`- src/a.js — note`), so its first
 * whitespace-separated token is matched as well.
 */
function isInTaskScope(relPath, scopePaths) {
  return scopePaths.some((raw) =>
    [...new Set([raw, raw.split(/\s+/)[0]])].some((entry) => {
      const dir = entry.replace(/\/+$/, '');
      return relPath === dir || relPath.startsWith(`${dir}/`) || globToRegExp(entry).test(relPath);
    }),
  );
}

function isPlaceholderScanTarget(relPath) {
  const p = normalizeRelPath(relPath).toLowerCase();
  if (p.startsWith('specs/') || p.startsWith('docs/') || p.startsWith('reports/') || p.startsWith('tests/')) {
    return false;
  }
  if (p.endsWith('.md') || p.endsWith('.json') || p.endsWith('.txt') || p.endsWith('.lock')) {
    return false;
  }
  return true;
}

const GIT_PATCH_METADATA = /^(?:index [a-f0-9]+\.\.[a-f0-9]+(?: \d+)?|(?:old|new|new file|deleted file) mode \d+|(?:dis)?similarity index \d+%|(?:rename|copy) (?:from|to) .+)$/;

function unifiedHunkEnd(lines, start) {
  const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@(?: .*)?$/.exec(lines[start]);
  if (!hunk) return null;
  let oldCount = Number(hunk[1] ?? 1);
  let newCount = Number(hunk[2] ?? 1);
  if (!oldCount && !newCount) return null;
  let i = start + 1;
  while (oldCount > 0 || newCount > 0) {
    // diff.suppressBlankEmpty allows a physical empty context line. The
    // final split sentinel after the last newline is not a physical line.
    const line = lines[i];
    if ((line === '' && i < lines.length - 1) || line?.startsWith(' ')) {
      oldCount--;
      newCount--;
    } else if (line?.startsWith('-')) {
      oldCount--;
    } else if (line?.startsWith('+')) {
      newCount--;
    } else {
      return null;
    }
    if (oldCount < 0 || newCount < 0) return null;
    i++;
    if (lines[i] === '\\ No newline at end of file') i++;
  }
  // Extra prefixed rows belong to this hunk unless a new file header or
  // the standard mail signature starts here.
  if (/^[ +-]/.test(lines[i]) && lines[i] !== '-- ' && !isUnifiedFileHeader(lines, i)) return null;
  return i;
}

// Git can validate the encoded blocks without applying the patch. Delimit the
// input first: git apply --numstat by itself also accepts trailing prose.
function gitBinaryPatchEnd(lines, gitHeader, body) {
  let end = body + 1;
  let blocks = 0;
  while (blocks < 2 && /^(?:literal|delta) \d+$/.test(lines[end])) {
    const blank = lines.indexOf('', end + 1);
    if (blank < 0) return null;
    end = blank + 1;
    blocks++;
  }
  if (!blocks) return null;
  const input = lines.slice(gitHeader, end).join('\n') + '\n';
  const check = spawnSync('git', ['apply', '--numstat', '-'], { input, stdio: ['pipe', 'ignore', 'ignore'] });
  return check.status === 0 ? end : null;
}

function isUnifiedFileHeader(lines, i) {
  return /^---\s+\S/.test(lines[i]) && /^\+\+\+\s+\S/.test(lines[i + 1]);
}

// Keep original physical indexes. Mask each verified hunk independently so
// malformed or unfamiliar text stays visible without reopening earlier hunks.
function maskUnchangedPatchLines(lines) {
  let inFile = false;
  for (let i = 0; i < lines.length;) {
    const header = i;
    if (lines[i].startsWith('diff --git ')) {
      inFile = false;
      i++;
      while (GIT_PATCH_METADATA.test(lines[i])) i++;
      if (lines[i] === 'GIT binary patch') {
        const end = gitBinaryPatchEnd(lines, header, i);
        if (end !== null) {
          lines.fill('', header, end);
          i = end;
        }
        continue;
      }
      if (/^Binary files .+ and .+ differ$/.test(lines[i])) {
        i++;
        lines.fill('', header, i);
        continue;
      }
    }
    if (isUnifiedFileHeader(lines, i)) {
      inFile = true;
      i += 2;
    }
    const end = inFile ? unifiedHunkEnd(lines, i) : null;
    if (end === null) {
      inFile = false;
      i++;
      continue;
    }
    lines.fill('', header, i + 1);
    for (i++; i < end; i++) {
      if (!lines[i].startsWith('+')) lines[i] = '';
    }
  }
}

function scanPlaceholders(projectRoot, changedFiles, scanCache = null) {
  const findings = [];
  const scannedFiles = [];
  for (const rel of changedFiles) {
    if (!isPlaceholderScanTarget(rel)) continue;
    const abs = path.join(projectRoot, rel);
    let stat;
    try {
      stat = fs.statSync(abs, { throwIfNoEntry: false });
    } catch {
      continue;
    }
    if (!stat || !stat.isFile()) continue;
    const cached = scanCache ? scanCache.get(rel, 'placeholders:v1', stat.mtimeMs, stat.size) : null;
    if (Array.isArray(cached)) {
      scannedFiles.push(rel);
      findings.push(...cached);
      continue;
    }
    const bytes = fs.readFileSync(abs);
    // Git uses a NUL byte in the first 8000 bytes to identify binary content.
    if (bytes.subarray(0, 8000).includes(0)) continue;
    scannedFiles.push(rel);
    const lines = normalizeNewlines(bytes.toString('utf8')).split('\n');
    if (/\.(?:patch|diff)$/i.test(rel)) maskUnchangedPatchLines(lines);
    const fileFindings = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (PLACEHOLDER_RE.test(lines[i])) {
        fileFindings.push({ file: rel, line: i + 1, text: lines[i].trim().slice(0, 160) });
      }
    }
    if (scanCache) scanCache.set(rel, 'placeholders:v1', stat.mtimeMs, stat.size, fileFindings);
    findings.push(...fileFindings);
  }
  return {
    passed: findings.length === 0,
    scannedFiles,
    findings,
  };
}

/**
 * Strip SQL comments (-- and /* ... *\/) while preserving newlines for exact line numbers
 * and recording which lines carry an explicit `sdd-allow-destructive` comment marker.
 */
function preprocessSql(raw) {
  const text = normalizeNewlines(raw);
  const allowLines = new Set();
  let cleaned = '';
  let line = 1;
  let i = 0;
  let inSingle = false;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (inSingle) {
      cleaned += ch === '\n' ? '\n' : ' ';
      if (ch === '\n') line += 1;
      if (ch === "'" && next === "'") {
        cleaned += ' ';
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      cleaned += "'";
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      const start = i;
      while (i < text.length && text[i] !== '\n') i += 1;
      const comment = text.slice(start, i);
      if (/sdd-allow-destructive/i.test(comment)) allowLines.add(line);
      continue;
    }

    if (ch === '/' && next === '*') {
      const startLine = line;
      const start = i;
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') {
          cleaned += '\n';
          line += 1;
        }
        i += 1;
      }
      if (i < text.length) i += 2;
      const comment = text.slice(start, i);
      if (/sdd-allow-destructive/i.test(comment)) {
        for (let ln = startLine; ln <= line; ln += 1) allowLines.add(ln);
      }
      cleaned += ' ';
      continue;
    }

    if (ch === '\n') line += 1;
    cleaned += ch;
    i += 1;
  }

  return { cleaned, allowLines };
}

function scanSqlStatements(rel, raw, findings) {
  const { cleaned, allowLines } = preprocessSql(raw);
  const statements = [];
  let startIdx = 0;
  let currentLine = 1;
  let stmtStartLine = 1;

  for (let i = 0; i <= cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (i === cleaned.length || ch === ';') {
      const chunk = cleaned.slice(startIdx, i);
      const leadingNewlines = (chunk.match(/^\s*/)[0].match(/\n/g) || []).length;
      const trimmed = chunk.trim();
      if (trimmed) {
        statements.push({ text: trimmed, line: stmtStartLine + leadingNewlines });
      }
      startIdx = i + 1;
      stmtStartLine = currentLine;
    } else if (ch === '\n') {
      currentLine += 1;
    }
  }

  for (const stmt of statements) {
    if (SQL_DESTRUCTIVE_RE.test(stmt.text)) {
      const allowedHere = allowLines.has(stmt.line) || allowLines.has(stmt.line - 1);
      if (!allowedHere) {
        findings.push({
          rule: 'SQL_DESTRUCTIVE_DDL',
          domain: 'SQL',
          file: rel,
          line: stmt.line,
          message: 'Destructive SQL DDL detected without per-statement marker (-- sdd-allow-destructive on same or preceding line)',
        });
      }
    }
    if (/^(?:DELETE\s+FROM\s+\S+|UPDATE\s+\S+[\s\S]*?\bSET\b)/i.test(stmt.text) && !/\bWHERE\b/i.test(stmt.text)) {
      findings.push({
        rule: 'SQL_UNGUARDED_DELETE_OR_UPDATE',
        domain: 'SQL',
        file: rel,
        line: stmt.line,
        message: 'DELETE/UPDATE statement without WHERE clause detected',
      });
    }
    if (/\bSELECT\s+\*\s+FROM\b/i.test(stmt.text)) {
      findings.push({
        rule: 'SQL_SELECT_STAR',
        severity: 'advisory',
        domain: 'SQL',
        file: rel,
        line: stmt.line,
        message: 'SELECT * detected; prefer explicit column lists for query stability and performance',
      });
    }
  }
}

function stripIacComments(raw) {
  const text = normalizeNewlines(raw);
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inSingle) {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i += 1;
      }
      if (i < text.length) i += 2;
      continue;
    }
    if ((ch === '/' && next === '/') || ch === '#') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function scanCloudIac(rel, raw, findings) {
  const stripped = stripIacComments(raw);
  const lines = stripped.split('\n');

  // 1. Multiline wildcard IAM detection
  const iamMatch = CLOUD_WILDCARD_IAM_RE.exec(stripped);
  if (iamMatch) {
    const lineNum = stripped.slice(0, iamMatch.index).split('\n').length;
    findings.push({
      rule: 'CLOUD_WILDCARD_IAM',
      domain: 'Cloud',
      file: rel,
      line: lineNum,
      message: 'Overly permissive wildcard IAM action (*) detected',
    });
  }

  // 2. Multiline block/window open admin port (22 / 3389) detection (excluding egress blocks)
  const reportedLines = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    if (!PUBLIC_CIDR_RE.test(lines[i])) continue;
    const winStart = Math.max(0, i - 8);
    const winEnd = Math.min(lines.length, i + 9);
    const windowText = lines.slice(winStart, winEnd).join('\n');
    if (/\begress\b/i.test(windowText) && !/\bingress\b/i.test(windowText)) continue;
    if (ADMIN_PORT_RE.test(windowText)) {
      const lineNum = i + 1;
      if (!reportedLines.has(lineNum)) {
        reportedLines.add(lineNum);
        findings.push({
          rule: 'CLOUD_OPEN_ADMIN_PORT',
          domain: 'Cloud',
          file: rel,
          line: lineNum,
          message: 'Public exposure (0.0.0.0/0, ::/0, or *) on admin port (22/3389) detected',
        });
      }
    }
  }
}

function scanNonFunctionalSensors(projectRoot, changedFiles, scanCache = null) {
  const findings = [];
  for (const rel of changedFiles) {
    const lower = normalizeRelPath(rel).toLowerCase();
    if (lower.startsWith('tests/') || lower.startsWith('specs/') || lower.startsWith('docs/') || lower.startsWith('reports/')) {
      continue;
    }
    const abs = path.join(projectRoot, rel);
    let stat;
    try {
      stat = fs.statSync(abs, { throwIfNoEntry: false });
    } catch {
      continue;
    }
    if (!stat || !stat.isFile()) continue;
    const cached = scanCache ? scanCache.get(rel, 'sensors:v1', stat.mtimeMs, stat.size) : null;
    if (Array.isArray(cached)) {
      findings.push(...cached);
      continue;
    }
    const fileFindings = [];
    const raw = normalizeNewlines(fs.readFileSync(abs, 'utf8'));
    const lines = raw.split('\n');

    for (let i = 0; i < lines.length; i += 1) {
      for (const rule of SECRET_SENSOR_RULES) {
        if (rule.re.test(lines[i])) {
          fileFindings.push({ rule: rule.id, domain: 'Security', file: rel, line: i + 1, message: rule.msg });
        }
      }
    }

    if (lower.endsWith('.sql')) {
      scanSqlStatements(rel, raw, fileFindings);
    }

    const isIac =
      lower.endsWith('.bicep') ||
      lower.endsWith('.tf') ||
      ((lower.includes('infra/') || lower.includes('iac/') || lower.includes('cdk/') || lower.includes('cloudformation')) &&
        /\.(?:ts|js|py|ya?ml|json)$/.test(lower));
    if (isIac) {
      scanCloudIac(rel, raw, fileFindings);
    }
    if (scanCache) scanCache.set(rel, 'sensors:v1', stat.mtimeMs, stat.size, fileFindings);
    findings.push(...fileFindings);
  }
  const blockingFindings = findings.filter((f) => f.severity !== 'advisory');
  const advisoryFindings = findings.filter((f) => f.severity === 'advisory');
  return {
    passed: blockingFindings.length === 0,
    findings: blockingFindings,
    advisoryFindings,
  };
}

const BLOCKING_TICKET_SEVERITIES = new Set(['critical', 'major']);
// review-ticket-rules.md: status is open | resolved | rejected; only open blocks.
const NON_BLOCKING_TICKET_STATUSES = new Set(['resolved', 'rejected']);

function ticketScalar(raw) {
  // Drop a trailing YAML comment, then surrounding quotes.
  const value = String(raw).replace(/\s+#.*$/, '').trim();
  const quoted = /^(['"])(.*)\1$/.exec(value);
  return (quoted ? quoted[2] : value).trim();
}

/**
 * Reads the flat fields the ticket template defines: top-level `ticket_id`,
 * `status`, `severity`, and `feature` / `task` only from the lines directly
 * under the top-level `target:` key, so text inside other blocks (e.g. a
 * `problem: |` body) can never be mistaken for the target.
 */
function parseFlowMapping(body, into) {
  for (const pair of body.split(',')) {
    const kv = /^\s*(['"]?)([A-Za-z_][\w-]*)\1\s*:(.*)$/.exec(pair);
    if (kv && !(kv[2] in into)) into[kv[2]] = ticketScalar(kv[3]);
  }
}

function parseTicket(text) {
  const fields = {};
  const target = {};
  let inTarget = false;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const top = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (top) {
      inTarget = top[1] === 'target';
      if (!inTarget) {
        fields[top[1]] = ticketScalar(top[2]);
        continue;
      }
      // Flow style: target: {feature: x, task: T-001}, possibly split over
      // lines and followed by a comment (which may itself contain braces).
      const open = top[2].indexOf('{');
      if (open !== -1 && top[2].slice(0, open).trim() === '') {
        let body = top[2].slice(open + 1);
        while (!body.includes('}') && i + 1 < lines.length) body += ` ${lines[++i]}`;
        parseFlowMapping(body.slice(0, body.indexOf('}')), target);
        inTarget = false;
      }
      continue;
    }
    if (!inTarget) continue;
    const nested = /^[ \t]+([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (nested && !(nested[1] in target)) target[nested[1]] = ticketScalar(nested[2]);
  }
  return { fields, target };
}

/**
 * Open critical/major review tickets targeting exactly this feature and task
 * block the gate (#823). Resolved or rejected tickets, minor findings and
 * tickets for other tasks or features do not. A ticket without a status
 * counts as open. Unreadable entries (e.g. dangling links) are skipped.
 */
function checkReviewTickets(projectRoot, feature, taskState) {
  const dir = path.join(projectRoot, 'docs', 'review-tickets');
  const blocking = [];
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (!/\.ya?ml$/i.test(name)) continue;
      let text;
      try {
        const abs = path.join(dir, name);
        if (!fs.statSync(abs).isFile()) continue;
        text = normalizeNewlines(fs.readFileSync(abs, 'utf8')).replace(/^\uFEFF/, '');
      } catch {
        continue;
      }
      const { fields, target } = parseTicket(text);
      const status = (fields.status || 'open').toLowerCase();
      const severity = (fields.severity || '').toLowerCase();
      if (NON_BLOCKING_TICKET_STATUSES.has(status) || !BLOCKING_TICKET_SEVERITIES.has(severity)) continue;
      if (target.feature !== feature || String(target.task || '').toUpperCase() !== taskState.taskId) continue;
      blocking.push({ ticketId: fields.ticket_id || name.replace(/\.ya?ml$/i, ''), severity, status });
    }
  }
  return { passed: blocking.length === 0, blocking };
}

function checkOpenQuestionsGate(projectRoot, feature, taskState) {
  const texts = [];
  for (const name of ['requirements.md', 'design.md']) {
    const rel = `specs/${feature}/${name}`;
    // A spec path that cannot be read as a file fails this check. It is not an
    // open-question block, so `blocking` (the OQ metric) stays false.
    const unreadable = (error) => ({ passed: false, blocking: false, provisionalCount: 0, provisionalIds: [], error });
    let stat;
    try {
      stat = fs.statSync(path.join(projectRoot, rel), { throwIfNoEntry: false });
    } catch (err) {
      return unreadable(`${rel} could not be read (${err.code || err.message})`);
    }
    if (!stat) continue;
    if (!stat.isFile()) return unreadable(`${rel} is not a regular file`);
    texts.push(fs.readFileSync(path.join(projectRoot, rel), 'utf8'));
  }
  const allOqs = mergeOpenQuestions(...texts.map((text) => parseOpenQuestions(text)));
  const targetTask = taskState.taskId.toUpperCase();
  const provisional = allOqs.filter((q) => {
    if (q.confirmed) return false;
    return q.impactedTasks.length === 0 || q.impactedTasks.includes(targetTask);
  });
  const blocking = taskState.risk === 'high' && provisional.length > 0;
  return {
    passed: !blocking,
    blocking,
    provisionalCount: provisional.length,
    provisionalIds: provisional.map((q) => q.id),
  };
}

function appendFactoryMetric(projectRoot, record) {
  try {
    const dir = path.join(projectRoot, '.sdd');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'factory-metrics.jsonl'), `${JSON.stringify(record)}\n`, 'utf8');
  } catch {
    // Non-fatal telemetry logging
  }
}

function runVerificationCommands(projectRoot, commands, failFast) {
  const results = [];
  for (const { label, command } of commands) {
    const start = Date.now();
    const res = spawnSync(command, {
      cwd: projectRoot,
      shell: true,
      encoding: 'utf8',
      timeout: 300000,
    });
    const durationMs = Date.now() - start;
    const exitCode = typeof res.status === 'number' ? res.status : 1;
    results.push({
      label,
      command,
      exitCode,
      durationMs,
      passed: exitCode === 0 && !res.error,
      error: res.error ? res.error.message : null,
      stdout: truncateTail(res.stdout),
      stderr: truncateTail(res.stderr),
    });
    if (failFast && (exitCode !== 0 || res.error)) break;
  }
  return results;
}

// Same text as v1_retired() in sdd-domain/scripts/validate-concept-test.py.
function v1Retired(feature) {
  const prefix = `specs/${feature}/concept-test`;
  return `concept-test/v1 records are no longer supported; delete any leftover ${prefix}.approval.json `
    + 'first, then recreate the proposal as concept-test/v2 by running the Concept Test again. '
    + 'In a project without domain/, where the Concept Test does not run, delete '
    + `${prefix}.md, ${prefix}.json and ${prefix}.approval.json instead`;
}

// Same text as the leftover-approval error in validate-concept-test.py.
function leftoverApproval(feature) {
  return `leftover specs/${feature}/concept-test.approval.json from a retired v1 record: delete it, then validate again`;
}

const CONCEPT_BLOB_LIMIT = 16 * 1024 * 1024;
const conceptScriptName = 'validate-concept-test.ts';
const SAFE_PLUGIN_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._+-]*$/;

function readPluginManifest(pluginDir) {
  for (const rel of ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json', '.plugin/plugin.json']) {
    const manifestPath = path.join(pluginDir, rel);
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const version = typeof parsed?.version === 'string' ? parsed.version.trim() : '';
      if (parsed && typeof parsed.name === 'string' && SAFE_PLUGIN_VERSION_RE.test(version)) {
        return { name: parsed.name.trim(), version };
      }
    } catch {
      // Ignore unreadable or malformed manifest candidates and try the next one.
    }
  }
  return null;
}

export function resolveConceptValidatorScript(gateModuleUrl = import.meta.url, scriptName = conceptScriptName) {
  const sibling = fileURLToPath(new URL(`../../../sdd-domain/scripts/${scriptName}`, gateModuleUrl));
  if (fs.existsSync(sibling)) return sibling;

  // Per-plugin, per-version cache layout: <cache>/<marketplace>/<plugin>/<version>/scripts/v2/run-sdd-gate.mjs
  const gateDir = path.dirname(fileURLToPath(gateModuleUrl));
  const pluginRoot = path.resolve(gateDir, '..', '..');
  const selfManifest = readPluginManifest(pluginRoot);
  if (!selfManifest || selfManifest.name !== 'sdd-quality-loop') return sibling;

  const marketplaceRoot = path.resolve(pluginRoot, '..', '..');
  const candidateDomainRoot = path.join(marketplaceRoot, 'sdd-domain', selfManifest.version);
  const domainManifest = readPluginManifest(candidateDomainRoot);
  if (!domainManifest || domainManifest.name !== 'sdd-domain' || domainManifest.version !== selfManifest.version) {
    return sibling;
  }
  const versionedScript = path.join(candidateDomainRoot, 'scripts', scriptName);
  return fs.existsSync(versionedScript) ? versionedScript : sibling;
}

const conceptScript = resolveConceptValidatorScript();
function runConceptValidator(args, options) {
  return profilePhase('exec', 'validate-concept-test', () =>
    spawnSync(process.execPath, [conceptScript, ...args], { encoding: 'utf8', ...options }),
  );
}

function isV1Record(contents, filename) {
  if (contents.length > CONCEPT_BLOB_LIMIT) return false;
  if (fs.existsSync(conceptScript)) {
    const kind = filename.endsWith('.md') ? 'md' : 'json';
    const probe = runConceptValidator(['--probe-v1', kind], { input: contents });
    if (probe.status === 0) return probe.stdout.trim() === 'V1';
    if (probe.error?.code !== 'ENOENT' && probe.status !== 3) return false;
  }
  // A standalone Node install can still identify ordinary, unambiguous UTF-8 proposals.
  try {
    let raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(contents);
    if (filename.endsWith('.md')) {
      const blocks = [...raw.matchAll(/(?<=^|\n)```json\r?\n([\s\S]*?)(?<=\n)```[ \t]*\r?(?=\n|$)/g)];
      if (blocks.length !== 1) return false;
      raw = blocks[0][1];
    }
    if (JSON.parse(raw)?.schema !== 'concept-test/v1') return false;
    // JSON.parse accepts duplicate keys. Check each object's keys before naming a migration.
    const objects = [];
    for (const [token, literal, colon] of raw.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?|[{}]/g)) {
      if (token === '{') objects.push(new Set());
      else if (token === '}') objects.pop();
      else if (colon) {
        const keys = objects.at(-1);
        const key = JSON.parse(literal);
        if (keys.has(key)) return false;
        keys.add(key);
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Where the feature's Concept Test record is: NONE, PRESENT (working tree or index),
 * V1 (a retired v1 record in the working tree), INDEXED_V1 (only the index holds it,
 * as a v1 record), APPROVAL_ONLY / INDEXED_APPROVAL_ONLY (only a retired v1
 * approval is left), or GIT_UNAVAILABLE. */
function conceptRecord(root, feature) {
  const prefix = `specs/${feature}/concept-test`;
  const paths = [prefix + '.decision.json', prefix + '.json', prefix + '.md'];
  const approval = prefix + '.approval.json';
  const stats = paths.map(rel => fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false }));
  if (!stats.some(Boolean) && fs.lstatSync(path.join(root, approval), { throwIfNoEntry: false })) {
    // Only v1 wrote an approval file; v2 records its decision elsewhere.
    return 'APPROVAL_ONLY';
  }
  if (stats.some(Boolean)) {
    // Classify v1 as the validator does (the JSON, or a Markdown-only record) so the
    // retirement is named even where the validator cannot run (#812).
    const [, json, md] = stats;
    const [rel, stat] = json ? [paths[1], json] : [paths[2], md];
    const v1 = stat?.isFile() && stat.size <= CONCEPT_BLOB_LIMIT && isV1Record(fs.readFileSync(path.join(root, rel)), rel);
    return v1 ? 'V1' : 'PRESENT';
  }

  // The index can still contain current evidence missing from the working tree.
  let repo = root;
  while (!fs.existsSync(path.join(repo, '.git'))) {
    const parent = path.dirname(repo);
    if (parent === repo) return 'NONE';
    repo = parent;
  }
  const marker = path.join(repo, '.git');
  if (fs.statSync(marker).isDirectory() && !fs.existsSync(path.join(marker, 'HEAD'))
      && fs.readdirSync(marker).length === 0) return 'NONE';
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', '-C', root, ...args], {
    env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: CONCEPT_BLOB_LIMIT,
  });
  let index;
  try {
    index = git('ls-files', '--stage', '-z', '--', ...paths, approval).toString('utf8');
  } catch (err) {
    // Git is optional for SDD Core. Records in the working tree were checked above.
    if (err.code === 'ENOENT') return 'GIT_UNAVAILABLE';
    throw err;
  }
  const all = index.split('\0').filter(Boolean);
  const entries = all.filter(entry => entry.split('\t')[1] !== approval);
  if (entries.length === 0) return all.length > 0 ? 'INDEXED_APPROVAL_ONLY' : 'NONE';
  // The validator reads only the working tree, so name a retired v1 record here.
  // Batch all indexed object reads in a single `git cat-file --batch` call (ADR-0055).
  const candidateObjects = [];
  for (const entry of entries) {
    const [meta, filename] = entry.split('\t');
    const [mode, oid, stage] = meta.split(' ');
    if (stage === '0' && (mode === '100644' || mode === '100755') && oid) {
      candidateObjects.push({ oid, filename });
    }
  }
  const blobs = readGitBlobsBatch(
    root,
    candidateObjects.map((c) => c.oid),
    { env },
  );
  const indexedV1 = candidateObjects.some(({ oid, filename }) => {
    const contents = blobs.get(oid);
    return typeof contents === 'string' && isV1Record(Buffer.from(contents, 'utf8'), filename);
  });
  return indexedV1 ? 'INDEXED_V1' : 'PRESENT';
}

function checkConceptTest(root, feature) {
  try {
    const record = conceptRecord(root, feature);
    if (record === 'GIT_UNAVAILABLE') return { passed: true, status: 'NOT_APPLICABLE', history: 'GIT_UNAVAILABLE' };
    if (record === 'NONE') return { passed: true, status: 'NOT_APPLICABLE' };
    if (record === 'V1') return { passed: false, status: 'BLOCK', error: `concept-test: BLOCK: ${v1Retired(feature)}` };
    if (record === 'APPROVAL_ONLY') return { passed: false, status: 'BLOCK', error: `concept-test: BLOCK: ${leftoverApproval(feature)}` };
    if (record === 'INDEXED_APPROVAL_ONLY') {
      return {
        passed: false,
        status: 'BLOCK',
        error: `concept-test: BLOCK: ${leftoverApproval(feature)}. The Git index still holds it; stage its removal too.`,
      };
    }
    if (record === 'INDEXED_V1') {
      return {
        passed: false,
        status: 'BLOCK',
        error: `concept-test: BLOCK: ${v1Retired(feature)}. The Git index still holds the v1 record; stage its removal too.`,
      };
    }
    // Execute buildless erasable TypeScript validator directly on Node.js (zero pwsh/sh/python spawn, ADR-0055).
    if (!fs.existsSync(conceptScript)) {
      // Codex's per-plugin, per-version cache has no sibling sdd-domain (#812).
      return {
        passed: false,
        status: 'BLOCK',
        error: 'Concept Test runtime not found next to sdd-quality-loop (expected '
          + path.relative(path.dirname(fileURLToPath(import.meta.url)), conceptScript)
          + '). Per-version plugin caches, such as Codex plugin installs, cannot run the Concept Test yet (#812).'
          + ' For a DDD project, run sdd-gate from the sdd-forge source checkout:'
          + ' node <sdd-forge>/plugins/sdd-quality-loop/scripts/v2/run-sdd-gate.mjs.',
      };
    }
    const result = runConceptValidator(['--root', root, '--feature', feature, '--require-v2'], { cwd: root });
    const status = result.stdout?.trim();
    if (result.status === 0 && status === 'CONTINUE') return { passed: true, status };
    if ((result.status === 2 && status === 'DEFER') || (result.status === 3 && status === 'REJECT')) return { passed: false, status };
    return { passed: false, status: 'BLOCK', error: truncateTail(result.error?.message || result.stderr || 'Invalid concept-test result').trim() };
  } catch (err) {
    return { passed: false, status: 'BLOCK', error: truncateTail(err.message) };
  }
}

export function runSddGate({
  feature,
  taskId,
  projectRoot,
  commands = [],
  changedFiles = null,
  baseRef = null,
  baselinePath = null,
  skipDrift = false,
  skipSensors = false,
  outputPath = null,
  rootCausePhase = null,
  mode = 'standard',
  role = null,
  baselineCmd = null,
  candidateCmd = null,
  nfrBudgetPath = null,
  lockOwner = null,
  enableAntiTamper = false,
  enableAgentLint = false,
  enableSecurityGate = false,
  formalTla = null,
  formalCfg = null,
  formalTrace = null,
  formalRound = 0,
  failFast = false,
}) {
  assertValidFeatureName(feature);
  if (!['standard', 'rebuild'].includes(mode)) throw new Error('Unsupported gate mode');
  if (!taskId || !/^T-[A-Za-z0-9._-]+$/i.test(taskId)) {
    throw new Error(`Invalid task ID: ${taskId}`);
  }

  const root = resolveExplicitOrAutoRoot(projectRoot);
  const config = loadGuardrailsConfig(root);
  const tasksPath = path.join(root, 'specs', feature, 'tasks.md');
  let tasksStat;
  try {
    tasksStat = fs.statSync(tasksPath, { throwIfNoEntry: false });
  } catch (err) {
    throw new Error(`Tasks file specs/${feature}/tasks.md could not be read (${err.code || err.message})`);
  }
  if (!tasksStat) {
    throw new Error(`Tasks file not found: specs/${feature}/tasks.md`);
  }
  if (!tasksStat.isFile()) {
    throw new Error(`Tasks file specs/${feature}/tasks.md is not a regular file`);
  }

  const tasks = fs.readFileSync(tasksPath, 'utf8');
  const taskState = parseTaskBlock(tasks, taskId);
  if (!taskState) {
    throw new Error(`Task ${taskId} not found in specs/${feature}/tasks.md`);
  }

  // Optional fail-closed lock acquisition (NFR-005: task-lock.mjs exit 1 stays untouched)
  let lockCheck = { checked: false, passed: true, acquired: null };
  let acquiredLockForRelease = false;
  if (lockOwner) {
    const lockRes = acquireLock({ feature, taskId: taskState.taskId, owner: lockOwner, projectRoot: root });
    lockCheck = { checked: true, passed: Boolean(lockRes.acquired), ...lockRes };
    acquiredLockForRelease = Boolean(lockRes.acquired && !lockRes.reentrant);
  }

  let outcome;
  try {
    const taskCheckErrors = [];
    if (!isApprovedValue(taskState.approval)) {
      taskCheckErrors.push(`Task ${taskId} is not Approved (found: ${taskState.approval || 'missing'})`);
    }
    if (taskState.status !== 'Implementation Complete' && taskState.status !== 'Done') {
      taskCheckErrors.push(
        `Task ${taskId} must be 'Implementation Complete' or 'Done' (found: ${taskState.status || 'missing'})`,
      );
    }
    const taskPrecondition = {
      passed: taskCheckErrors.length === 0,
      ...taskState,
      errors: taskCheckErrors,
    };

    let failFastStoppedAt = null;
    if (!lockCheck.passed) {
      failFastStoppedAt = 'lockCheck';
    } else if (failFast && !taskPrecondition.passed) {
      failFastStoppedAt = 'taskPrecondition';
    }

    let specDrift = { skipped: true, passed: true, status: 'SKIPPED' };
    if (!skipDrift && !failFastStoppedAt) {
      try {
        const report = checkSpecDrift({ feature, projectRoot: root, baselinePath });
        specDrift = {
          skipped: false,
          passed: report.status !== 'UNDECLARED_DRIFT' && report.status !== 'UNVERIFIABLE',
          ...report,
        };
      } catch (err) {
        specDrift = {
          skipped: false,
          passed: false,
          status: 'BASELINE_ERROR',
          error: err.message,
        };
      }
      if (failFast && !specDrift.passed) failFastStoppedAt = 'specDrift';
    }

    let antiTamper = { skipped: true, passed: true, status: 'SKIPPED' };
    if (enableAntiTamper && !failFastStoppedAt) {
      try {
        const atReport = checkAntiTampering({ projectRoot: root, baseRef, feature });
        antiTamper = { skipped: false, passed: atReport.status === 'CLEAN', ...atReport };
      } catch (err) {
        antiTamper = { skipped: false, passed: false, status: 'TOOL_ERROR', error: err.message };
      }
      if (failFast && !antiTamper.passed) failFastStoppedAt = 'antiTamper';
    }

    let writeScope = { skipped: true, passed: true };
    if (role !== null && !failFastStoppedAt) {
      try {
        writeScope = { skipped: false, ...checkWriteScope({ projectRoot: root, role, baseRef }) };
      } catch (err) {
        writeScope = { skipped: false, passed: false, role, error: err.message };
      }
      if (failFast && !writeScope.passed) failFastStoppedAt = 'writeScope';
    }
    const explicitFiles = Array.isArray(changedFiles) && changedFiles.length > 0;
    const resolvedChanged = failFastStoppedAt ? [] : discoverChangedFiles(root, changedFiles, { baseRef });

    let agentLint = { skipped: true, passed: true, status: 'SKIPPED' };
    if ((enableAgentLint || config.agent_lint?.enabled) && !failFastStoppedAt) {
      const diffOnly = config.agent_lint.diff_only && (!Array.isArray(changedFiles) || baseRef !== null ||
        spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, stdio: 'ignore' }).status === 0);
      const lintReport = runAgentLint({
        projectRoot: root,
        // Let lint discover its own hunks so auto-detected paths retain their report and bundle context.
        files: diffOnly && !explicitFiles ? null : resolvedChanged,
        baseRef,
        diffOnly,
        mode: enableAgentLint ? 'strict' : config.agent_lint?.mode,
      });
      agentLint = { skipped: false, passed: lintReport.status !== 'FAIL', ...lintReport };
      if (failFast && !agentLint.passed) failFastStoppedAt = 'agentLint';
    }

    let securityGate = { skipped: true, passed: true, status: 'SKIPPED' };
    if ((enableSecurityGate || config.security_audit?.enabled) && !failFastStoppedAt) {
      const secReport = runSecurityGate({
        projectRoot: root,
        files: resolvedChanged.length > 0 ? resolvedChanged : null,
        mode: enableSecurityGate ? 'strict' : config.security_audit?.mode,
      });
      securityGate = { skipped: false, passed: secReport.exitCode === 0, ...secReport };
      if (failFast && !securityGate.passed) failFastStoppedAt = 'securityGate';
    }

    const fv = config.formal_verification;
    const strictFormal = fv.enabled && fv.mode === 'strict';
    const required = taskState.formalRequired || (strictFormal && Boolean(
      formalTla || formalCfg || formalTrace || fv.trigger_tiers.some(tier => tier.toLowerCase() === taskState.risk) ||
      discoverStateMachines({ projectRoot: root, feature }).signals.some((s) => s.signal === 'state_diagram')
    ));
    let formal = { status: 'SKIPPED', reason: failFastStoppedAt ? 'fail-fast' : 'No formal model supplied' };
    if (formalTla && !failFastStoppedAt) {
      formal = runFormalGate({
        projectRoot: root,
        tlaPath: formalTla,
        cfgPath: formalCfg,
        tracePath: formalTrace,
        round: formalRound,
        risk: taskState.risk,
        feature,
        requireSources: required,
        // A required gate needs evidence from this run, even when the inputs are unchanged.
        baseRef: required ? null : baseRef,
      });
    }
    const formalGate = {
      ...formal,
      required,
      skipped: formal.status === 'SKIPPED',
      passed: formal.status === 'PASS' && formal.exitCode === 0,
    };
    const formalBlocked = required && !formalGate.passed;
    if (failFast && !failFastStoppedAt && formalBlocked) failFastStoppedAt = 'formalGate';

    const scanCache = openScanCache(root);
    let placeholders;
    let nonFunctionalSensors;
    try {
      placeholders = failFastStoppedAt
        ? { passed: true, skipped: true, scannedFiles: [], findings: [] }
        : profilePhase('scan', 'placeholders', () => scanPlaceholders(root, resolvedChanged, scanCache));
      if (failFast && !placeholders.passed) failFastStoppedAt = 'placeholders';
      nonFunctionalSensors =
        skipSensors || failFastStoppedAt
          ? { skipped: true, passed: true, findings: [] }
          : {
              skipped: false,
              ...profilePhase('scan', 'non-functional-sensors', () =>
                scanNonFunctionalSensors(root, resolvedChanged, scanCache),
              ),
            };
    } finally {
      scanCache.close();
    }
    if (failFast && !nonFunctionalSensors.passed) failFastStoppedAt = 'nonFunctionalSensors';
    const openQuestions = failFastStoppedAt
      ? { passed: true, blocking: false, provisionalCount: 0, provisionalIds: [] }
      : checkOpenQuestionsGate(root, feature, taskState);
    if (failFast && !openQuestions.passed) failFastStoppedAt = 'openQuestions';
    const reviewTickets = failFastStoppedAt
      ? { passed: true, blocking: [] }
      : checkReviewTickets(root, feature, taskState);
    if (failFast && !reviewTickets.passed) failFastStoppedAt = 'reviewTickets';

    const taskScope = taskState.scopePaths;
    const inScope = (rel) => taskScope.length === 0 || isInTaskScope(rel, taskScope);
    for (const finding of [...placeholders.findings, ...(nonFunctionalSensors.findings || [])]) {
      if (finding && typeof finding.file === 'string') finding.inTaskScope = inScope(finding.file);
    }
    const scope = {
      mode: explicitFiles ? 'explicit' : baseRef ? 'base' : 'uncommitted',
      ...(baseRef ? { baseRef } : {}),
      taskScope,
      outOfScopeFiles: resolvedChanged.filter((rel) => !inScope(rel)),
    };
    const conceptTest = failFastStoppedAt
      ? { skipped: true, passed: true, status: 'SKIPPED' }
      : checkConceptTest(root, feature);
    if (failFast && !conceptTest.passed) failFastStoppedAt = 'conceptTest';
    const commandResults = failFastStoppedAt || !conceptTest.passed ? [] : runVerificationCommands(root, commands, failFast);
    const allCommandsPassed = commandResults.every((r) => r.passed);

    if (failFast && !allCommandsPassed) failFastStoppedAt = 'commands';

    let rebuildDifferential = { skipped: true, passed: true };
    if (mode === 'rebuild' && !failFastStoppedAt && conceptTest.passed) {
      rebuildDifferential = {
        skipped: false,
        ...runRebuildDifferentialCheck({
          projectRoot: root,
          baseRef,
          baselineCmd,
          candidateCmd,
          nfrBudgetPath,
        }),
      };
    }

    const verdict =
      !failFastStoppedAt &&
      lockCheck.passed &&
      taskPrecondition.passed &&
      specDrift.passed &&
      antiTamper.passed &&
      writeScope.passed &&
      agentLint.passed &&
      securityGate.passed &&
      !formalBlocked &&
      placeholders.passed &&
      nonFunctionalSensors.passed &&
      openQuestions.passed &&
      reviewTickets.passed &&
      conceptTest.passed &&
      allCommandsPassed &&
      rebuildDifferential.passed
        ? 'PASS'
        : 'FAIL';

    const coverage = {
      commandsRun: commandResults.length,
      specDriftChecked: !specDrift.skipped,
      sensorsChecked: !nonFunctionalSensors.skipped,
    };
    coverage.complete = coverage.commandsRun > 0 && coverage.specDriftChecked && coverage.sensorsChecked;
    const warnings = [];
    if (!formalGate.passed && (required || (formalTla && fv.enabled))) {
      warnings.push('FORMAL_' + formalGate.status + (required ? ': required check not satisfied.' : ': advisory only.'));
    }
    if (coverage.commandsRun === 0 && mode !== 'rebuild') {
      warnings.push('NO_VERIFICATION_COMMANDS: no --cmd was run; this PASS does not cover tests, build or lint.');
    }
    if (!coverage.specDriftChecked) warnings.push('SPEC_DRIFT_SKIPPED: --skip-drift was set.');
    if ((specDrift.newlyApprovedTasks || []).includes(taskState.taskId)) {
      warnings.push(
        `APPROVED_AFTER_BASELINE: ${taskState.taskId} became Approved after the spec baseline was recorded; confirm a human approved it.`,
      );
    }
    if (!coverage.sensorsChecked) warnings.push('SENSORS_SKIPPED: --skip-sensors was set.');
    if (scope.outOfScopeFiles.length > 0) {
      warnings.push(
        `OUT_OF_SCOPE_CHANGES: ${scope.outOfScopeFiles.length} changed file(s) outside this task's Scope were scanned; ` +
          'in a shared working tree pass the task\'s own files with --changed-files.',
      );
    }

    const result = {
      schema: 'sdd-gate-execution/v1',
      runId: crypto.randomUUID(),
      feature,
      taskId: taskState.taskId,
      mode,
      ...(failFastStoppedAt ? { failFastStoppedAt } : {}),
      executedAt: new Date().toISOString(),
      verdict,
      specInputs: taskEvidenceInputs(createFsReadonlyIo(root), { feature, taskId: taskState.taskId }),
      coverage,
      scope,
      warnings,
      checks: {
        lockCheck,
        taskPrecondition,
        specDrift,
        antiTamper,
        writeScope,
        agentLint,
        securityGate,
        formalGate,
        placeholders,
        nonFunctionalSensors,
        openQuestions,
        reviewTickets,
        conceptTest,
        commands: commandResults,
        rebuildDifferential,
      },
    };

    // Only the lock holder may publish the task's execution report. A denied
    // contender still returns its diagnostic through the API and CLI stdout.
    let resolvedOutput = null;
    if (lockCheck.passed) {
      resolvedOutput = outputPath
        ? path.resolve(outputPath)
        : path.join(root, 'reports', 'quality-gate', `${feature}-${taskState.taskId}.execution.json`);
      fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
      fs.writeFileSync(resolvedOutput, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    }

    appendFactoryMetric(root, {
      runId: result.runId,
      timestamp: result.executedAt,
      feature,
      taskId: taskState.taskId,
      risk: taskState.risk,
      verdict,
      specDriftStatus: specDrift.status,
      driftSkipped: Boolean(skipDrift),
      sensorsSkipped: Boolean(skipSensors),
      provisionalOqCount: openQuestions.provisionalCount,
      provisionalOqBlocking: Boolean(openQuestions.blocking),
      sensorFindingCount: nonFunctionalSensors.findings.length,
      placeholderFindingCount: placeholders.findings.length,
      failedCommandCount: commandResults.filter((c) => !c.passed).length,
      commandsRun: commandResults.length,
      advisoryFindingCount: (nonFunctionalSensors.advisoryFindings || []).length,
      ...(rootCausePhase ? { rootCausePhase } : {}),
      commandDurationMs: commandResults.reduce((acc, c) => acc + c.durationMs, 0),
    });

    outcome = { result, outputPath: resolvedOutput };
    return outcome;
  } finally {
    if (acquiredLockForRelease && lockOwner) {
      try {
        const cleanup = releaseLock({ feature, taskId: taskState.taskId, owner: lockOwner, projectRoot: root });
        if (!cleanup.released) throw new Error([cleanup.message, cleanup.peerIntent].filter(Boolean).join(' '));
      } catch (err) {
        const message = `Could not release ${lockCheck.lockPath} for owner '${lockOwner}': ${err.message}`;
        if (outcome) outcome.lockCleanupError = message;
        else process.stderr.write(`run-sdd-gate error: ${message}\n`);
      }
    }
  }
}

function parseArgs(argv) {
  const opts = {
    feature: null,
    taskId: null,
    root: null,
    commands: [],
    changedFiles: null,
    baseRef: null,
    baselinePath: null,
    outputPath: null,
    skipDrift: false,
    skipSensors: false,
    rootCausePhase: null,
    mode: 'standard',
    baselineCmd: null,
    candidateCmd: null,
    nfrBudgetPath: null,
    lockOwner: null,
    enableAntiTamper: false,
    enableAgentLint: false,
    enableSecurityGate: false,
    formalTla: null,
    formalCfg: null,
    failFast: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--feature' && argv[i + 1]) {
      opts.feature = argv[++i];
    } else if (arg === '--task' && argv[i + 1]) {
      opts.taskId = argv[++i];
    } else if (arg === '--root' && argv[i + 1]) {
      opts.root = argv[++i];
    } else if (arg === '--baseline' && argv[i + 1]) {
      opts.baselinePath = argv[++i];
    } else if (arg === '--output' && argv[i + 1]) {
      opts.outputPath = argv[++i];
    } else if (arg === '--root-cause' && argv[i + 1]) {
      opts.rootCausePhase = argv[++i];
    } else if (arg === '--changed-files' && argv[i + 1]) {
      opts.changedFiles = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--base' && argv[i + 1]) {
      opts.baseRef = argv[++i];
    } else if (arg === '--role') {
      opts.role = argv[++i] || '';
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg === '--baseline-cmd' && argv[i + 1]) {
      opts.baselineCmd = argv[++i];
    } else if (arg === '--candidate-cmd' && argv[i + 1]) {
      opts.candidateCmd = argv[++i];
    } else if (arg === '--nfr-budget' && argv[i + 1]) {
      opts.nfrBudgetPath = argv[++i];
    } else if (arg === '--lock-owner' && argv[i + 1]) {
      opts.lockOwner = argv[++i];
    } else if (arg === '--anti-tamper') {
      opts.enableAntiTamper = true;
    } else if (arg === '--agent-lint') {
      opts.enableAgentLint = true;
    } else if (arg === '--security-gate') {
      opts.enableSecurityGate = true;
    } else if (arg === '--formal-tla' && argv[i + 1]) {
      opts.formalTla = argv[++i];
    } else if (arg === '--formal-trace' && argv[i + 1]) {
      opts.formalTrace = argv[++i];
    } else if (arg === '--formal-round' && argv[i + 1]) {
      opts.formalRound = Number(argv[++i]);
    } else if (arg === '--formal-cfg' && argv[i + 1]) {
      opts.formalCfg = argv[++i];
    } else if (arg === '--fail-fast') {
      opts.failFast = true;
    } else if (arg === '--cmd' && argv[i + 1]) {
      const raw = argv[++i];
      const eq = raw.indexOf('=');
      if (eq > 0) {
        opts.commands.push({ label: raw.slice(0, eq).trim(), command: raw.slice(eq + 1).trim() });
      } else {
        opts.commands.push({ label: `cmd-${opts.commands.length + 1}`, command: raw.trim() });
      }
    } else if (arg === '--skip-drift') {
      opts.skipDrift = true;
    } else if (arg === '--skip-sensors') {
      opts.skipSensors = true;
    }
  }
  return opts;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--warmup')) {
    process.exit(0);
  }
  recordStartup('run-sdd-gate');
  const opts = parseArgs(argv);
  if (!opts.feature || !opts.taskId) {
    process.stderr.write(
      'Usage: node run-sdd-gate.mjs --feature <feature> --task <T-NNN> [--root <dir>] [--cmd "label=command"] [--changed-files "a.js,b.js"] [--base <git-ref>] [--role implementer] [--mode standard|rebuild] [--baseline-cmd <cmd> --candidate-cmd <cmd>] [--nfr-budget <path>] [--lock-owner <id>] [--anti-tamper] [--agent-lint] [--security-gate] [--formal-tla <path> --formal-cfg <path> --formal-trace <path> --formal-round <n>] [--fail-fast] [--output <path>] [--skip-drift] [--skip-sensors]\n',
    );
    process.exit(2);
  }
  try {
    const { result, outputPath, lockCleanupError } = runSddGate({
      feature: opts.feature,
      taskId: opts.taskId,
      projectRoot: opts.root || process.cwd(),
      commands: opts.commands,
      changedFiles: opts.changedFiles,
      baseRef: opts.baseRef,
      baselinePath: opts.baselinePath,
      skipDrift: opts.skipDrift,
      skipSensors: opts.skipSensors,
      outputPath: opts.outputPath,
      rootCausePhase: opts.rootCausePhase,
      mode: opts.mode,
      role: opts.role,
      baselineCmd: opts.baselineCmd,
      candidateCmd: opts.candidateCmd,
      nfrBudgetPath: opts.nfrBudgetPath,
      lockOwner: opts.lockOwner,
      enableAntiTamper: opts.enableAntiTamper,
      enableAgentLint: opts.enableAgentLint,
      enableSecurityGate: opts.enableSecurityGate,
      formalTla: opts.formalTla,
      formalCfg: opts.formalCfg,
      formalTrace: opts.formalTrace,
      formalRound: opts.formalRound,
      failFast: opts.failFast,
    });
    process.stdout.write(`${JSON.stringify({ ...result, outputPath, lockCleanupError }, null, 2)}\n`);
    for (const warning of result.warnings) process.stderr.write(`run-sdd-gate warning: ${warning}\n`);
    if (lockCleanupError) {
      process.stderr.write(`run-sdd-gate error: ${lockCleanupError}\n`);
      process.exit(2);
    }
    process.exit(result.verdict === 'PASS' ? 0 : 1);
  } catch (err) {
    process.stderr.write(`run-sdd-gate error: ${err.message}\n`);
    process.exit(2);
  }
}

if (isMainModule(import.meta.url, 'run-sdd-gate.mjs')) {
  main();
}
