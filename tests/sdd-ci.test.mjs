import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export const NEW_REQUIRED_CHECKS = [
  'ubuntu-node-test',
  'Lightweight git-diff check',
  'CI base policy',
];

export const LEGACY_REQUIRED_CHECKS = [
  'test (ubuntu-latest)',
  'test (macos-latest)',
  'test (windows-latest)',
  'required-checks',
  'Lightweight Guardrails & Spec Drift Check',
];

function readUtf8(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

function remainingNodeTests(root) {
  return fs
    .readdirSync(path.join(root, 'tests'))
    .filter((name) => name.endsWith('.test.mjs'))
    .map((name) => `tests/${name}`)
    .sort();
}

export function checkUbuntuCi(root = REPO_ROOT) {
  const errors = [];
  const testYml = fs.readFileSync(path.join(root, '.github/workflows/test.yml'), 'utf8');
  const guardYml = fs.readFileSync(path.join(root, '.github/workflows/sdd-guardrails.yml'), 'utf8');
  const ruleset = JSON.parse(fs.readFileSync(path.join(root, '.github/rulesets/main.json'), 'utf8'));

  const policy = spawnSync('python3', ['-I', path.join(REPO_ROOT, '.github/scripts/ci-policy.py')], {
    cwd: root, encoding: 'utf8',
  });
  if (policy.status !== 0) errors.push(String(policy.error ?? policy.stderr));
  for (const banned of [
    'mcp/sdd-forge-mcp',
    'plugins/sdd-quality-loop',
    'install.sh',
    'v2-soft-guard.test.mjs',
    'sdd-doctor.mjs',
  ]) {
    if (testYml.includes(banned)) {
      errors.push(`test.yml still references retired runtime ${banned}`);
    }
  }

  if (/check-spec-drift|sdd-doctor|v2-soft-guard|plugins\/sdd-quality-loop|\.spec-baseline\.json/.test(guardYml)) {
    errors.push('sdd-guardrails.yml still runs the heavy Spec Drift / v2 guardrail suite');
  }
  const required = ruleset.rules?.find((rule) => rule.type === 'required_status_checks');
  if (required?.parameters?.strict_required_status_checks_policy !== true) errors.push('latest base required');
  if (ruleset.bypass_actors?.length) errors.push('CI template cannot bypass checks');
  const checks = required?.parameters?.required_status_checks || [];
  if (checks.some(check => check.integration_id !== 15368)) errors.push('expected GitHub Actions as check source');
  const contexts = checks.map(item => item.context);
  for (const name of NEW_REQUIRED_CHECKS) {
    if (!contexts.includes(name)) {
      errors.push(`.github/rulesets/main.json must require ${name}`);
    }
  }
  for (const name of LEGACY_REQUIRED_CHECKS) {
    if (contexts.includes(name)) {
      errors.push(`.github/rulesets/main.json still requires legacy check ${name}`);
    }
  }

  const remaining = remainingNodeTests(root);
  if (remaining.length === 0) {
    errors.push('no remaining tests/*.test.mjs suites found');
  }

  return { ok: errors.length === 0, errors, remaining };
}

describe('sdd Ubuntu-first CI', () => {
  it('runs remaining node:test suites on Ubuntu and publishes the new check names', () => {
    const result = checkUbuntuCi(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
    assert.ok(result.remaining.includes('tests/sdd-distribution.test.mjs'));
    assert.ok(result.remaining.includes('tests/sdd-ci.test.mjs'));
  });

  it('fails closed when the workflow still uses the v2 matrix or Spec Drift job', () => {
    const testYml = readUtf8('.github/workflows/test.yml');
    assert.equal(/runs-on:\s*(macos-latest|windows-latest)/.test(testYml), false);
    assert.equal(testYml.includes('v2-soft-guard.test.mjs'), false);
  });
});

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-ci-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['test.yml', 'sdd-guardrails.yml', 'ci-base-policy.yml']) {
    const rel = '.github/workflows/' + file;
    fs.cpSync(path.join(REPO_ROOT, rel), path.join(cwd, rel));
  }
  fs.cpSync(path.join(REPO_ROOT, '.github/rulesets/main.json'), path.join(cwd, '.github/rulesets/main.json'));
  fs.mkdirSync(path.join(cwd, 'tests'));
  const suite = path.join(cwd, 'tests/example.test.mjs');
  fs.writeFileSync(suite, "import test from 'node:test'; test('real', () => {});\n");
  const git = (...args) => execFileSync('git', ['-c', 'user.email=fixture@example.org',
    '-c', 'user.name=Fixture', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
  const commit = () => {
    git('add', '.');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  return { cwd, suite, git, commit };
}

it('rejects comments masquerading as runs, skipped jobs, other runners and forgiving errors', t => {
  const { cwd } = fixture(t);
  const rel = '.github/workflows/test.yml';
  const original = readUtf8(rel);
  assert.deepEqual(checkUbuntuCi(cwd).errors, []);
  for (const [before, after] of [
    ['run: node --test', 'run: true # node --test'],
    ['    name: ubuntu-node-test', '    if: false\n    name: ubuntu-node-test'],
    ['runs-on: ubuntu-latest', 'runs-on: windows-2025'],
    ['run: node --test', 'continue-on-error: true\n        run: node --test'],
    ['if: always()', 'if: success()'],
  ]) {
    fs.writeFileSync(path.join(cwd, rel), original.replace(before, after));
    assert.equal(checkUbuntuCi(cwd).ok, false, after);
  }
});

it('reads the base approval, never the proposed policy, when a required suite disappears', t => {
  const { cwd, git, commit, suite } = fixture(t);
  const approved = path.join(cwd, 'sdd/approved-test-retirements.json');
  fs.mkdirSync(path.dirname(approved));
  fs.writeFileSync(approved, JSON.stringify({ retirements: [] }));
  fs.writeFileSync(path.join(cwd, 'product.mjs'), '');
  const original = commit();
  const blob = git('rev-parse', 'HEAD:tests/example.test.mjs');
  const approval = {
    retirements: [{ test_path: 'tests/example.test.mjs', git_blob_sha: blob,
      reason: 'retired', replaced_by_or_retired_feature: 'feature', approved_by: 'fixture',
      negative_parity_verified: true, requires_deleted: ['product.mjs'] }],
  };
  const check = (base, head) => spawnSync('python3',
    ['-I', path.join(REPO_ROOT, '.github/scripts/ci-policy.py'), base, head], { cwd, encoding: 'utf8' });
  fs.writeFileSync(approved, JSON.stringify(approval));
  const reviewed = commit();
  fs.unlinkSync(suite);
  const partial = commit();
  fs.unlinkSync(path.join(cwd, 'product.mjs'));
  const head = commit();
  git('checkout', '-q', original);
  assert.match(check(original, head).stderr, /unapproved test retirement/);
  git('checkout', '-q', reviewed);
  assert.match(check(reviewed, partial).stderr, /unapproved test retirement/);
  const result = check(reviewed, head);
  assert.equal(result.status, 0, result.stderr);
  assert.match(check(original, head).stderr, /stale base checkout/);
});

it('requires native per-file results for the checked-out Linux candidate', t => {
  const { cwd, suite, commit } = fixture(t);
  const revision = commit();
  const run = (sha = revision, os = 'Linux') => {
    const env = { ...process.env, RUNNER_OS: os, GITHUB_SHA: sha };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_OPTIONS;
    return spawnSync(process.execPath, ['--test',
      '--test-reporter=' + path.join(REPO_ROOT, '.github/scripts/ci-reporter.mjs'), suite],
    { cwd, env, encoding: 'utf8' });
  };
  const real = run();
  assert.equal(real.status, 0, real.stderr);
  assert.ok(real.stdout.includes(revision));
  assert.notEqual(run('0'.repeat(40)).status, 0);
  assert.notEqual(run(revision, 'Windows').status, 0);
  fs.writeFileSync(path.join(cwd, 'tests/omitted.test.mjs'), '');
  assert.notEqual(run().status, 0);
  fs.unlinkSync(path.join(cwd, 'tests/omitted.test.mjs'));
  for (const body of ['console.log("100 tests passed");', "import test from 'node:test'; test.skip('fake', () => {});"]) {
    fs.writeFileSync(suite, body);
    assert.notEqual(run().status, 0);
  }
});

it('checks overlapping changes against the trusted base, including after unrelated base updates', t => {
  const { cwd, git, commit, suite } = fixture(t);
  const original = commit();
  fs.writeFileSync(path.join(cwd, 'notes.md'), 'docs');
  const updatedBase = commit();
  git('checkout', '-q', original);
  fs.writeFileSync(path.join(cwd, 'experiment.md'), 'demo');
  const safe = commit();
  fs.writeFileSync(suite, '// removed');
  const changed = commit();
  git('checkout', '-q', updatedBase);
  const check = head => spawnSync('python3',
    ['-I', path.join(REPO_ROOT, '.github/scripts/ci-policy.py'), updatedBase, head], { cwd, encoding: 'utf8' });
  const allowed = check(safe);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(check(changed).stderr, /no matching prior base approval/);
});
