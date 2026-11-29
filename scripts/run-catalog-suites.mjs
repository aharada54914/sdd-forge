#!/usr/bin/env node
// Run every suite in tests/verification-catalog.json for one runtime and
// record per-suite results (v23-audit-remediation T-005 / AC-014, T-017 / AC-029).
//
// The weekly full-regression workflow calls this once per runtime. A failing
// suite never stops the run; the exit code is 1 when any suite failed so the
// job is visibly red, but the workflow is not part of required-checks.
//
// Usage:
//   node scripts/run-catalog-suites.mjs --runtime <bash|powershell|python|node>
//        [--out reports/verification/suite-runs-<runtime>.json] [--timeout-sec 900]
//        [--only <path>]...
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SUITE_RUNS_SCHEMA = 'sdd-suite-runs/v1';
const RUNTIMES = new Set(['bash', 'powershell', 'python', 'node']);

export function commandFor(runtime, suitePath) {
  switch (runtime) {
    case 'bash':
      return ['bash', [suitePath]];
    case 'powershell':
      return ['pwsh', ['-NoProfile', '-NonInteractive', '-File', suitePath]];
    case 'python':
      return [process.platform === 'win32' ? 'python' : 'python3', [suitePath]];
    case 'node':
      return [process.execPath, ['--test', suitePath]];
    default:
      throw new Error(`unknown runtime: ${runtime}`);
  }
}

export function loadCatalogSuites(root = ROOT) {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'tests/verification-catalog.json'), 'utf8'));
  return catalog.suites;
}

function parseArgs(argv) {
  const args = { only: [], timeoutSec: 900 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--runtime') args.runtime = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--timeout-sec') args.timeoutSec = Number(argv[++i]);
    else if (a === '--only') args.only.push(argv[++i]);
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!RUNTIMES.has(args.runtime)) throw new Error(`--runtime must be one of ${[...RUNTIMES].join(', ')}`);
  if (!Number.isFinite(args.timeoutSec) || args.timeoutSec <= 0) throw new Error('--timeout-sec must be positive');
  args.out ??= `reports/verification/suite-runs-${args.runtime}.json`;
  return args;
}

function gitHead(root) {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

export function runSuites({ root = ROOT, runtime, timeoutSec = 900, only = [] }) {
  const suites = loadCatalogSuites(root).filter((s) => s.runtime === runtime && (only.length === 0 || only.includes(s.path)));
  const results = [];
  // A parent `node --test` leaks NODE_TEST_CONTEXT, which makes a child
  // `node --test` report to the parent instead of exiting nonzero.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const suite of suites) {
    const [cmd, args] = commandFor(runtime, suite.path);
    const ranAt = new Date().toISOString();
    const started = Date.now();
    const r = spawnSync(cmd, args, { cwd: root, env, encoding: 'utf8', timeout: timeoutSec * 1000, maxBuffer: 64 * 1024 * 1024 });
    const durationMs = Date.now() - started;
    let status;
    if (r.error && r.error.code === 'ENOENT') status = 'interpreter-missing';
    else if (r.error && r.error.code === 'ETIMEDOUT') status = 'timeout';
    else if (!fs.existsSync(path.join(root, suite.path))) status = 'file-missing';
    else status = r.status === 0 ? 'pass' : 'fail';
    const tail = `${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').slice(-40).join('\n');
    results.push({ path: suite.path, runtime, status, exitCode: r.status, signal: r.signal ?? null, durationMs, ranAt, outputTail: status === 'pass' ? '' : tail });
  }
  return results;
}

export function summarize(results) {
  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const failed = results.filter((r) => r.status !== 'pass');
  const lines = [`### Full regression — ${results[0]?.runtime ?? 'n/a'}`, '', `Total ${results.length}: ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'}`, ''];
  if (failed.length > 0) {
    lines.push('| Suite | Status | Exit |', '|---|---|---|');
    for (const f of failed) lines.push(`| \`${f.path}\` | ${f.status} | ${f.exitCode ?? f.signal ?? ''} |`);
  }
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const results = runSuites({ runtime: args.runtime, timeoutSec: args.timeoutSec, only: args.only });
  const report = { schema: SUITE_RUNS_SCHEMA, runtime: args.runtime, commit: gitHead(ROOT), platform: process.platform, generatedAt: new Date().toISOString(), suites: results };
  const out = path.resolve(ROOT, args.out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  const summary = summarize(results);
  process.stdout.write(`${summary}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n\n`);
  process.exit(results.every((r) => r.status === 'pass') ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  });
}
