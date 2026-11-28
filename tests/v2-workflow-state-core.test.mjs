import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSpecBaseline } from '../plugins/sdd-quality-loop/scripts/v2/record-spec-baseline.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CHECK_SH = path.join(REPO_ROOT, 'plugins/sdd-quality-loop/scripts/check-workflow-state.sh');
const CHECK_PS1 = path.join(REPO_ROOT, 'plugins/sdd-quality-loop/scripts/check-workflow-state.ps1');
const BASELINE_COMMIT = '0369c8c96de2eb3179868d1949d66644488f65aa';

function hasCmd(cmd) {
  return spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0;
}

const HAS_BASH = process.platform !== 'win32' && hasCmd('bash') && hasCmd('jq');
const HAS_PWSH = hasCmd('pwsh');

function makeFixtureRepo(t, { feature = 'demo-core', req, design = '# Design\n', tasks, withBaseline = false, postBaselineReq = null }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-wf-core-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'contracts'), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, 'contracts/workflow-state-registry.schema.json'),
    path.join(root, 'contracts/workflow-state-registry.schema.json'),
  );
  const specDir = path.join(root, 'specs', feature);
  fs.mkdirSync(specDir, { recursive: true });
  fs.writeFileSync(path.join(specDir, 'requirements.md'), req, 'utf8');
  fs.writeFileSync(path.join(specDir, 'design.md'), design, 'utf8');
  fs.writeFileSync(path.join(specDir, 'tasks.md'), tasks, 'utf8');
  const regPath = path.join(root, 'specs/workflow-state-registry.json');
  fs.writeFileSync(
    regPath,
    JSON.stringify(
      {
        schema_version: 1,
        migration_baseline_commit: BASELINE_COMMIT,
        entries: [{ feature, profile: 'core' }],
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  if (withBaseline) {
    const baseline = buildSpecBaseline({ feature, projectRoot: root });
    fs.writeFileSync(path.join(specDir, '.spec-baseline.json'), JSON.stringify(baseline, null, 2) + '\n', 'utf8');
    if (postBaselineReq !== null) {
      fs.writeFileSync(path.join(specDir, 'requirements.md'), postBaselineReq, 'utf8');
    }
  }
  return { root, regPath };
}

function runCheckers({ regPath, feature = null }) {
  const results = [];
  if (HAS_BASH) {
    const args = [CHECK_SH, '--registry', regPath];
    if (feature) args.push('--feature', feature);
    const res = spawnSync('bash', args, { encoding: 'utf8' });
    results.push({ runtime: 'bash', status: res.status, out: `${res.stdout}\n${res.stderr}` });
  }
  if (HAS_PWSH) {
    const args = ['-NoProfile', '-File', CHECK_PS1, '--registry', regPath];
    if (feature) args.push('--feature', feature);
    const res = spawnSync('pwsh', args, { encoding: 'utf8' });
    results.push({ runtime: 'pwsh', status: res.status, out: `${res.stdout}\n${res.stderr}` });
  }
  assert.ok(results.length > 0, 'expected at least bash+jq or pwsh to be available');
  return results;
}

describe('Issue #995: workflow-state registry SDD Core ("core") profile', () => {
  const VALID_REQ = '# Requirements\n- **REQ-001**: Sample requirement.\n- **AC-001** (REQ-001): Sample testable criterion.\n';
  const VALID_TASKS =
    '# Tasks\n\n## T-001 Implement sample\nApproval: Approved\nStatus: Implementation Complete\nRisk: standard\n\n## T-002 Planned draft\nApproval: Draft\nStatus: Planned\nRisk: low\n';

  it('accepts a valid SDD Core feature (with and without .spec-baseline.json) on bash and PowerShell', (t) => {
    const { regPath } = makeFixtureRepo(t, { req: VALID_REQ, tasks: VALID_TASKS, withBaseline: true });
    for (const r of runCheckers({ regPath })) {
      assert.equal(r.status, 0, `${r.runtime} failed:\n${r.out}`);
    }
  });

  it('rejects missing AC-* entries in requirements.md with core-requirements', (t) => {
    const { regPath } = makeFixtureRepo(t, { req: '# Requirements\nNo acceptance criteria here.\n', tasks: VALID_TASKS });
    for (const r of runCheckers({ regPath })) {
      assert.notEqual(r.status, 0, `${r.runtime} unexpectedly passed`);
      assert.match(r.out, /core-requirements/);
    }
  });

  it('rejects missing or invalid Risk tier with core-task-risk', (t) => {
    const badTasks = '# Tasks\n\n## T-001 Missing risk\nApproval: Draft\nStatus: Planned\n';
    const { regPath } = makeFixtureRepo(t, { req: VALID_REQ, tasks: badTasks });
    for (const r of runCheckers({ regPath })) {
      assert.notEqual(r.status, 0, `${r.runtime} unexpectedly passed`);
      assert.match(r.out, /core-task-risk/);
    }
  });

  it('rejects Approval: Draft with non-initial Status: Implementation Complete (core-task-lifecycle)', (t) => {
    const badTasks = '# Tasks\n\n## T-001 Unapproved impl\nApproval: Draft\nStatus: Implementation Complete\nRisk: standard\n';
    const { regPath } = makeFixtureRepo(t, { req: VALID_REQ, tasks: badTasks });
    for (const r of runCheckers({ regPath })) {
      assert.notEqual(r.status, 0, `${r.runtime} unexpectedly passed`);
      assert.match(r.out, /core-task-lifecycle/);
    }
  });

  it('rejects UNDECLARED_DRIFT against .spec-baseline.json (core-spec-drift)', (t) => {
    const driftedReq = '# Requirements\n- **REQ-001**: Sample requirement.\n- **AC-001** (REQ-001): Silently moved goalpost!\n';
    const { regPath } = makeFixtureRepo(t, {
      req: VALID_REQ,
      tasks: VALID_TASKS,
      withBaseline: true,
      postBaselineReq: driftedReq,
    });
    for (const r of runCheckers({ regPath })) {
      assert.notEqual(r.status, 0, `${r.runtime} unexpectedly passed`);
      assert.match(r.out, /core-spec-drift/);
    }
  });

  it('validates all live repository core features cleanly', () => {
    const liveReg = path.join(REPO_ROOT, 'specs/workflow-state-registry.json');
    for (const feature of ['v2-lightweight-guardrails', 'ssot-unification-v22', 'node26-ts7-mcpv2-optimization']) {
      for (const r of runCheckers({ regPath: liveReg, feature })) {
        assert.equal(r.status, 0, `${r.runtime} failed for ${feature}:\n${r.out}`);
      }
    }
  });
});
