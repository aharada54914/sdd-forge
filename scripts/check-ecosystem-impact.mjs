#!/usr/bin/env node
/**
 * check-ecosystem-impact.mjs — Dynamic Ecosystem Impact & Safe Test Lifecycle Gate (ADR-0056).
 *
 * Inspects `git diff --name-status --no-renames -z <base>..HEAD` (or synthetic `--changes-json` for testing)
 * and enforces full-stack ecosystem linkage on:
 *   - Additions (A): new plugins/skills/contracts require manifest, payload, catalog, and tests.
 *   - Modifications (M): computes impacted test suites via verification-catalog.json triggers
 *     and enforces git_blob_sha freshness for active entries in sdd/approved-test-retirements.json.
 *   - Deletions (D): blocks unapproved test deletions, premature deletions while requires_deleted
 *     product targets still exist, stripping of base-branch requires_deleted constraints,
 *     and ghost tests referencing deleted files.
 *
 * Usage:
 *   node scripts/check-ecosystem-impact.mjs [--base <ref>] [--head <ref>] [--ci] [--json] [--root <dir>] [--changes-json <path>]
 *
 * Exit codes:
 *   0 — No blocking ecosystem / test-lifecycle violations
 *   1 — Blocking violation detected (remediation instructions emitted)
 *   2 — Invalid arguments, unresolvable git refs, or malformed retirement manifest
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function isTestFile(relPath) {
  return (
    relPath.startsWith('tests/') &&
    /\.(test|tests)\.(mjs|js|ts|py|sh|ps1)$/.test(relPath)
  ) || /^mcp\/[^/]+\/tests\/.*\.test\.(ts|js|mjs)$/.test(relPath);
}

function isCanonicalRepoPath(value) {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (value !== value.trim()) return false;
  if (value.startsWith('/') || value.endsWith('/') || value.includes('\\') || value.includes('//')) return false;
  const segments = value.split('/');
  if (segments.some((seg) => seg.length === 0 || seg === '.' || seg === '..')) return false;
  return path.posix.normalize(value) === value;
}

function globToRegex(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '§§DOUBLE_STAR§§')
    .replace(/\*/g, '[^/]*')
    .replace(/§§DOUBLE_STAR§§/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function parseNameStatusZ(output) {
  const tokens = String(output || '').split('\0');
  const changes = [];
  let i = 0;
  while (i < tokens.length) {
    const code = tokens[i++];
    if (!code) continue;
    if ((code.startsWith('R') || code.startsWith('C')) && i + 1 < tokens.length) {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      if (code.startsWith('R')) {
        changes.push({ status: 'D', path: oldPath });
        changes.push({ status: 'A', path: newPath });
      } else {
        changes.push({ status: 'A', path: newPath });
      }
    } else if (i < tokens.length) {
      const filePath = tokens[i++];
      changes.push({ status: code[0], path: filePath });
    }
  }
  return changes;
}

function expandSyntheticChanges(rawChanges) {
  const expanded = [];
  for (const ch of rawChanges || []) {
    if (!ch || typeof ch !== 'object') continue;
    if (ch.status === 'R' && typeof ch.oldPath === 'string' && typeof ch.path === 'string') {
      expanded.push({ status: 'D', path: ch.oldPath });
      expanded.push({ status: 'A', path: ch.path });
    } else {
      expanded.push(ch);
    }
  }
  return expanded;
}

function resolveGitChanges(root, baseRef, headRef) {
  const candidates = [];
  if (baseRef) candidates.push(baseRef);
  else if (process.env.GITHUB_BASE_REF) {
    candidates.push(`origin/${process.env.GITHUB_BASE_REF}`, process.env.GITHUB_BASE_REF);
  } else {
    candidates.push('HEAD~1');
  }

  for (const base of candidates) {
    try {
      const out = execFileSync('git', ['diff', '--name-status', '--no-renames', '-z', `${base}...${headRef}`], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return { base, changes: parseNameStatusZ(out), resolved: true };
    } catch {
      try {
        const out = execFileSync('git', ['diff', '--name-status', '--no-renames', '-z', `${base}..${headRef}`], {
          cwd: root,
          encoding: 'utf8',
          maxBuffer: 32 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        return { base, changes: parseNameStatusZ(out), resolved: true };
      } catch {
        // try next candidate
      }
    }
  }
  return { base: null, changes: [], resolved: false };
}

function getGitBlobSha(root, ref, relPath) {
  if (!ref) return null;
  try {
    return execFileSync('git', ['rev-parse', `${ref}:${relPath}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

function getGitTreeBlobs(root, ref) {
  if (!ref) return null;
  try {
    const out = execFileSync('git', ['ls-tree', '-rz', ref], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const map = new Map();
    for (const record of out.split('\0')) {
      if (!record) continue;
      const tabIdx = record.indexOf('\t');
      if (tabIdx === -1) continue;
      const meta = record.slice(0, tabIdx).split(/\s+/);
      const relPath = record.slice(tabIdx + 1);
      if (meta.length >= 3 && relPath) {
        map.set(relPath, meta[2]);
      }
    }
    return map;
  } catch {
    return null;
  }
}

function loadBaseRetirements(root, baseRef, retireRel) {
  if (!baseRef) return new Map();
  try {
    const raw = execFileSync('git', ['show', `${baseRef}:${retireRel}`], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.retirements)) return new Map();
    const map = new Map();
    for (const r of parsed.retirements) {
      if (r && typeof r.test_path === 'string' && r.test_path.length > 0) {
        map.set(r.test_path, r);
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

function walkDiskFiles(absDir, relPrefix) {
  const out = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = `${relPrefix}/${entry.name}`;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) out.push(...walkDiskFiles(abs, rel));
    else out.push(rel);
  }
  return out;
}

function targetExistsInTree(headTree, absRoot, targetPath, deletedPathSet, synthetic) {
  if (!synthetic && headTree) {
    if (headTree.has(targetPath)) return true;
    const prefix = `${targetPath}/`;
    for (const key of headTree.keys()) {
      if (key.startsWith(prefix)) return true;
    }
    return false;
  }
  const abs = path.join(absRoot, targetPath);
  if (!fs.existsSync(abs)) return false;
  const stat = fs.lstatSync(abs);
  if (stat.isDirectory()) {
    const files = walkDiskFiles(abs, targetPath);
    if (files.length === 0) return !deletedPathSet.has(targetPath);
    return files.some((rel) => !deletedPathSet.has(rel));
  }
  return !deletedPathSet.has(targetPath);
}

function findGhostTestsReferencingDeleted(root, deletedPaths) {
  const ghosts = [];
  const deletedTargets = deletedPaths.filter(
    (p) => !isTestFile(p) && (p.startsWith('plugins/') || p.startsWith('scripts/') || p.startsWith('contracts/')),
  );
  if (deletedTargets.length === 0) return ghosts;
  const testsDir = path.join(root, 'tests');
  if (!fs.existsSync(testsDir)) return ghosts;
  const testFiles = fs
    .readdirSync(testsDir)
    .filter((f) => /\.(test|tests)\.(mjs|js|py|sh|ps1)$/.test(f))
    .map((f) => `tests/${f}`);

  for (const testRel of testFiles) {
    const text = fs.readFileSync(path.join(root, testRel), 'utf8');
    for (const del of deletedTargets) {
      if (text.includes(del)) {
        // Ignore explicit retirement-verification tests that assert absence
        if (text.includes('retired') || text.includes('existsSync') || text.includes('assert.equal(fs.existsSync')) {
          continue;
        }
        ghosts.push({ test: testRel, deletedTarget: del });
      }
    }
  }
  return ghosts;
}

export function evaluateEcosystemImpact({
  root = DEFAULT_ROOT,
  baseRef = null,
  headRef = 'HEAD',
  changes = null,
  blobShaOverrides = {},
} = {}) {
  const absRoot = path.resolve(root);
  const violations = [];
  const warnings = [];
  const impactedSuites = new Set();

  // Load approved retirements
  const retireRel = 'sdd/approved-test-retirements.json';
  const retireAbs = path.join(absRoot, retireRel);
  let retirements = [];
  if (fs.existsSync(retireAbs)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(retireAbs, 'utf8'));
      if (!Array.isArray(parsed.retirements)) {
        return {
          exitCode: 2,
          error: `${retireRel}: 'retirements' must be an array`,
          violations: [],
          warnings: [],
          impactedSuites: [],
        };
      }
      retirements = parsed.retirements;
    } catch (err) {
      return {
        exitCode: 2,
        error: `${retireRel}: malformed JSON (${err instanceof Error ? err.message : String(err)})`,
        violations: [],
        warnings: [],
        impactedSuites: [],
      };
    }
  }
  const retirementByPath = new Map();
  for (const r of retirements) {
    if (!r || typeof r !== 'object' || typeof r.test_path !== 'string' || r.test_path.length === 0) {
      return {
        exitCode: 2,
        error: `${retireRel}: every retirement entry must have a non-empty string test_path`,
        violations: [],
        warnings: [],
        impactedSuites: [],
      };
    }
    if (retirementByPath.has(r.test_path)) {
      return {
        exitCode: 2,
        error: `${retireRel}: duplicate test_path "${r.test_path}"`,
        violations: [],
        warnings: [],
        impactedSuites: [],
      };
    }
    retirementByPath.set(r.test_path, r);
  }

  // Load verification catalog if present
  const catalogAbs = path.join(absRoot, 'tests/verification-catalog.json');
  const catalog = fs.existsSync(catalogAbs)
    ? JSON.parse(fs.readFileSync(catalogAbs, 'utf8'))
    : { suites: [] };

  const synthetic = changes !== null;
  const resolved = synthetic
    ? { base: baseRef, changes: expandSyntheticChanges(changes), resolved: true }
    : resolveGitChanges(absRoot, baseRef, headRef);

  if (!synthetic && !resolved.resolved) {
    return {
      exitCode: 2,
      error: `Unable to resolve git diff between base="${baseRef || process.env.GITHUB_BASE_REF || 'HEAD~1'}" and head="${headRef}"`,
      violations: [],
      warnings: [],
      impactedSuites: [],
    };
  }

  const headTree = synthetic ? null : getGitTreeBlobs(absRoot, headRef);
  if (!synthetic && !headTree) {
    return {
      exitCode: 2,
      error: `Unable to read git tree for head="${headRef}"`,
      violations: [],
      warnings: [],
      impactedSuites: [],
    };
  }

  const baseRetirementByPath = synthetic ? new Map() : loadBaseRetirements(absRoot, resolved.base, retireRel);
  const diffChanges = resolved.changes;
  const changedPaths = diffChanges.map((c) => c.path);
  const hasAnyTestChange = changedPaths.some(isTestFile);

  // Compute impacted test suites via catalog triggers
  for (const suite of catalog.suites || []) {
    const triggers = Array.isArray(suite.triggers) ? suite.triggers : [];
    for (const pat of triggers) {
      const re = globToRegex(pat);
      if (changedPaths.some((p) => re.test(p))) {
        impactedSuites.add(suite.path);
        break;
      }
    }
  }

  const deletedPaths = diffChanges.filter((ch) => ch.status === 'D').map((ch) => ch.path);
  const deletedPathSet = new Set(deletedPaths);

  for (const ch of diffChanges) {
    // Event A: new plugin or contract
    if (ch.status === 'A') {
      const pluginMatch = /^plugins\/([^/]+)\//.exec(ch.path);
      if (pluginMatch) {
        const manifestRel = `plugins/${pluginMatch[1]}/plugin.manifest.json`;
        if (!fs.existsSync(path.join(absRoot, manifestRel))) {
          violations.push({
            event: 'A',
            file: ch.path,
            reason: `New plugin directory plugins/${pluginMatch[1]}/ is missing SSOT ${manifestRel}`,
            remediation: `Create ${manifestRel} and run: node scripts/sync-ssot.mjs --target manifests`,
          });
        }
      }
      if (/^contracts\/[^/]+\.(?:json|yaml)$/.test(ch.path) && !hasAnyTestChange) {
        warnings.push({
          event: 'A',
          file: ch.path,
          reason: `New contract ${ch.path} added without a corresponding test file change`,
          remediation: 'Add an acceptance test covering the new contract and register it in tests/verification-catalog.json',
        });
      }
    }

    // Event M: contract schema change
    if (ch.status === 'M' && /^contracts\/[^/]+\.json$/.test(ch.path) && !hasAnyTestChange) {
      warnings.push({
        event: 'M',
        file: ch.path,
        reason: `Contract ${ch.path} modified without accompanying test update`,
        remediation: `Update impacted tests (${[...impactedSuites].slice(0, 3).join(', ') || 'tests/'}) and run: node scripts/sync-ssot.mjs --check`,
      });
    }

    // Event M (synthetic): modified registered test with stale git_blob_sha
    if (synthetic && ch.status === 'M' && retirementByPath.has(ch.path)) {
      const approval = retirementByPath.get(ch.path);
      const actualSha = Object.prototype.hasOwnProperty.call(blobShaOverrides, ch.path)
        ? blobShaOverrides[ch.path]
        : getGitBlobSha(absRoot, headRef, ch.path);
      if (!actualSha) {
        violations.push({
          event: 'M',
          file: ch.path,
          reason: `Unable to verify git_blob_sha for modified registered test ${ch.path} in synthetic mode`,
          remediation: `Provide blobShas["${ch.path}"] in --changes-json or update ${retireRel}`,
        });
      } else if (approval.git_blob_sha !== actualSha) {
        violations.push({
          event: 'M',
          file: ch.path,
          reason: `Stale git_blob_sha in ${retireRel} for ${ch.path}: HEAD is ${actualSha}, registered is ${approval.git_blob_sha}`,
          remediation: `Update git_blob_sha for ${ch.path} in ${retireRel} to ${actualSha}, or remove the retirement entry if the test is no longer scheduled for retirement`,
        });
      }
    }

    // Event D: deletion — enforce safe test retirement & ghost-test detection
    if (ch.status === 'D') {
      if (isTestFile(ch.path)) {
        const approval = retirementByPath.get(ch.path);
        const baseApproval = baseRetirementByPath.get(ch.path);
        const expectedSha = Object.prototype.hasOwnProperty.call(blobShaOverrides, ch.path)
          ? blobShaOverrides[ch.path]
          : getGitBlobSha(absRoot, resolved.base, ch.path);
        if (!approval) {
          violations.push({
            event: 'D',
            file: ch.path,
            reason: `Unapproved test deletion detected: ${ch.path} has no entry in ${retireRel}`,
            remediation: `Restore ${ch.path}, or add an approved retirement entry to ${retireRel} with git_blob_sha=${expectedSha || '<blob-sha>'} and negative_parity_verified: true`,
          });
        } else {
          const requiredFields = ['test_path', 'git_blob_sha', 'reason', 'replaced_by_or_retired_feature', 'approved_by'];
          const missing = requiredFields.filter((f) => !approval[f] || typeof approval[f] !== 'string');
          if (missing.length > 0 || approval.negative_parity_verified !== true) {
            violations.push({
              event: 'D',
              file: ch.path,
              reason: `Incomplete test retirement entry in ${retireRel} for ${ch.path} (missing: ${missing.join(', ') || 'none'}; negative_parity_verified=${String(approval.negative_parity_verified)})`,
              remediation: `Complete all required fields and set negative_parity_verified: true in ${retireRel}`,
            });
          } else if (expectedSha && approval.git_blob_sha !== expectedSha) {
            violations.push({
              event: 'D',
              file: ch.path,
              reason: `git_blob_sha mismatch for retired test ${ch.path}: expected ${expectedSha}, got ${approval.git_blob_sha}`,
              remediation: `Update git_blob_sha in ${retireRel} to ${expectedSha}`,
            });
          } else {
            const baseReqs = Array.isArray(baseApproval?.requires_deleted) ? baseApproval.requires_deleted : [];
            const headReqs = approval.requires_deleted;
            const headHasReqs = headReqs !== undefined;
            if (headHasReqs && (!Array.isArray(headReqs) || headReqs.length === 0 || headReqs.some((p) => !isCanonicalRepoPath(p)))) {
              violations.push({
                event: 'D',
                file: ch.path,
                reason: `Invalid requires_deleted in ${retireRel} for ${ch.path}`,
                remediation: `Set requires_deleted to a non-empty array of canonical repo-relative paths in ${retireRel}`,
              });
            } else if (baseReqs.length > 0 && (!headHasReqs || baseReqs.some((req) => !headReqs.includes(req)))) {
              const removedReqs = headHasReqs ? baseReqs.filter((req) => !headReqs.includes(req)) : baseReqs;
              violations.push({
                event: 'D',
                file: ch.path,
                reason: `Cannot remove or weaken base requires_deleted constraints while deleting ${ch.path}: missing ${removedReqs.join(', ')}`,
                remediation: `Restore requires_deleted (${removedReqs.join(', ')}) in ${retireRel} and delete those targets alongside ${ch.path}`,
              });
            } else {
              const effectiveReqs = [...new Set([...baseReqs, ...(headHasReqs ? headReqs : [])])];
              if (effectiveReqs.length > 0) {
                const invalidBase = effectiveReqs.filter((p) => !isCanonicalRepoPath(p));
                if (invalidBase.length > 0) {
                  violations.push({
                    event: 'D',
                    file: ch.path,
                    reason: `Invalid requires_deleted path(s) for ${ch.path}: ${invalidBase.join(', ')}`,
                    remediation: `Use canonical repo-relative POSIX paths in ${retireRel}`,
                  });
                } else {
                  const stillPresent = effectiveReqs.filter((reqPath) =>
                    targetExistsInTree(headTree, absRoot, reqPath, deletedPathSet, synthetic),
                  );
                  if (stillPresent.length > 0) {
                    violations.push({
                      event: 'D',
                      file: ch.path,
                      reason: `Premature test retirement: ${ch.path} cannot be deleted while required target(s) still exist: ${stillPresent.join(', ')}`,
                      remediation: `Delete ${stillPresent.join(', ')} in the same PR before retiring ${ch.path}, or restore ${ch.path}`,
                    });
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // Registry SHA & requires_deleted freshness check on live git HEAD
  if (headTree) {
    for (const entry of retirements) {
      if (deletedPathSet.has(entry.test_path)) continue;
      if (!headTree.has(entry.test_path)) continue;
      const actualSha = headTree.get(entry.test_path);
      if (actualSha !== entry.git_blob_sha) {
        violations.push({
          event: 'M',
          file: entry.test_path,
          reason: `Stale git_blob_sha in ${retireRel} for ${entry.test_path}: HEAD is ${actualSha}, registered is ${entry.git_blob_sha}`,
          remediation: `Update git_blob_sha for ${entry.test_path} in ${retireRel} to ${actualSha}, or remove the retirement entry if the test is no longer scheduled for retirement`,
        });
      }
      if (entry.requires_deleted !== undefined) {
        if (
          !Array.isArray(entry.requires_deleted) ||
          entry.requires_deleted.length === 0 ||
          entry.requires_deleted.some((p) => !isCanonicalRepoPath(p))
        ) {
          violations.push({
            event: 'M',
            file: entry.test_path,
            reason: `Invalid requires_deleted in ${retireRel} for ${entry.test_path}`,
            remediation: `Set requires_deleted to canonical repo-relative POSIX paths in ${retireRel}`,
          });
        }
      }
    }
  }

  // Ghost test check: deleted non-test files still referenced by remaining active tests
  for (const ghost of findGhostTestsReferencingDeleted(absRoot, deletedPaths)) {
    violations.push({
      event: 'D',
      file: ghost.test,
      reason: `Ghost test detected: ${ghost.test} still references deleted file ${ghost.deletedTarget}`,
      remediation: `Update ${ghost.test} or retire it cleanly via ${retireRel}`,
    });
  }

  return {
    exitCode: violations.length > 0 ? 1 : 0,
    baseRef: resolved.base,
    changedCount: diffChanges.length,
    impactedSuites: [...impactedSuites].sort(),
    violations,
    warnings,
  };
}

function parseCliArgs(argv) {
  const opts = { root: DEFAULT_ROOT, baseRef: null, headRef: 'HEAD', ci: false, json: false, changesJson: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--ci') opts.ci = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--base' && i + 1 < argv.length) opts.baseRef = argv[++i];
    else if (a === '--head' && i + 1 < argv.length) opts.headRef = argv[++i];
    else if (a === '--root' && i + 1 < argv.length) opts.root = argv[++i];
    else if (a === '--changes-json' && i + 1 < argv.length) opts.changesJson = argv[++i];
    else if (a === '--help' || a === '-h') {
      process.stdout.write(
        'Usage: node scripts/check-ecosystem-impact.mjs [--base <ref>] [--head <ref>] [--ci] [--json] [--root <dir>] [--changes-json <path>]\n',
      );
      process.exit(0);
    }
  }
  return opts;
}

const isDirectMain =
  Boolean(process.argv[1]) &&
  (() => {
    try {
      return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
    } catch {
      return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
    }
  })();

if (isDirectMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  let changes = null;
  let blobShaOverrides = {};
  if (opts.changesJson) {
    const payload = JSON.parse(fs.readFileSync(opts.changesJson, 'utf8'));
    changes = Array.isArray(payload) ? payload : payload.changes || [];
    blobShaOverrides = payload.blobShas || {};
  }
  const result = evaluateEcosystemImpact({
    root: opts.root,
    baseRef: opts.baseRef,
    headRef: opts.headRef,
    changes,
    blobShaOverrides,
  });
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.exitCode === 2) {
    process.stderr.write(`FATAL [ecosystem-impact]: ${result.error}\n`);
  } else if (result.exitCode === 1) {
    for (const v of result.violations) {
      process.stderr.write(`BLOCK [ecosystem-impact/${v.event}]: ${v.file}\n  Reason: ${v.reason}\n  Fix:    ${v.remediation}\n`);
    }
  } else {
    process.stdout.write(
      `check-ecosystem-impact: PASS (${result.changedCount} changed file(s), ${result.impactedSuites.length} impacted suite(s), ${result.warnings.length} warning(s))\n`,
    );
  }
  process.exit(result.exitCode);
}
