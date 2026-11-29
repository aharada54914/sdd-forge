// v23-audit-remediation T-005 (AC-014) / T-017 (AC-029):
// weekly full-regression runner and suite execution freshness.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkFreshness, mergeReports, SUITE_RUNS_SCHEMA } from '../scripts/check-suite-freshness.mjs';
import { commandFor, summarize } from '../scripts/run-catalog-suites.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = new Date('2026-11-29T00:00:00Z');
const suites = [{ path: 'tests/a.test.mjs', runtime: 'node' }, { path: 'tests/b.tests.py', runtime: 'python' }];
const report = (entries) => ({ schema: SUITE_RUNS_SCHEMA, suites: entries });
const run = (p, ranAt, status = 'pass') => ({ path: p, ranAt, status });

describe('AC-029 suite freshness', () => {
  it('passes when every catalog suite ran within 14 days', () => {
    const r = report([run('tests/a.test.mjs', '2026-11-20T00:00:00Z'), run('tests/b.tests.py', '2026-11-28T00:00:00Z', 'fail')]);
    assert.deepEqual(checkFreshness({ catalogSuites: suites, report: r, now: NOW }), []);
  });

  it('fails when a suite last ran more than 14 days ago', () => {
    const r = report([run('tests/a.test.mjs', '2026-11-14T23:59:59Z'), run('tests/b.tests.py', '2026-11-28T00:00:00Z')]);
    const errors = checkFreshness({ catalogSuites: suites, report: r, now: NOW });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /tests\/a\.test\.mjs: last run .* older than 14 days/);
  });

  it('fails when a non-retired suite has no recorded run', () => {
    const errors = checkFreshness({ catalogSuites: suites, report: report([run('tests/a.test.mjs', '2026-11-28T00:00:00Z')]), now: NOW });
    assert.deepEqual(errors, ['tests/b.tests.py: no recorded run']);
  });

  it('fails closed when the report is missing or has the wrong schema', () => {
    assert.equal(checkFreshness({ catalogSuites: suites, report: null, now: NOW }).length, 1);
    assert.equal(checkFreshness({ catalogSuites: suites, report: { schema: 'other', suites: [] }, now: NOW }).length, 1);
  });

  it('fails on an unparseable ranAt and, with requirePass, on a failing run', () => {
    const r = report([run('tests/a.test.mjs', 'yesterday'), run('tests/b.tests.py', '2026-11-28T00:00:00Z', 'fail')]);
    const errors = checkFreshness({ catalogSuites: suites, report: r, now: NOW, requirePass: true });
    assert.equal(errors.length, 2);
  });

  it('CLI --check exits 1 for a missing report (no silent skip)', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-suite-freshness.mjs'), '--check', path.join(os.tmpdir(), 'no-such-suite-runs.json')], { encoding: 'utf8' });
    assert.equal(r.status, 1, r.stderr);
  });
});

describe('AC-014 full-regression runner', () => {
  it('merges per-runtime reports keeping the latest run per suite', () => {
    const merged = mergeReports([
      { schema: SUITE_RUNS_SCHEMA, commit: 'abc', suites: [run('tests/a.test.mjs', '2026-11-20T00:00:00Z', 'fail')] },
      { schema: SUITE_RUNS_SCHEMA, commit: 'abc', suites: [run('tests/a.test.mjs', '2026-11-21T00:00:00Z'), run('tests/b.tests.py', '2026-11-21T00:00:00Z')] },
    ]);
    assert.equal(merged.commit, 'abc');
    assert.deepEqual(merged.suites.map((s) => [s.path, s.status]), [['tests/a.test.mjs', 'pass'], ['tests/b.tests.py', 'pass']]);
    assert.throws(() => mergeReports([{ schema: 'x', suites: [] }]), /unexpected schema/);
  });

  it('maps every catalog runtime to an interpreter command', () => {
    const runtimes = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/verification-catalog.json'), 'utf8')).suites.map((s) => s.runtime));
    for (const rt of runtimes) assert.ok(Array.isArray(commandFor(rt, 'x')[1]), rt);
    assert.throws(() => commandFor('perl', 'x'), /unknown runtime/);
  });

  it('records a failing suite without stopping and lists it in the summary', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'full-regression-'));
    fs.mkdirSync(path.join(tmp, 'tests'));
    fs.writeFileSync(path.join(tmp, 'tests/ok.test.mjs'), "import { it } from 'node:test'; it('ok', () => {});\n");
    fs.writeFileSync(path.join(tmp, 'tests/bad.test.mjs'), "import { it } from 'node:test'; it('bad', () => { throw new Error('x'); });\n");
    fs.writeFileSync(path.join(tmp, 'tests/verification-catalog.json'), JSON.stringify({ suites: [
      { path: 'tests/bad.test.mjs', runtime: 'node' }, { path: 'tests/ok.test.mjs', runtime: 'node' }, { path: 'tests/x.tests.py', runtime: 'python' },
    ] }));
    fs.mkdirSync(path.join(tmp, 'scripts'));
    fs.copyFileSync(path.join(ROOT, 'scripts/run-catalog-suites.mjs'), path.join(tmp, 'scripts/run-catalog-suites.mjs'));
    const r = spawnSync(process.execPath, ['scripts/run-catalog-suites.mjs', '--runtime', 'node', '--out', 'out.json'], { cwd: tmp, encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const out = JSON.parse(fs.readFileSync(path.join(tmp, 'out.json'), 'utf8'));
    assert.deepEqual(out.suites.map((s) => [s.path, s.status]), [['tests/bad.test.mjs', 'fail'], ['tests/ok.test.mjs', 'pass']]);
    assert.match(summarize(out.suites), /`tests\/bad\.test\.mjs` \| fail/);
  });

  it('full-regression.yml is weekly, per runtime, continue-on-error, and not a required check', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/full-regression.yml'), 'utf8');
    assert.match(wf, /cron: '17 18 \* \* 0'/);
    assert.match(wf, /workflow_dispatch:/);
    assert.match(wf, /continue-on-error: true/);
    for (const rt of ['bash', 'python', 'node', 'powershell']) assert.match(wf, new RegExp(`runtime: ${rt}\\b`));
    assert.match(wf, /suite-runs\.json/);
    const testYml = fs.readFileSync(path.join(ROOT, '.github/workflows/test.yml'), 'utf8');
    assert.doesNotMatch(testYml, /full-regression/);
  });
});
