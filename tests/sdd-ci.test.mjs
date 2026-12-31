import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export const NEW_REQUIRED_CHECKS = [
  'ubuntu-node-test',
  'Lightweight git-diff check',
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

function remainingNodeTests() {
  return fs
    .readdirSync(path.join(REPO_ROOT, 'tests'))
    .filter((name) => name.endsWith('.test.mjs'))
    .map((name) => `tests/${name}`)
    .sort();
}

export function checkUbuntuCi(root = REPO_ROOT) {
  const errors = [];
  const testYml = fs.readFileSync(path.join(root, '.github/workflows/test.yml'), 'utf8');
  const guardYml = fs.readFileSync(path.join(root, '.github/workflows/sdd-guardrails.yml'), 'utf8');
  const ruleset = JSON.parse(fs.readFileSync(path.join(root, '.github/rulesets/main.json'), 'utf8'));

  if (!/runs-on:\s*ubuntu-latest/.test(testYml)) {
    errors.push('test.yml must run on ubuntu-latest');
  }
  if (/runs-on:\s*(macos-latest|windows-latest)/.test(testYml)) {
    errors.push('test.yml must not use macos-latest or windows-latest runners');
  }
  if (!/node --test tests\/\*\.test\.mjs/.test(testYml)) {
    errors.push('test.yml must run node --test tests/*.test.mjs');
  }
  if (!/name:\s*ubuntu-node-test/.test(testYml)) {
    errors.push('test.yml must publish the ubuntu-node-test check');
  }
  for (const legacy of ['test (ubuntu-latest)', 'test (macos-latest)', 'test (windows-latest)', 'required-checks']) {
    if (!testYml.includes(`name: ${legacy}`)) {
      errors.push(`test.yml must keep reporting legacy required check ${legacy} until the owner swaps GitHub rules`);
    }
  }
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
  if (!/name:\s*Lightweight git-diff check/.test(guardYml)) {
    errors.push('sdd-guardrails.yml must publish the Lightweight git-diff check');
  }
  if (!guardYml.includes('name: Lightweight Guardrails & Spec Drift Check')) {
    errors.push('sdd-guardrails.yml must keep reporting the legacy Spec Drift check name until the owner swaps GitHub rules');
  }
  if (!/git diff --check/.test(guardYml)) {
    errors.push('sdd-guardrails.yml must run a light git diff --check');
  }

  const required = ruleset.rules?.find((rule) => rule.type === 'required_status_checks');
  const contexts = (required?.parameters?.required_status_checks || []).map((item) => item.context);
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

  const remaining = remainingNodeTests();
  if (remaining.length === 0) {
    errors.push('no remaining tests/*.test.mjs suites found');
  }

  const retiredNeedles = [
    'plugins/sdd-',
    'mcp/sdd-forge-mcp',
    'mcp/ci-mcp',
    'mcp/local-env-mcp',
    'sdd-doctor.mjs',
    'v2-soft-guard.test.mjs',
    'bash -n install.sh',
    'bash -n uninstall.sh',
    'release-host-smoke.sh',
  ];
  const workflowDir = path.join(root, '.github/workflows');
  for (const name of fs.readdirSync(workflowDir).filter((entry) => entry.endsWith('.yml')).sort()) {
    const rel = `.github/workflows/${name}`;
    const text = fs.readFileSync(path.join(workflowDir, name), 'utf8');
    for (const needle of retiredNeedles) {
      if (text.includes(needle)) {
        errors.push(`${rel} still references retired runtime ${needle}`);
      }
    }
  }

  const tsconfig = JSON.parse(fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8'));
  for (const entry of [...(tsconfig.include || []), ...(tsconfig.compilerOptions?.typeRoots || [])]) {
    if (typeof entry === 'string' && (entry.includes('plugins/sdd-') || entry.includes('mcp/'))) {
      errors.push(`tsconfig.json still includes retired runtime path ${entry}`);
    }
  }

  return { ok: errors.length === 0, errors, remaining };
}

describe('sdd Ubuntu-first CI', () => {
  it('requires identical source-exact CI evidence before tag creation and before release', () => {
    const read = name => fs.readFileSync(path.join(REPO_ROOT, '.github/workflows', name), 'utf8');
    const publish = read('publish-release.yml');
    const gate = workflow => {
      const block = workflow.match(/COUNT="\$\(gh api [\s\S]*?\n          if \[\[ ! [^\n]+/);
      assert.ok(block, 'missing source-exact CI check');
      return block[0];
    };
    const check = gate(read('release.yml'));
    assert.equal(gate(publish), check);
    assert.ok(publish.includes('SHA="$TARGET"\n          ' + check));
    assert.ok(publish.indexOf(check) < publish.indexOf('gh api --method POST'));
    assert.match(publish.slice(publish.indexOf(check), publish.indexOf('gh api --method POST')), /\n            exit 1\n          fi/);
    for (const marker of ['--paginate', '.head_sha == $sha', '.path == ".github/workflows/test.yml"',
      '.status == "completed"', '.conclusion == "success"', '.repository.full_name == $repo',
      '.head_repository.full_name == $repo', '.event == "push" and .head_branch == "main"',
      '.event == "workflow_dispatch"', '[[ ! "$COUNT" =~ ^[1-9][0-9]*$ ]]']) {
      assert.ok(check.includes(marker), marker);
    }
  });

  it('requires GitHub identity before writing release provenance', (t) => {
    const workflow = readUtf8('.github/workflows/release.yml');
    const step = workflow.split('      - name: Record immutable build inputs')[1];
    const script = step.match(/node - <<'EOF'\n([\s\S]+?)\n          EOF/)[1];
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-provenance-'));
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    const output = path.join(cwd, 'release-provenance.json');
    const run = (env) => spawnSync(process.execPath, ['-'], { input: script, cwd, env, encoding: 'utf8' });
    const identity = { GITHUB_REPOSITORY_ID: '123', GITHUB_REPOSITORY_OWNER_ID: '456', RUNNER_ENVIRONMENT: 'github-hosted' };
    const env = { ...process.env, ...identity, GITHUB_EVENT_NAME: 'release' };
    for (const key of Object.keys(identity)) {
      const incomplete = { ...env };
      delete incomplete[key];
      const result = run(incomplete);
      assert.equal(result.status, 1, result.stderr);
      assert.ok(result.stderr.includes(key), result.stderr);
      assert.ok(!fs.existsSync(output));
    }
    const result = run(env);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(output, 'utf8')).buildDefinition.internalParameters.github,
      { event_name: 'release', repository_id: '123', repository_owner_id: '456', runner_environment: 'github-hosted' });
  });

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

  it('fails closed when any workflow or tsconfig still names retired runtime paths', () => {
    const result = checkUbuntuCi(REPO_ROOT);
    assert.equal(
      result.errors.some((error) => error.includes('still references retired runtime') || error.includes('retired runtime path')),
      false,
      result.errors.join('\n'),
    );
  });
});
