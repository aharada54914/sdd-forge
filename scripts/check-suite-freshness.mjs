#!/usr/bin/env node
// Suite execution freshness (v23-audit-remediation T-017 / REQ-021 / AC-029).
//
//   --merge <dir> --out <file>
//       Merge the per-runtime reports written by scripts/run-catalog-suites.mjs
//       into one sdd-suite-runs/v1 report (used by full-regression.yml).
//   --check <file> [--max-age-days 14] [--now <ISO>] [--require-pass]
//       Fail (exit 1) unless every suite in tests/verification-catalog.json has
//       a run in <file> whose ranAt is within the window. Suites retired through
//       sdd/approved-test-retirements.json are removed from the catalog, so the
//       catalog is exactly the set of non-retired suites. A missing report is a
//       failure, never a skip (fail closed). Used by publish-release.yml.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SUITE_RUNS_SCHEMA = 'sdd-suite-runs/v1';
export const DEFAULT_MAX_AGE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export function mergeReports(reports) {
  const byPath = new Map();
  const commits = new Set();
  for (const report of reports) {
    if (report?.schema !== SUITE_RUNS_SCHEMA) throw new Error(`unexpected schema: ${report?.schema}`);
    if (report.commit) commits.add(report.commit);
    for (const suite of report.suites ?? []) {
      const prev = byPath.get(suite.path);
      if (!prev || Date.parse(suite.ranAt) > Date.parse(prev.ranAt)) byPath.set(suite.path, suite);
    }
  }
  return {
    schema: SUITE_RUNS_SCHEMA,
    runtime: 'all',
    commit: commits.size === 1 ? [...commits][0] : null,
    commits: [...commits].sort(),
    generatedAt: new Date().toISOString(),
    suites: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

export function checkFreshness({ catalogSuites, report, now = new Date(), maxAgeDays = DEFAULT_MAX_AGE_DAYS, requirePass = false }) {
  const errors = [];
  if (!report || report.schema !== SUITE_RUNS_SCHEMA) {
    return [`suite-runs report missing or has the wrong schema (expected ${SUITE_RUNS_SCHEMA})`];
  }
  const runs = new Map((report.suites ?? []).map((s) => [s.path, s]));
  const limit = now.getTime() - maxAgeDays * DAY_MS;
  for (const suite of catalogSuites) {
    const run = runs.get(suite.path);
    if (!run) {
      errors.push(`${suite.path}: no recorded run`);
      continue;
    }
    const ranAt = Date.parse(run.ranAt);
    if (!Number.isFinite(ranAt)) errors.push(`${suite.path}: invalid ranAt ${JSON.stringify(run.ranAt)}`);
    else if (ranAt < limit) errors.push(`${suite.path}: last run ${run.ranAt} is older than ${maxAgeDays} days`);
    if (requirePass && run.status !== 'pass') errors.push(`${suite.path}: last run status is ${run.status}`);
  }
  return errors;
}

export function loadCatalogSuites(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, 'tests/verification-catalog.json'), 'utf8')).suites;
}

function parseArgs(argv) {
  const args = { maxAgeDays: DEFAULT_MAX_AGE_DAYS, requirePass: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--merge') args.merge = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--check') args.check = argv[++i];
    else if (a === '--max-age-days') args.maxAgeDays = Number(argv[++i]);
    else if (a === '--now') args.now = new Date(argv[++i]);
    else if (a === '--require-pass') args.requirePass = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!args.merge && !args.check) throw new Error('one of --merge or --check is required');
  if (args.merge && !args.out) throw new Error('--merge requires --out');
  if (!Number.isFinite(args.maxAgeDays) || args.maxAgeDays <= 0) throw new Error('--max-age-days must be positive');
  if (args.now && Number.isNaN(args.now.getTime())) throw new Error('--now must be an ISO date');
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.merge) {
    const dir = path.resolve(args.merge);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
    if (files.length === 0) throw new Error(`no per-runtime reports in ${dir}`);
    const merged = mergeReports(files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))));
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(path.resolve(args.out), `${JSON.stringify(merged, null, 2)}\n`);
    process.stdout.write(`merged ${files.length} report(s), ${merged.suites.length} suites -> ${args.out}\n`);
    return 0;
  }
  const file = path.resolve(args.check);
  const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const errors = checkFreshness({ catalogSuites: loadCatalogSuites(), report, now: args.now ?? new Date(), maxAgeDays: args.maxAgeDays, requirePass: args.requirePass });
  if (errors.length > 0) {
    process.stderr.write(`suite freshness: FAIL (${errors.length})\n${errors.map((e) => `  - ${e}`).join('\n')}\n`);
    return 1;
  }
  process.stdout.write(`suite freshness: OK (window ${args.maxAgeDays} days)\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main());
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
}
