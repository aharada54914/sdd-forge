#!/usr/bin/env node
/**
 * Compares tests/verification-catalog.json with what .github/workflows/test.yml
 * actually runs (#862). A suite is "run" only when a current job's steps name
 * its path. The v1 `ci_jobs` field was removed (v23-audit-remediation REQ-007):
 * the workflow is the only source of truth for execution.
 *
 * `--check` also enforces (REQ-007 / AC-011):
 *   - no suite carries `ci_jobs`;
 *   - every test file test.yml runs is registered in the catalog;
 *   - every "run" suite has at least one `triggers` glob (used by TIA);
 *   - every trigger glob matches at least one tracked file (no vacuous triggers).
 *
 * Usage:
 *   node tests/verification-catalog-status.mjs           # print the report
 *   node tests/verification-catalog-status.mjs --write   # update docs/operations/verification-catalog-status.md
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPORT_PATH = 'docs/operations/verification-catalog-status.md';

// Job id -> the job's text, from the top-level `jobs:` mapping (2-space keys).
export function parseWorkflowJobs(workflowText) {
  const lines = workflowText.split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const jobs = new Map();
  let current = null;
  for (const line of start === -1 ? [] : lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const key = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key) {
      current = key[1];
      jobs.set(current, '');
    } else if (current) {
      jobs.set(current, `${jobs.get(current)}${line}\n`);
    }
  }
  return jobs;
}

export function globToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function trackedFiles(root) {
  try {
    return execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

const SUITE_FILE = /tests\/[A-Za-z0-9_./-]+\.(?:test\.mjs|tests\.(?:py|sh|ps1))/g;

export function classifyCatalog(root = REPO_ROOT) {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'tests/verification-catalog.json'), 'utf8'));
  const workflowText = fs.readFileSync(path.join(root, '.github/workflows/test.yml'), 'utf8');
  const jobs = parseWorkflowJobs(workflowText);
  const files = trackedFiles(root);
  const suites = catalog.suites.map((suite) => {
    const runIn = [...jobs].filter(([, text]) => text.includes(suite.path)).map(([id]) => id);
    let state = 'not-in-ci';
    if (!fs.existsSync(path.join(root, suite.path))) state = 'file-missing';
    else if (runIn.length > 0) state = 'run';
    const triggers = Array.isArray(suite.triggers) ? suite.triggers : [];
    const vacuousTriggers = files.length === 0 ? [] : triggers.filter((t) => !files.some((f) => globToRegExp(t).test(f)));
    return { path: suite.path, runIn, state, triggers, vacuousTriggers, hasCiJobs: Object.prototype.hasOwnProperty.call(suite, 'ci_jobs') };
  });
  const registered = new Set(catalog.suites.map((suite) => suite.path));
  const unregisteredRun = [...new Set(workflowText.match(SUITE_FILE) || [])].filter((p) => !registered.has(p)).sort();
  return { jobs: [...jobs.keys()], suites, unregisteredRun };
}

const STATE_LABEL = { run: '実行中', 'not-in-ci': 'CI 外（ファイルあり・現行ジョブは実行しない）', 'file-missing': '廃止（ファイルなし）' };

export function checkCatalog(classified) {
  const errors = [];
  const missing = classified.suites.filter((s) => s.state === 'file-missing');
  if (missing.length > 0) errors.push(`file-missing suites (${missing.length}): ${missing.map((s) => s.path).join(', ')}`);
  const withCiJobs = classified.suites.filter((s) => s.hasCiJobs);
  if (withCiJobs.length > 0) errors.push(`retired field ci_jobs is still present on ${withCiJobs.length} suite(s), e.g. ${withCiJobs[0].path}`);
  if (classified.unregisteredRun.length > 0) errors.push(`test.yml runs suites that are not in the catalog: ${classified.unregisteredRun.join(', ')}`);
  const noTriggers = classified.suites.filter((s) => s.state === 'run' && s.triggers.length === 0);
  if (noTriggers.length > 0) errors.push(`run suites without triggers (TIA cannot select them): ${noTriggers.map((s) => s.path).join(', ')}`);
  const vacuous = classified.suites.filter((s) => s.vacuousTriggers.length > 0);
  if (vacuous.length > 0) errors.push(`trigger globs that match no tracked file: ${vacuous.map((s) => `${s.path} -> ${s.vacuousTriggers.join(', ')}`).join('; ')}`);
  return errors;
}

export function renderReport({ jobs, suites }) {
  const count = (state) => suites.filter((s) => s.state === state).length;
  const out = [
    '# Verification catalog status',
    '',
    '<!-- Generated by `node tests/verification-catalog-status.mjs --write`. Do not edit by hand. -->',
    '',
    '実行状態は `.github/workflows/test.yml` の手順だけから判定します。カタログの登録だけでは「CI で実行済み」と数えません（#862）。',
    'v1 の `ci_jobs` フィールドは v23-audit-remediation（REQ-007）で削除しました。',
    '',
    `現行ジョブ: ${jobs.map((j) => `\`${j}\``).join(', ')}`,
    '',
    '## 集計',
    '',
    '| 状態 | スイート数 |',
    '|---|---|',
    `| 実行中 | ${count('run')} |`,
    `| CI 外 | ${count('not-in-ci')} |`,
    `| 廃止 | ${count('file-missing')} |`,
    `| 合計 | ${suites.length} |`,
    '',
    '## 実行中のスイートと TIA の triggers',
    '',
    '| スイート | 実行している現行ジョブ | triggers |',
    '|---|---|---|',
  ];
  for (const s of suites.filter((x) => x.state === 'run')) {
    out.push(`| \`${s.path}\` | ${s.runIn.map((j) => `\`${j}\``).join(', ')} | ${s.triggers.map((t) => `\`${t}\``).join(', ') || '—'} |`);
  }
  out.push('', `CI 外のスイート（${count('not-in-ci')} 件）は週次の \`full-regression\` ジョブで実行します（v23-audit-remediation REQ-008）。`, '');
  return out.join('\n');
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const classified = classifyCatalog();
  const report = renderReport(classified);
  if (process.argv.includes('--write')) {
    fs.writeFileSync(path.join(REPO_ROOT, REPORT_PATH), report, 'utf8');
  } else if (process.argv.includes('--check')) {
    const reportPath = path.join(REPO_ROOT, REPORT_PATH);
    const current = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : '';
    const errors = checkCatalog(classified);
    if (current !== report) {
      errors.push(`${REPORT_PATH} is out of date. Run: node tests/verification-catalog-status.mjs --write`);
    }
    if (errors.length > 0) {
      for (const e of errors) process.stderr.write(`FAIL [verification-catalog-status]: ${e}\n`);
      process.exit(1);
    }
    process.stdout.write(`verification-catalog-status --check: CLEAN (${classified.suites.length} suites, 0 file-missing)\n`);
  } else if (process.argv.includes('--suite-runs')) {
    // T-017: print last-run date per suite from a full-regression report.
    // Read-only; the committed report never depends on run dates.
    const file = process.argv[process.argv.indexOf('--suite-runs') + 1];
    const runs = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).suites ?? [] : [];
    const byPath = new Map(runs.map((r) => [r.path, r]));
    const lines = ['| Suite | Runtime | Last run | Status |', '|---|---|---|---|'];
    for (const suite of classified.suites) {
      const run = byPath.get(suite.path);
      lines.push(`| \`${suite.path}\` | ${suite.runtime ?? run?.runtime ?? "-"} | ${run?.ranAt ?? 'never'} | ${run?.status ?? '-'} |`);
    }
    process.stdout.write(`${lines.join('\n')}\n`);
  } else {
    process.stdout.write(report);
  }
}
