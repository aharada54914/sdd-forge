import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { acquireLock, getLockStatus, releaseLock } from '../plugins/sdd-quality-loop/scripts/v2/task-lock.mjs';
import { runSddGate } from '../plugins/sdd-quality-loop/scripts/v2/run-sdd-gate.mjs';
import { buildSpecBaseline } from '../plugins/sdd-quality-loop/scripts/v2/record-spec-baseline.mjs';
import {
  buildDecisionViewData,
  renderDecisionViewHtml,
} from '../plugins/sdd-quality-loop/scripts/v2/render-decision-view.mjs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { discoverStateMachines } from '../plugins/sdd-quality-loop/scripts/v2/discover-state-machines.mjs';
import {
  buildCheckerCommand,
  runFormalGate,
  validateNdjsonTrace,
  validateTlaModelStructure,
} from '../plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

// Formal evidence belongs to the project under test, never to this checkout.
const repoEvidence = () => {
  const dir = path.join(REPO_ROOT, 'reports/verification');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.startsWith('formal-')).sort() : [];
};
const evidenceBefore = repoEvidence();
after(() => {
  assert.deepEqual(repoEvidence(), evidenceBefore, 'a test wrote formal evidence into the repository checkout');
});

describe('ADR-0054 T-005 (AC-003..AC-006): State Machine Discovery & Checker-Agnostic Formal Gate', () => {
  it('checks literal TRUE only for invariants selected by the active CFG', (t) => {
    const dir = sandbox(t);
    const tlaPath = path.join(dir, 'Flags.tla');
    const cfgPath = path.join(dir, 'Flags.cfg');
    fs.writeFileSync(tlaPath, [
      '---- MODULE Flags ----', 'VARIABLE flag', 'Enabled == TRUE',
      'TypeOK == TRUE /\\ flag \\in BOOLEAN', 'Ready == TRUE', '    /\\ TypeOK', '====',
    ].join('\n'));
    fs.writeFileSync(cfgPath, 'INVARIANTS\n  TypeOK\n  Ready\n');
    const valid = validateTlaModelStructure({ tlaPath, cfgPath });
    assert.deepEqual(valid.errors, []);
    assert.deepEqual(valid.invariants, ['TypeOK', 'Ready']);
    fs.writeFileSync(cfgPath, String.raw`CONSTANT Note = "INVARIANT Enabled \\* \"CONSTRAINT\""
      (* Reserved words inside (* INVARIANT Enabled *) a comment *)
      INIT Start NEXT Advance INVARIANTS TypeOK Ready ACTION_CONSTRAINT Allowed
      \* INVARIANT Enabled
      CONSTRAINT Reachable`);
    assert.deepEqual(validateTlaModelStructure({ tlaPath, cfgPath }).invariants, ['TypeOK', 'Ready']);
    for (const suffix of ['(* unfinished', '"unterminated', '*)']) {
      fs.writeFileSync(cfgPath, 'INVARIANT TypeOK ' + suffix);
      assert.equal(validateTlaModelStructure({ tlaPath, cfgPath }).ok, false);
    }
    fs.writeFileSync(cfgPath, 'INVARIANT Enabled\n');
    const invalid = validateTlaModelStructure({ tlaPath, cfgPath });
    assert.equal(invalid.ok, false);
    assert.ok(invalid.errors.some((message) => message.includes('Enabled == TRUE')));
  });

  it('keeps scanning outer declarations after a nested module footer', (t) => {
    const dir = sandbox(t);
    const tlaPath = path.join(dir, 'Outer.tla');
    const cfgPath = path.join(dir, 'Outer.cfg');
    fs.writeFileSync(cfgPath, 'INVARIANT Foo\n');
    fs.writeFileSync(tlaPath, [
      '---- MODULE Outer ----', '---- MODULE Nested ----', '====', 'Foo == TRUE', '====', 'Documentation 6" across',
    ].join('\n'));
    const result = validateTlaModelStructure({ tlaPath, cfgPath });
    assert.ok(result.errors.some((error) => error.includes('Foo == TRUE')));
  });

  it('requires an outer footer after a nested module closes', (t) => {
    const dir = sandbox(t);
    const tlaPath = path.join(dir, 'Outer.tla');
    fs.writeFileSync(tlaPath, ['---- MODULE Outer ----', '---- MODULE Nested ----', '===='].join('\n'));
    const result = validateTlaModelStructure({ tlaPath });
    assert.equal(result.moduleName, 'Outer');
    assert.equal(result.ok, false);
    assert.match(result.errors.join(' '), /Missing TLA\+ ==== footer/);
  });

  it('stops a disabled formal gate in CI and honors an explicit checker mode', (t) => {
    const projectRoot = sandbox(t);
    const settings = path.join(projectRoot, 'sdd/guardrails.json');
    fs.mkdirSync(path.dirname(settings));
    const cli = (...flags) => {
      const result = spawnSync(process.execPath, [path.join(scripts, 'run-formal-gate.mjs'),
        '--root', projectRoot, '--tla', reservation, '--jar', path.join(projectRoot, 'missing.jar'), ...flags],
      { env: { ...process.env, CI: 'true' }, encoding: 'utf8' });
      const report = JSON.parse(result.stdout);
      assert.equal(result.status, report.exitCode);
      return [report.mode, report.status, report.exitCode];
    };
    function configure(enabled) {
      fs.writeFileSync(settings, JSON.stringify({ formal_verification: { enabled, mode: 'strict', checker: { adapter: 'tlc' } } }));
    }
    configure(false);
    assert.deepEqual(cli(), ['off', 'SKIPPED', 0]);
    assert.deepEqual(cli('--mode', 'shadow'), ['shadow', 'TOOL_UNAVAILABLE', 1]);
    configure(true);
    assert.deepEqual(cli(), ['strict', 'TOOL_UNAVAILABLE', 1]);
    assert.deepEqual(cli('--mode', 'off'), ['off', 'SKIPPED', 0]);
  });

  it('respects disabled formal configuration in the integrated gate', (t) => {
    const projectRoot = sandbox(t);
    const spec = path.join(projectRoot, 'specs/demo');
    fs.mkdirSync(spec, { recursive: true });
    fs.writeFileSync(path.join(spec, 'tasks.md'), '## T-001 Formal rollback\nApproval: Approved\nStatus: Implementation Complete\nRisk: low\n');
    fs.mkdirSync(path.join(projectRoot, 'sdd'));
    fs.writeFileSync(path.join(projectRoot, 'sdd/guardrails.json'), JSON.stringify({
      formal_verification: { enabled: false, mode: 'strict', checker: { adapter: 'tlc' } },
    }));
    const { result } = runSddGate({ projectRoot, feature: 'demo', taskId: 'T-001',
      formalTla: 'unused.tla', changedFiles: [], commands: [], skipDrift: true, skipSensors: true });
    const formalGate = result.checks.formalGate;
    assert.deepEqual([formalGate.status, formalGate.skipped, formalGate.passed], ['SKIPPED', true, true]);
  });

  it('AC-003: discovers formal verification triggers from Risk: high and state-machine signals', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-discover-sm-'));
    fs.mkdirSync(path.join(dir, 'specs', 'payments'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'specs', 'payments', 'design.md'),
      '# Design\n\n```mermaid\nstateDiagram-v2\n  Pending --> Captured\n```\n\n排他制御と冪等性を保証する。\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(dir, 'specs', 'payments', 'tasks.md'),
      '# Tasks\n\n## T-001 Capture payment\nApproval: Approved\nStatus: Planned\nRisk: high\n',
      'utf8',
    );

    const report = discoverStateMachines({ feature: 'payments', projectRoot: dir });
    assert.equal(report.formalRequired, true);
    assert.equal(report.triggeredTasks.length, 1);
    assert.equal(report.triggeredTasks[0].id, 'T-001');
    assert.ok(report.signals.some((s) => s.signal === 'state_diagram'));
    assert.ok(report.signals.some((s) => s.signal === 'concurrency_lock'));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('AC-004/AC-005: builds Windows-safe direct java commands (shell: false, no .cmd/.bat) for tlc & apalache and reserves lean4', () => {
    const tlcCmd = buildCheckerCommand({
      adapter: 'tlc',
      tlaFile: 'Reservation.tla',
      cfgFile: 'Reservation.cfg',
      adapterOptions: { workers: 2 },
      jarPath: '/opt/tla2tools.jar',
    });
    assert.equal(tlcCmd.bin, 'java');
    assert.equal(tlcCmd.options.shell, false);
    assert.ok(tlcCmd.args.includes('tlc2.TLC'));
    assert.ok(!tlcCmd.bin.endsWith('.cmd') && !tlcCmd.bin.endsWith('.bat'));

    const apalacheCmd = buildCheckerCommand({
      adapter: 'apalache',
      tlaFile: 'Reservation.tla',
      adapterOptions: { length: 12 },
      jarPath: '/opt/apalache.jar',
    });
    assert.equal(apalacheCmd.bin, 'java');
    assert.equal(apalacheCmd.options.shell, false);
    assert.ok(apalacheCmd.args.includes('--length=12'));

    const leanRes = runFormalGate({
      projectRoot: REPO_ROOT,
      tlaPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.tla',
      cfgPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.cfg',
      adapter: 'lean4',
      mode: 'shadow',
    });
    assert.equal(leanRes.status, 'NOT_IMPLEMENTED');
    assert.equal(leanRes.exitCode, 0);
  });

  it('AC-004/AC-006: validates canonical Reservation.tla baseline + negative (OneAccepted) + NDJSON trace', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-formal-res-'));
    const negCfg = path.join(dir, 'Reservation.negative.cfg');
    fs.writeFileSync(negCfg, 'SPECIFICATION Spec\nCONSTANT UseLock = FALSE\nINVARIANT OneAccepted\n', 'utf8');

    const validTrace = path.join(dir, 'valid.ndjson');
    fs.writeFileSync(
      validTrace,
      [
        JSON.stringify({ step: 0, action: 'Init', state: { accepted: [] } }),
        JSON.stringify({ step: 1, action: 'Acquire', actor: 1, state: { accepted: [] } }),
        JSON.stringify({ step: 2, action: 'Check', actor: 1, state: { accepted: [] } }),
        JSON.stringify({ step: 3, action: 'Publish', actor: 1, state: { accepted: [1] } }),
        JSON.stringify({ step: 4, action: 'Release', actor: 1, state: { accepted: [1] } }),
      ].join('\n'),
      'utf8',
    );

    const calls = [];
    const mockRunner = (cmd) => {
      calls.push(cmd);
      if (cmd.args.includes('SDDTraceReplay.cfg'))
        return { status: 12, stdout: 'Error: Invariant TraceIncomplete is violated.' };
      const isNeg = cmd.args.some((a) => String(a).includes('negative.cfg'));
      if (isNeg) {
        return { status: 12, stdout: 'Error: Invariant OneAccepted is violated.', stderr: '' };
      }
      return { status: 0, stdout: 'Model checking completed. No error has been found.', stderr: '' };
    };

    const res = runFormalGate({
      projectRoot: REPO_ROOT,
      tlaPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.tla',
      cfgPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.cfg',
      negativeCfgPath: negCfg,
      expectedViolatedInvariant: 'OneAccepted',
      mappingPath: 'tests/fixtures/project-skills/formal-review-reservation/mapping.json',
      tracePath: validTrace,
      adapter: 'tlc',
      mode: 'strict',
      execRunner: mockRunner,
    });
    assert.equal(res.status, 'PASS');
    assert.equal(res.exitCode, 0);
    assert.equal(res.checker.baseline.ok, true);
    assert.equal(res.checker.negative.ok, true);
    assert.equal(res.trace.ok, true);
    assert.equal(calls.length, 3);
    assert.ok(calls.every((c) => c.bin === 'java' && c.options.shell === false));

    // Violating trace (two accepted contenders) must fail strict mode
    const badTrace = path.join(dir, 'bad.ndjson');
    fs.writeFileSync(
      badTrace,
      [
        JSON.stringify({ step: 0, action: 'Init', state: { accepted: [] } }),
        JSON.stringify({ step: 1, action: 'Publish', actor: 1, state: { accepted: [1, 2] } }),
      ].join('\n'),
      'utf8',
    );
    // A failing trace saves evidence under the project root, so run it in a copy.
    const project = path.join(dir, 'project');
    const fixture = 'tests/fixtures/project-skills/formal-review-reservation';
    fs.cpSync(path.join(REPO_ROOT, fixture), path.join(project, fixture), { recursive: true });
    const badRes = runFormalGate({
      projectRoot: project,
      tlaPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.tla',
      cfgPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.cfg',
      mappingPath: 'tests/fixtures/project-skills/formal-review-reservation/mapping.json',
      tracePath: badTrace,
      adapter: 'none',
      mode: 'strict',
    });
    assert.equal(badRes.status, 'FAIL');
    assert.equal(badRes.exitCode, 1);
    assert.ok(badRes.trace.violations.some((v) => /OneAccepted/.test(v)));
    assert.ok(fs.existsSync(path.join(project, badRes.evidence, 'trace.log')), badRes.evidence);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('ADR-0054 T-006 (SELF-AC-001 / SELF-AC-002): sdd-forge Self-Verification Models (TaskLock & GateLifecycle)', () => {
  it('validates TaskLock.tla and GateLifecycle.tla structure, invariants, and NDJSON traces', () => {
    const taskLock = validateTlaModelStructure({
      tlaPath: path.join(REPO_ROOT, 'specs/self-verification/formal/TaskLock.tla'),
      cfgPath: path.join(REPO_ROOT, 'specs/self-verification/formal/TaskLock.cfg'),
      mappingPath: path.join(REPO_ROOT, 'specs/self-verification/formal/mapping.json'),
    });
    assert.equal(taskLock.ok, true, JSON.stringify(taskLock.errors));
    assert.equal(taskLock.moduleName, 'TaskLock');
    assert.deepEqual(taskLock.invariants, ['SingleOwner']);

    const gateLifecycle = validateTlaModelStructure({
      tlaPath: path.join(REPO_ROOT, 'specs/self-verification/formal/GateLifecycle.tla'),
      cfgPath: path.join(REPO_ROOT, 'specs/self-verification/formal/GateLifecycle.cfg'),
      mappingPath: path.join(REPO_ROOT, 'specs/self-verification/formal/mapping.json'),
    });
    assert.equal(gateLifecycle.ok, true, JSON.stringify(gateLifecycle.errors));
    assert.equal(gateLifecycle.moduleName, 'GateLifecycle');
    assert.deepEqual(gateLifecycle.invariants, gateLifecycle.mapping.models.GateLifecycle.invariants);

    const mapping = gateLifecycle.mapping;
    const sources = [...new Set(Object.values(mapping.models).flatMap((model) => model.sources))].sort();
    assert.deepEqual(Object.keys(mapping.source_sha256).sort(), sources);
    for (const source of sources) {
      const digest = createHash('sha256')
        .update(fs.readFileSync(path.join(REPO_ROOT, source)))
        .digest('hex');
      assert.equal(mapping.source_sha256[source], digest, 'Recheck model correspondence after editing ' + source);
    }

    // Verify NDJSON trace validation catches both SingleOwner and DoneRequiresGatePass violations
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-self-trace-'));
    const badLockTrace = path.join(dir, 'bad-lock.ndjson');
    fs.writeFileSync(
      badLockTrace,
      [
        JSON.stringify({ step: 0, action: 'Init', state: { holders: [] } }),
        JSON.stringify({ step: 1, action: 'Acquire', state: { holders: ['w1', 'w2'] } }),
      ].join('\n'),
      'utf8',
    );
    const lockTraceRes = validateNdjsonTrace({
      tracePath: badLockTrace,
      allowedActions: Object.keys(taskLock.mapping.mapping),
      modelName: 'TaskLock',
    });
    assert.equal(lockTraceRes.ok, false);
    assert.ok(lockTraceRes.violations.some((v) => /SingleOwner/.test(v)));

    const badGateTrace = path.join(dir, 'bad-gate.ndjson');
    fs.writeFileSync(
      badGateTrace,
      [
        JSON.stringify({ step: 0, action: 'Init', state: { status: 'Planned', gateVerdict: 'NONE' } }),
        JSON.stringify({ step: 1, action: 'MarkDone', state: { status: 'Done', gateVerdict: 'FAIL' } }),
      ].join('\n'),
      'utf8',
    );
    const gateTraceRes = validateNdjsonTrace({
      tracePath: badGateTrace,
      allowedActions: Object.keys(gateLifecycle.mapping.mapping),
      modelName: 'GateLifecycle',
    });
    assert.equal(gateTraceRes.ok, false);
    assert.ok(gateTraceRes.violations.some((v) => /DoneRequiresGatePass/.test(v)));

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('checker verdicts match the observed failure', () => {
  const input = {
    projectRoot: REPO_ROOT,
    tlaPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.tla',
    cfgPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.cfg',
    adapter: 'tlc',
    mode: 'strict',
  };
  it('does not accept a tool error mentioning the invariant as a negative control', () => {
    const result = runFormalGate({
      ...input,
      expectedViolatedInvariant: 'OneAccepted',
      execRunner: (cmd) =>
        cmd.args.includes('Reservation.negative.cfg')
          ? { status: 2, stdout: 'Parse error: OneAccepted' }
          : { status: 0, stdout: 'Model checking completed. No error has been found.' },
    });
    assert.equal(result.status, 'FAIL');
    assert.equal(result.checker.negative.ok, false);
  });
  it('defers a missing tool locally and fails CI', () => {
    for (const [ci, code] of [
      [false, 10],
      [true, 1],
    ]) {
      const result = runFormalGate({ ...input, ci, execRunner: () => ({ status: 127, unavailable: true }) });
      assert.equal(result.exitCode, code);
    }
  });
  it('rejects a gate pass with undeclared drift and an unapproved completion', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-model-mismatch-'));
    try {
      const tracePath = path.join(dir, 'trace.ndjson');
      fs.writeFileSync(
        tracePath,
        [
          { step: 0, action: 'Init', state: { status: 'Planned', gateVerdict: 'NONE', approved: false } },
          {
            step: 1,
            action: 'MarkDone',
            state: { status: 'Done', gateVerdict: 'PASS', approved: false, drift: 'UNDECLARED_DRIFT' },
          },
        ]
          .map((x) => JSON.stringify(x))
          .join('\n'),
      );
      const result = validateNdjsonTrace({ tracePath, modelName: 'GateLifecycle', allowedActions: ['MarkDone'] });
      assert.equal(result.ok, false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

const scripts = path.join(REPO_ROOT, 'plugins/sdd-quality-loop/scripts/v2');
const reservation = path.join(REPO_ROOT, 'tests/fixtures/project-skills/formal-review-reservation/Reservation.tla');
const formal = path.join(REPO_ROOT, 'specs/self-verification/formal');
function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-formal-integration-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

it('TaskLock Release preserves an unreadable owner and its lease until explicitly forced', (t) => {
  const projectRoot = sandbox(t);
  const args = { feature: 'demo', projectRoot };
  const cli = (...options) => spawnSync(process.execPath, [
    path.join(scripts, 'task-lock.mjs'), 'release', '--feature', args.feature, '--root', projectRoot, ...options,
  ], { encoding: 'utf8' });
  for (const bytes of ['{', '{}', '{"owner":null}', '{"owner":""}', '{"owner":7}']) {
    const { lockPath } = acquireLock({ ...args, owner: 'w1' });
    fs.writeFileSync(lockPath, bytes);
    const leasePath = lockPath + '.lease';
    fs.writeFileSync(leasePath, 'retained lease');
    for (const options of [[], ['--owner', 'w1']]) {
      const attempt = cli(...options);
      assert.equal(attempt.status, 1, bytes + ' ' + attempt.stdout);
      const result = JSON.parse(attempt.stdout);
      assert.equal(result.released, false);
      assert.match(result.message, /--force/);
    }
    assert.equal(releaseLock({ ...args, owner: 7 }).released, false);
    assert.equal(releaseLock({ ...args, force: 'false' }).released, false);
    assert.equal(fs.readFileSync(lockPath, 'utf8'), bytes);
    assert.equal(fs.readFileSync(leasePath, 'utf8'), 'retained lease');
    assert.equal(cli('--force').status, 0);
    assert.equal(fs.existsSync(lockPath), false);
    assert.equal(fs.existsSync(leasePath), false);
  }
});

it('scan finds related compound branches and graph validation fails on unreachable states', (t) => {
  const root = sandbox(t);
  fs.writeFileSync(
    path.join(root, 'example.js'),
    'function run(a,b,c){ if(a && b) return 1; if(!a && b) return 2; if(c) return 3; }',
  );
  fs.writeFileSync(
    path.join(root, 'graph.json'),
    JSON.stringify({ initial: 'New', states: ['New', 'Active', 'Lost'], transitions: [{ from: 'New', to: 'Active' }] }),
  );
  function discover(...args) {
    const p = spawnSync(
      process.execPath,
      [path.join(scripts, 'discover-state-machines.mjs'), '--root', root, ...args],
      { encoding: 'utf8' },
    );
    return [p.status, JSON.parse(p.stdout || JSON.stringify(p.stderr))];
  }
  const [code, scan] = discover('--scan', 'example.js');
  assert.equal(code, 0, JSON.stringify(scan));
  assert.equal(scan.signals.length, 2);
  const [status, graph] = discover('--validate', 'graph.json');
  assert.equal(status, 1);
  assert.deepEqual(graph.unreachable, ['Lost']);
});

it('skips an unchanged model and mapped sources only; fails timed-out checks and persists an OQ in the decision view', (t) => {
  const root = sandbox(t);
  const feature = 'demo';
  const spec = path.join(root, 'specs', feature);
  fs.mkdirSync(spec, { recursive: true });
  fs.cpSync(path.dirname(reservation), path.join(spec, 'formal'), { recursive: true });
  fs.writeFileSync(path.join(spec, 'requirements.md'), '# Requirements\n');
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'model');
  const opts = {
    projectRoot: root,
    tlaPath: 'specs/demo/formal/Reservation.tla',
    mode: 'strict',
    feature,
    round: 99,
    runId: 'retry',
    baseRef: 'HEAD',
  };
  const unavailable = () => {
    throw new Error('unchanged inputs must short circuit');
  };
  assert.equal(runFormalGate({ ...opts, execRunner: unavailable }).status, 'SKIPPED');
  fs.appendFileSync(path.join(spec, 'formal', 'Reservation.tla'), '\n');
  const failed = runFormalGate({ ...opts, execRunner: () => ({ status: 1, timedOut: true, stderr: 'deadline' }) });
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.checker.baseline.timedOut, true);
  const saved = JSON.parse(fs.readFileSync(path.join(root, failed.openQuestion.path)));
  assert.equal(saved.status, 'Provisional');
  assert.match(
    renderDecisionViewHtml(buildDecisionViewData({ feature, projectRoot: root })),
    /Reservation \(baseline\): timeout/,
  );
  assert.equal(fs.readFileSync(path.join(root, failed.evidence, 'baseline.log'), 'utf8'), 'deadline');
  const tracePath = path.join(root, 'malformed.ndjson');
  fs.writeFileSync(tracePath, '{}\n');
  const malformed = runFormalGate({ ...opts, tracePath, execRunner: unavailable });
  assert.equal(malformed.status, 'FAIL');
  assert.ok(fs.existsSync(path.join(root, malformed.openQuestion.path)));
  assert.equal(fs.readFileSync(path.join(root, malformed.evidence, 'observed.ndjson'), 'utf8'), '{}\n');
  assert.equal(runFormalGate({ ...opts, risk: 'high', execRunner: unavailable }).exitCode, 1);
});

it('explains the failed checker phase in the decision view and trace result',
  { skip: process.env.TLA2TOOLS_JAR ? false : 'requires pinned TLA2TOOLS_JAR' }, (t) => {
    const projectRoot = sandbox(t);
    const feature = 'diagnostics';
    fs.mkdirSync(path.join(projectRoot, 'specs', feature), { recursive: true });
    const original = path.join(REPO_ROOT, 'tests/fixtures/project-skills/formal-review-reservation/reservation-observed.ndjson');
    const options = { projectRoot, feature, round: 99, mode: 'strict', tlaPath: reservation, runId: 'checker-diagnostics' };
    const good = runFormalGate({ ...options, tracePath: original });
    assert.equal(good.status, 'PASS');
    assert.equal(good.openQuestion, undefined);
    assert.deepEqual(good.trace.violations, []);
    function checkQuestion(result, phase, expected) {
      assert.equal(result.status, 'FAIL');
      const question = JSON.parse(fs.readFileSync(path.join(projectRoot, result.openQuestion.path)));
      assert.match(question.fact, expected);
      assert.equal(question.evidence, result.evidence);
      assert.ok(renderDecisionViewHtml(buildDecisionViewData({ projectRoot, feature })).includes(question.fact));
      assert.deepEqual(result.errors, [result.checker[phase].reason]);
      assert.ok(question.fact.endsWith(result.errors[0]));
      t.diagnostic(question.fact);
    }

    const observations = fs.readFileSync(original, 'utf8').trim().split('\n').map(JSON.parse);
    [observations[1].action, observations[2].action] = [observations[2].action, observations[1].action];
    const reordered = path.join(projectRoot, 'reordered.ndjson');
    fs.writeFileSync(reordered, observations.map((event) => JSON.stringify(event)).join('\n'));
    const mismatch = runFormalGate({ ...options, tracePath: reordered });
    assert.equal(mismatch.checker.replay.status, 0);
    checkQuestion(mismatch, 'replay', /replay.*could not reproduce the observed trace.*step 1 \(Check\)/i);
    assert.deepEqual(mismatch.trace.violations, mismatch.errors);

    const initial = fs.readFileSync(original, 'utf8').trim().split('\n').map(JSON.parse);
    initial[0].state.accepted = [1];
    const invalidInit = path.join(projectRoot, 'invalid-init.ndjson');
    fs.writeFileSync(invalidInit, initial.map((event) => JSON.stringify(event)).join('\n'));
    const incompatible = runFormalGate({ ...options, tracePath: invalidInit });
    checkQuestion(incompatible, 'replay', /step 0 \(Init\) was unreachable$/);
    assert.equal(incompatible.checker.replay.status, 0);
    assert.equal(incompatible.checker.replay.distinctStates, 0);
    assert.deepEqual(incompatible.trace.violations, incompatible.errors);

    const baseline = runFormalGate({ ...options, cfgPath: reservation.replace('.tla', '.negative.cfg') });
    checkQuestion(baseline, 'baseline', /baseline.*invariant OneAccepted was violated/i);
    const parseFailure = runFormalGate({ ...options, execRunner: () =>
      ({ status: 150, stdout: 'Error: Parsing or semantic analysis failed.' }) });
    checkQuestion(parseFailure, 'baseline', /baseline.*could not parse or resolve the model/i);
    const surviving = runFormalGate({ ...options, negativeCfgPath: reservation.replace('.tla', '.cfg') });
    checkQuestion(surviving, 'negative', /negative.*did not violate.*OneAccepted/i);

    let calls = 0;
    const interrupted = runFormalGate({ ...options, tracePath: original, execRunner() {
      return [
        { status: 0, stdout: 'Model checking completed. No error has been found.' },
        { status: 12, stdout: 'Error: Invariant OneAccepted is violated.' },
        { status: 1, timedOut: true, stderr: 'deadline' },
      ][calls++];
    } });
    checkQuestion(interrupted, 'replay', /replay.*timeout/i);
    assert.deepEqual(interrupted.trace.violations, interrupted.errors);
  });

it('retains a between-phase budget timeout and raises the repair-limit OQ in the decision view', (t) => {
  const projectRoot = sandbox(t);
  fs.mkdirSync(path.join(projectRoot, 'specs', 'budget'), { recursive: true });
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  let calls = 0;
  const result = runFormalGate({
    projectRoot,
    tlaPath: reservation,
    mode: 'strict',
    feature: 'budget',
    round: 99,
    runId: 'between-phases',
    execRunner() {
      calls++;
      clock += 24 * 3600 * 1000;
      return { status: 0, stdout: 'Model checking completed. No error has been found.' };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.exitCode, 1);
  assert.equal(result.checker.baseline.ok, true);
  assert.equal(result.checker.negative?.timedOut, true);
  assert.equal(result.checker.negative.command, null);
  assert.match(fs.readFileSync(path.join(projectRoot, result.evidence, 'negative.log'), 'utf8'), /total time budget/);
  const question = JSON.parse(fs.readFileSync(path.join(projectRoot, result.openQuestion.path)));
  assert.equal(question.status, 'Provisional');
  assert.equal(question.evidence, result.evidence);
  assert.match(
    renderDecisionViewHtml(buildDecisionViewData({ feature: 'budget', projectRoot })),
    /Reservation \(negative\).*total time budget/,
  );
});

it(
  'TLC replay recognizes the selected specification outside comments and strings',
  { skip: process.env.TLA2TOOLS_JAR ? false : 'requires pinned TLA2TOOLS_JAR' },
  (t) => {
    const projectRoot = sandbox(t);
    fs.cpSync(path.dirname(reservation), projectRoot, { recursive: true });
    const model = path.join(projectRoot, 'Reservation.tla');
    const original = fs.readFileSync(model, 'utf8');
    const tracePath = path.join(REPO_ROOT, 'tests/fixtures/project-skills/formal-review-reservation/reservation-observed.ndjson');
    const run = (source) => {
      fs.writeFileSync(model, source);
      return runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath });
    };
    const nested = [
      '(* block containing a nested (* comment *)',
      '---- MODULE Pretend ----',
      'OneAccepted == TRUE',
      'Spec == WrongInit /\\ [][WrongNext]_vars',
      '*)',
      '\\* unmatched (* and quoted " in a line comment',
    ].join('\n');
    const real = 'Spec == Init /\\ [][Next]_vars';
    const commented = original.replace('EXTENDS', nested + '\nEXTENDS');
    const variants = [
      ['original', original],
      ['quoted preamble', 'The screen measures 6" across.\n====\n' + original],
      ['comment-like preamble', '(* unmatched in free text\nOneAccepted == TRUE\n' + original],
      ['ordinary', original.replace('EXTENDS', '(* ordinary note *)\nEXTENDS')],
      ['post-module documentation', original.replace('EXTENDS', '(*\n====\n*)\nEXTENDS') +
        'Documentation: the display measures 6" across.\n(* more prose; Spec == FALSE'],
      ['nested', commented],
      ['strings and inline comments', original.replace(real, [
        'Label == "escaped \\" ---- MODULE Fake ---- (* \\\\* *)"',
        '(* prefix *) Spec (* a multi-line',
        '   definition comment *) == Init /\\ \\* Next == Wrong',
        '  [][(* transition *) Next ]_vars',
      ].join('\n'))],
    ];
    let expected;
    for (const [label, source] of variants) {
      const result = run(source);
      assert.equal(result.status, 'PASS', label + ': ' + JSON.stringify(result.errors || result.structure.errors));
      const phases = ['baseline', 'negative', 'replay'].map((phase) => {
        const { status, violatedInvariant, distinctStates, depth } = result.checker[phase];
        return [status, violatedInvariant, distinctStates, depth];
      });
      if (!expected) expected = phases;
      assert.deepEqual(phases, expected, label);
      assert.equal(result.checker.replay.violatedInvariant, 'TraceIncomplete');
      t.diagnostic(label + ' ' + JSON.stringify(phases));
    }
    const actualNested = original.replace('CONSTANT UseLock', '----MODULENested----\n====\nCONSTANT UseLock');
    fs.writeFileSync(model, actualNested);
    const native = spawnSync('java', ['-cp', process.env.TLA2TOOLS_JAR, 'tla2sany.SANY', 'Reservation.tla'],
      { cwd: projectRoot, encoding: 'utf8' });
    assert.equal(native.status, 0, native.stdout);
    assert.match(native.stdout, /Semantic processing of module Reservation/);
    const nestedResult = run(actualNested);
    assert.equal(nestedResult.structure.ok, true);
    assert.match(nestedResult.errors.join(' '), /Unsupported baseline SPECIFICATION/);
    const unsupported = commented.replace(real, real + '\n  /\\ WF_vars(Next)');
    const result = run(unsupported.replace('WrongInit /\\ [][WrongNext]_vars', 'Init /\\ [][Next]_vars'));
    assert.equal(result.status, 'FAIL');
    assert.match(result.errors.join(' '), /Unsupported baseline SPECIFICATION/);
    for (const hidden of ['(* ' + real + ' *)', 'LocalFormula == LET\n  ' + real + '\n  IN Spec']) {
      const incomplete = run(original.replace(real, hidden));
      assert.equal(incomplete.status, 'FAIL');
      assert.match(incomplete.errors.join(' '), /Unsupported baseline SPECIFICATION/);
    }
    for (const malformed of ['(* unclosed (* nested *)', '*)', 'Label == "unclosed']) {
      const invalid = run(original.replace('EXTENDS', '(* false end\n====\n*)\n' + malformed + '\nEXTENDS'));
      assert.equal(invalid.status, 'FAIL');
      assert.match(invalid.structure.errors.join(' '), /TLA\+ (?:comment|string)/);
    }
  },
);

it(
  'SANY and the formal gate select the same outer module in free-form text',
  { skip: process.env.TLA2TOOLS_JAR ? false : 'requires pinned TLA2TOOLS_JAR' },
  (t) => {
    const projectRoot = sandbox(t);
    fs.cpSync(path.dirname(reservation), projectRoot, { recursive: true });
    const model = path.join(projectRoot, 'Reservation.tla');
    const original = fs.readFileSync(model, 'utf8');
    const tracePath = path.join(REPO_ROOT, 'tests/fixtures/project-skills/formal-review-reservation/reservation-observed.ndjson');
    const cases = [
      ...['\n', '\r\n', '\t', '\f', '\u00a0'].map((gap) =>
        ['separator ' + JSON.stringify(gap), '----' + gap + 'MODULE Pretend ----\nUnclosed " in prose\n' + original, true]),
      ['section followed by a MODULE-prefixed name', original.replace('CONSTANT UseLock',
        '---- (* end of declarations *) MODULECount == 1\nCONSTANT UseLock'), true],
      ['adjacent nested block comments', original.replace('CONSTANT UseLock',
        '-----(* nested (* ---- MODULE Hidden ---- *) *) (* more *)MODULECount == 1\nCONSTANT UseLock'), true],
      ['line comment after a separator', original.replace('CONSTANT UseLock',
        '---- \\* ---- MODULE Hidden ----\nMODULECount == 1\nCONSTANT UseLock'), true],
      ['inline separator after selected specification', original.replace('\nOneAccepted ==',
        ' ----(* section *)MODULECount == 1\nOneAccepted =='), true],
      ['inline compact header', original.replace(/^.*\n/, 'Text ends here.----MODULEReservation----\n'), true],
      ['newline before module name', original.replace('MODULE Reservation', 'MODULE\nReservation'), true],
      ['form feed before module name', original.replace('MODULE Reservation', 'MODULE\fReservation'), false],
      ['dotted header before the real module', '---- MODULE. More text.\n' + original, false],
    ];
    for (const [label, source, valid] of cases) {
      fs.writeFileSync(model, source);
      const native = spawnSync('java', ['-cp', process.env.TLA2TOOLS_JAR, 'tla2sany.SANY', 'Reservation.tla'],
        { cwd: projectRoot, encoding: 'utf8' });
      assert.ifError(native.error);
      if (valid) {
        assert.equal(native.status, 0, label);
        assert.match(native.stdout, /Semantic processing of module Reservation/, label);
      } else {
        assert.notEqual(native.status, 0, label);
        assert.match(native.stdout, /Could not parse module Reservation/, label);
      }
      const cli = spawnSync(process.execPath, [path.join(scripts, 'run-formal-gate.mjs'), '--root', projectRoot,
        '--tla', model, '--adapter', 'tlc', '--mode', 'strict', '--trace', tracePath], { encoding: 'utf8' });
      assert.ifError(cli.error);
      const result = JSON.parse(cli.stdout);
      assert.equal(cli.status, valid ? 0 : 1, label + ': ' + JSON.stringify(result));
      assert.equal(result.structure.moduleName, valid ? 'Reservation' : null, label);
      if (valid) {
        assert.equal(result.status, 'PASS', label);
        assert.deepEqual(['baseline', 'negative', 'replay'].map((phase) =>
          [result.checker[phase].distinctStates, result.checker[phase].violatedInvariant]),
        [[15, null], [25, 'OneAccepted'], [5, 'TraceIncomplete']], label);
      } else {
        assert.equal(result.structure.ok, false, label);
        assert.match(result.structure.errors.join(' '), /Missing TLA\+ MODULE header/, label);
      }
      t.diagnostic(label + ': SANY=' + native.status + ', gate=' + cli.status);
    }
  },
);

it(
  'TLC and replay agree on token boundaries in canonical safety specifications',
  { skip: process.env.TLA2TOOLS_JAR ? false : 'requires pinned TLA2TOOLS_JAR' },
  (t) => {
    const projectRoot = sandbox(t);
    fs.cpSync(path.dirname(reservation), projectRoot, { recursive: true });
    const model = path.join(projectRoot, 'Reservation.tla');
    const original = fs.readFileSync(model, 'utf8');
    const real = 'Spec == Init /\\ [][Next]_vars';
    const tracePath = path.join(REPO_ROOT, 'tests/fixtures/project-skills/formal-review-reservation/reservation-observed.ndjson');
    function nativeBaseline() {
      const metadata = fs.mkdtempSync(path.join(projectRoot, 'native-states-'));
      return spawnSync('java', ['-cp', process.env.TLA2TOOLS_JAR, 'tlc2.TLC',
        '-workers', '1', '-metadir', metadata, '-config', 'Reservation.cfg', 'Reservation.tla'],
      { cwd: projectRoot }).status;
    }
    const replay = () => runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath });
    const prefix = ['Spec', '==', 'Init', '/\\', '[]', '[', 'Next', ']_'];
    const tuple = ['<<', 'phase', ',', 'lock', ',', 'ledger', ',', 'accepted', '>>'];
    for (const [label, formula, following = 'OneAccepted =='] of [
      ['original', real],
      ['after subscript', real.replace('_vars', '_(* ordinary note *)vars')],
      ['name, block comments', [...prefix, 'vars'].join('(* note *)')],
      ['tuple, block comments', [...prefix, ...tuple].join('(* note *)')],
      ['name, whitespace', [...prefix, 'vars'].join('\n  ')],
      ['tuple, line comments', [...prefix, ...tuple].join(' \\* note\n  '),
        'OneAccepted (* next operator, with a\n  multi-line comment *) =='],
    ]) {
      fs.writeFileSync(model, original.replace(real, formula).replace('OneAccepted ==', following));
      assert.equal(nativeBaseline(), 0, label + ' native baseline');
      const checked = replay();
      assert.equal(checked.status, 'PASS', label + ': ' + JSON.stringify(checked.errors));
      const phases = ['baseline', 'negative', 'replay'].map((phase) => {
        const { status, violatedInvariant, distinctStates, depth } = checked.checker[phase];
        return [status, violatedInvariant, distinctStates, depth];
      });
      assert.deepEqual(phases, [[0, null, 15, 8], [12, 'OneAccepted', 25, 7], [12, 'TraceIncomplete', 5, 5]]);
      t.diagnostic(label + ': TLC baseline=0; replay phases=' + JSON.stringify(phases));
    }

    // TLC lexes these as single tokens. A comment inside one must not join its fragments.
    const tupleSpec = real.replace('_vars', '_<<phase, lock, ledger, accepted>>');
    for (const [token, split] of [
      ['==', '=(* comment *)='], ['Init', 'In(* comment *)it'], ['/\\', '/(* comment *)\\'],
      ['[]', '[(* comment *)]'], ['Next', 'Ne(* comment *)xt'], [']_', '](* comment *)_'],
      ['<<', '<(* comment *)<'], ['phase', 'ph(* comment *)ase'], ['>>', '>(* comment *)>'],
    ]) {
      fs.writeFileSync(model, original.replace(real, tupleSpec.replace(token, split)));
      assert.equal(nativeBaseline(), 150, token + ' native parse error');
      const rejected = replay();
      assert.equal(rejected.status, 'FAIL', token);
      assert.match(rejected.errors.join(' '), /Unsupported baseline SPECIFICATION/, token);
    }
    const fairness = [...prefix, ...tuple, '/\\', 'WF_vars(Next)'].join('(* note *)');
    fs.writeFileSync(model, original.replace(real, fairness));
    assert.equal(nativeBaseline(), 0, 'TLC accepts the fairness formula');
    const unsupported = replay();
    assert.equal(unsupported.status, 'FAIL');
    assert.match(unsupported.errors.join(' '), /Unsupported baseline SPECIFICATION/);
  },
);

it(
  'TLC replay follows configured INIT/NEXT and SPECIFICATION and rejects unsupported temporal formulas',
  { skip: process.env.TLA2TOOLS_JAR ? false : 'requires pinned TLA2TOOLS_JAR' },
  (t) => {
    const projectRoot = sandbox(t);
    const model = path.join(projectRoot, 'Reservation.tla');
    fs.cpSync(path.dirname(reservation), projectRoot, { recursive: true });
    fs.writeFileSync(
      model,
      fs
        .readFileSync(model, 'utf8')
        .replace(
          'Spec ==',
          [
            'AlternateInit == Init',
            // Block only actor 1's Acquire so the baseline stays non-vacuous
            // (REQ-024 coverage) while the observed Acquire(1) is unreachable.
            'Permitted == Next /\\ ~Acquire(1)',
            'Restricted == AlternateInit /\\ [][Permitted]_vars',
            'Complex == AlternateInit /\\ [][Permitted]_vars',
            '          /\\ WF_vars(Next)',
            'Spec ==',
          ].join('\n'),
        ),
    );
    const tracePath = path.join(projectRoot, 'input.ndjson');
    fs.writeFileSync(
      tracePath,
      [
        { step: 0, action: 'Init', state: { accepted: [] } },
        { step: 1, action: 'Acquire', actor: 1, state: { accepted: [] } },
      ]
        .map((event) => JSON.stringify(event))
        .join('\n'),
    );
    const cfg = path.join(projectRoot, 'Reservation.cfg');
    const template = fs.readFileSync(cfg, 'utf8');
    for (const selector of [
      'INIT AlternateInit\nNEXT Permitted',
      'SPECIFICATION Restricted',
      'SPECIFICATION Complex',
    ]) {
      fs.writeFileSync(cfg, template.replace('SPECIFICATION Spec', selector));
      const result = runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath, runId: 'config' });
      assert.equal(result.status, 'FAIL', selector);
      if (selector.endsWith('Complex')) {
        assert.match(result.errors.join(' '), /SPECIFICATION/);
      } else {
        assert.equal(result.checker.baseline.ok, true, JSON.stringify(result.checker.baseline));
        assert.equal(result.checker.negative.ok, true);
        assert.equal(result.checker.replay?.status, 0, JSON.stringify(result));
        const replayModel = fs.readFileSync(path.join(projectRoot, result.evidence, 'SDDTraceReplay.tla'), 'utf8');
        assert.match(replayModel, /TraceInit == AlternateInit /);
        assert.match(replayModel, /Permitted \/\\ Acquire\(1\)/);
      }
    }
    fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('Spec ==', 'OnlyUnlocked == lock = 0\nSpec =='));
    const constrainedTrace = path.join(projectRoot, 'constrained.ndjson');
    const observations = ['Init', 'Acquire', 'Check', 'Publish', 'Release'].map((action, step) => ({
      step, action, ...(step ? { actor: 1 } : {}), state: { accepted: step >= 3 ? [1] : [] },
    }));
    fs.writeFileSync(constrainedTrace, observations.map((event) => JSON.stringify(event)).join('\n'));
    for (const separator of ['\n', ' ']) {
      fs.writeFileSync(cfg, template.replace('INVARIANT OneAccepted', 'INVARIANT OneAccepted' + separator + 'CONSTRAINT OnlyUnlocked'));
      const result = runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath: constrainedTrace });
      t.diagnostic('Constraint layout ' + JSON.stringify(separator) + ': baseline=' + result.checker?.baseline?.distinctStates +
        ' replay=' + result.checker?.replay?.distinctStates + ' status=' + result.status);
      assert.equal(result.checker?.baseline?.distinctStates, 1);
      assert.equal(result.status, 'FAIL', 'the constrained model cannot replay the observation');
      // v23-audit-remediation REQ-024: a constraint that leaves only Init is now
      // caught as a vacuous baseline before the replay is attempted.
      assert.match(result.errors.join(' '), /Vacuous actions/);
      assert.equal(result.checker.replay, undefined);
    }
    // A supported TLC property is outside the finite-prefix replay contract,
    // even when it shares a line with the preceding invariant.
    fs.writeFileSync(cfg, template.replace('INVARIANT OneAccepted', 'INVARIANT OneAccepted PROPERTY Spec'));
    const unsupported = runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath });
    assert.equal(unsupported.status, 'FAIL');
    assert.match(unsupported.errors.join(' '), /Unsupported baseline CFG directive: PROPERTY/);
    // Compare the same observation against both layouts accepted by TLC.
    fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replaceAll('UseLock', 'LOCK'));
    const negative = path.join(projectRoot, 'Reservation.negative.cfg');
    fs.writeFileSync(negative, fs.readFileSync(negative, 'utf8').replaceAll('UseLock', 'LOCK'));
    const checkLayout = (assignment) => {
      fs.writeFileSync(cfg, template.replace('CONSTANT UseLock = TRUE', assignment));
      const baseline = spawnSync('java', ['-cp', process.env.TLA2TOOLS_JAR, 'tlc2.TLC',
        '-workers', '1', '-config', cfg, model], { cwd: projectRoot, encoding: 'utf8' });
      assert.equal(baseline.status, 0, baseline.stdout + baseline.stderr);
      t.diagnostic('TLC baseline exit=0 ' + JSON.stringify(assignment));
      return runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath });
    };
    const inline = checkLayout('CONSTANT LOCK = TRUE');
    const multiline = checkLayout('CONSTANT\n  LOCK = TRUE');
    for (const result of [inline, multiline]) {
      assert.equal(result.status, 'PASS', result.errors?.join(' '));
      assert.equal(result.checker.replay.violatedInvariant, 'TraceIncomplete');
    }
    for (const [directive, error] of [
      ['PROPERTY Spec', /Unsupported baseline CFG directive/],
      ['UNKNOWN_SECTION Spec', /Invalid baseline CFG CHECK_DEADLOCK/],
    ]) {
      fs.appendFileSync(cfg, directive + '\n');
      const result = runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath });
      assert.equal(result.status, 'FAIL');
      assert.match(result.errors.join(' '), error);
      fs.writeFileSync(cfg, template.replace('UseLock', 'LOCK'));
    }
    const quoted = '"PROPERTY Spec INVARIANT Ghost"';
    fs.writeFileSync(model, fs.readFileSync(model, 'utf8')
      .replace('CONSTANT LOCK', 'CONSTANTS LOCK, Note')
      .replace('Spec ==', 'LabelOK == Note = ' + quoted + "\nAllowedStep == lock' >= 0\nSpec =="));
    fs.appendFileSync(negative, 'CONSTANT Note = ' + quoted + '\n');
    fs.writeFileSync(cfg, [
      'CONSTANTS LOCK = TRUE Note = ' + quoted + ' (* PROPERTY Ghost *) SPECIFICATION Spec',
      'INVARIANT OneAccepted \\* ACTION_CONSTRAINT Ghost',
      'CONSTRAINT LabelOK ACTION_CONSTRAINT AllowedStep CHECK_DEADLOCK FALSE',
    ].join('\n'));
    const preserved = runFormalGate({ projectRoot, tlaPath: model, mode: 'strict', tracePath });
    assert.equal(preserved.status, 'PASS', JSON.stringify(preserved));
    const projected = fs.readFileSync(path.join(projectRoot, preserved.evidence, 'SDDTraceReplay.cfg'), 'utf8');
    for (const clause of ['Note = ' + quoted, 'CONSTRAINT LabelOK', 'ACTION_CONSTRAINT AllowedStep'])
      assert.ok(projected.includes(clause), clause);
  },
);

function captureLock(projectRoot) {
  const arg = { projectRoot, feature: 'demo' };
  const steps = [];
  const observe = (action, actor) => {
    const lock = getLockStatus(arg);
    steps.push({
      step: steps.length,
      action,
      actor,
      state: { holders: lock.locked ? [lock.record.owner] : [], leaseActive: lock.locked && !lock.stale },
    });
  };
  observe('Init');
  assert.equal(acquireLock({ ...arg, owner: 'w1' }).acquired, true);
  observe('Acquire', 'w1');
  assert.equal(acquireLock({ ...arg, owner: 'w2' }).acquired, false);
  assert.equal(acquireLock({ ...arg, owner: 'w1' }).acquired, true);
  observe('Renew', 'w1');
  assert.equal(releaseLock({ ...arg, owner: 'w1' }).released, true);
  observe('Release', 'w1');
  return steps;
}

function captureGate(projectRoot, tamper = false) {
  const feature = 'demo',
    taskId = 'T-001',
    spec = path.join(projectRoot, 'specs', feature);
  fs.mkdirSync(spec, { recursive: true });
  fs.writeFileSync(path.join(spec, 'requirements.md'), '# Requirements\n- REQ-001: Observe gate verdicts.\n');
  fs.writeFileSync(path.join(spec, 'design.md'), '# Design\nUse execution.json.\n');
  const steps = [];
  const observedStatus = { Planned: 'Planned', 'In Progress': 'InProgress', 'Implementation Complete': 'ImplComplete' };
  const args = { projectRoot, feature, taskId, changedFiles: [], commands: [], skipSensors: true };
  function observe(action, approval, status) {
    fs.writeFileSync(
      path.join(spec, 'tasks.md'),
      `## T-001 Exercise gate\nApproval: ${approval}\nStatus: ${status}\nRisk: low\n`,
    );
    const { result } = runSddGate({ ...args, skipDrift: true });
    const pre = result.checks.taskPrecondition;
    steps.push({
      step: steps.length,
      action,
      state: {
        status: observedStatus[pre.status],
        approved: pre.approval === 'Approved',
        rounds: 0,
        gateVerdict: 'NONE',
        tamper: false,
        drift: 'CLEAN',
        oq: false,
      },
    });
  }
  observe('Init', 'Draft', 'Planned');
  observe('Approve', 'Approved', 'Planned');
  observe('StartTask', 'Approved', 'In Progress');
  observe('CompleteImpl', 'Approved', 'Implementation Complete');
  fs.writeFileSync(path.join(spec, '.spec-baseline.json'), JSON.stringify(buildSpecBaseline({ feature, projectRoot })));
  if (tamper) {
    const manifest = path.join(projectRoot, 'sdd', 'approved-test-retirements.json');
    fs.mkdirSync(path.dirname(manifest), { recursive: true });
    fs.writeFileSync(manifest, JSON.stringify({ retirements: [] }));
    const git = (...args) => execFileSync('git', args, { cwd: projectRoot, stdio: 'pipe' });
    git('init', '-q');
    git('add', 'specs', 'sdd');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'approved inputs');
    fs.appendFileSync(manifest, '\n');
    fs.writeFileSync(path.join(spec, 'requirements.md'), '# Requirements\n- REQ-001: Changed without amendment.\n');
  }
  const { outputPath } = runSddGate({ ...args, enableAntiTamper: tamper, baseRef: tamper ? 'HEAD' : null });
  const { verdict, checks } = JSON.parse(fs.readFileSync(outputPath));
  assert.equal(verdict, tamper ? 'FAIL' : 'PASS', JSON.stringify(checks));
  let oq = false;
  if (tamper) {
    assert.equal(checks.antiTamper.status, 'TAMPER_DETECTED');
    assert.equal(checks.specDrift.status, 'UNDECLARED_DRIFT');
    const question = JSON.parse(fs.readFileSync(path.join(projectRoot, checks.antiTamper.openQuestion.path)));
    oq = question.status === 'Provisional';
    assert.equal(oq, true);
  }
  steps.push({
    step: steps.length,
    action: verdict === 'PASS' ? 'RunGatePass' : 'RunGateFail',
    state: {
      ...steps.at(-1).state,
      gateVerdict: verdict,
      drift: checks.specDrift.status,
      tamper: checks.antiTamper.status === 'TAMPER_DETECTED',
      oq,
    },
  });
  return steps;
}

const checkerAvailable = Boolean(process.env.TLA2TOOLS_JAR);
it(
  'TLC checks reservation, lock and gate baselines and named mutants, and replays implementation traces',
  { skip: checkerAvailable ? false : 'requires pinned TLA2TOOLS_JAR' },
  (t) => {
    const projectRoot = sandbox(t);
    function run(model, extra = {}) {
      const report = runFormalGate({
        projectRoot,
        tlaPath: model,
        mode: 'strict',
        adapter: 'tlc',
        runId: 'model-test',
        ...extra,
      });
      for (const phase of ['baseline', 'negative', 'replay']) {
        const result = report.checker?.[phase];
        if (result)
          t.diagnostic(
            [
              report.moduleName,
              phase,
              result.violatedInvariant || 'no violation',
              'exit=' + result.status,
              'states=' + result.distinctStates,
              'depth=' + result.depth,
            ].join(' '),
          );
      }
      return report;
    }
    const cases = [
      // The POSIX reservation pilot captures and replays the real ledger operations.
      [reservation, 'OneAccepted'],
      [path.join(formal, 'TaskLock.tla'), 'SingleOwner', captureLock(projectRoot)],
      [path.join(formal, 'TaskLockMutation.tla'), 'OneWriter'],
      [path.join(formal, 'GateLifecycle.tla'), 'DoneRequiresGatePass', captureGate(projectRoot)],
      [path.join(formal, 'GateLifecycle.tla'), 'DoneRequiresGatePass', captureGate(sandbox(t), true)],
    ];
    for (const [model, invariant, events] of cases) {
      const tracePath = events ? path.join(projectRoot, path.basename(model) + '.ndjson') : null;
      if (events) fs.writeFileSync(tracePath, events.map((ev) => JSON.stringify(ev)).join('\n'));
      const checked = run(model, { tracePath, risk: events ? 'high' : 'standard' });
      const detail = checked.evidence
        ? fs.readFileSync(
            path.join(
              projectRoot,
              checked.evidence,
              checked.checker.replay ? 'replay.log' : checked.checker.negative ? 'negative.log' : 'baseline.log',
            ),
            'utf8',
          )
        : JSON.stringify(checked);
      assert.equal(checked.status, 'PASS', detail);
      assert.equal(checked.checker.negative.violatedInvariant, invariant);
      // REQ-023: counterexamples are dumped as JSON (-dumpTrace json), not as SpecTE modules.
      assert.ok(fs.existsSync(path.join(projectRoot, checked.evidence, 'negative-counterexample-negative.json')));
      if (events) {
        assert.equal(checked.checker.replay.violatedInvariant, 'TraceIncomplete');
        if (invariant === 'SingleOwner' && process.env.APALACHE_JAR) {
          const cross = run(model, { adapter: 'apalache', tracePath, risk: 'high' });
          assert.equal(cross.status, 'PASS', JSON.stringify(cross));
          assert.equal(cross.checker.negative.violatedInvariant, 'SingleOwner');
          assert.equal(cross.checker.replay.violatedInvariant, 'TraceIncomplete');
          assert.ok(fs.existsSync(path.join(projectRoot, cross.evidence, 'negative-violation1.itf.json')));
          t.diagnostic(
            cross.checker.baseline.version +
              ' TaskLock baseline, negative, and projection: length=' +
              cross.checker.baseline.length,
          );
        }
        const invalid = structuredClone(events);
        if (invariant === 'SingleOwner') invalid[1].state.leaseActive = false;
        else invalid[2].state.rounds = 1;
        fs.writeFileSync(tracePath, invalid.map((ev) => JSON.stringify(ev)).join('\n'));
        const mismatch = run(model, { tracePath, risk: 'high' });
        assert.equal(mismatch.status, 'FAIL');
        assert.equal(mismatch.trace.ok, false);
        const step = invariant === 'SingleOwner' ? 1 : 2;
        assert.equal(mismatch.checker.replay?.timedOut, false, JSON.stringify(mismatch.errors));
        assert.equal(mismatch.checker.replay.status, 0);
        assert.deepEqual(mismatch.trace.violations, [
          `The baseline model could not reproduce the observed trace: step ${step} (${events[step].action}) was unreachable`,
        ]);
      }
    }
    for (const [fault, invariant] of [
      ['retry', 'RetryBound'],
      ['oq', 'EscalationRequiresOQ'],
      ['tamper', 'NoTamperRepair'],
      ['drift', 'NoDriftPass'],
    ]) {
      const checked = run(path.join(formal, 'GateLifecycle.tla'), {
        negativeCfgPath: path.join(formal, 'GateLifecycle.' + fault + '.negative.cfg'),
        expectedViolatedInvariant: invariant,
      });
      assert.equal(checked.status, 'PASS', JSON.stringify(checked));
      assert.equal(checked.checker.negative.violatedInvariant, invariant);
    }
  },
);

// ---------------------------------------------------------------------------
// v23-audit-remediation T-006 / T-019 / T-020 (AC-015, AC-031, AC-032)
// ---------------------------------------------------------------------------
import {
  TLC_EXIT_STATUS,
  parseActionCoverage,
  parseTlcToolMessages,
  readMinStatesBound,
  violatedInvariantFrom,
} from '../plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs';
import { planFormalRuns } from '../scripts/run-formal-models.mjs';

const FORMAL = path.join(REPO_ROOT, 'specs/self-verification/formal');
const PINNED_TLC = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'contracts/release-manifest.json'), 'utf8')).tlcVersion;
const toolMsg = (code, body, severity = 0) => `@!@!@STARTMSG ${code}:${severity} @!@!@\n${body}\n@!@!@ENDMSG ${code} @!@!@\n`;
const OK_TOOL = toolMsg(2262, PINNED_TLC) + toolMsg(2772, '<Acquire line 1, col 1 to line 1, col 7 of module Reservation>: 1:3') + toolMsg(2193, 'Model checking completed. No error has been found.');

function reservationGate(t, runner, more = {}) {
  const dir = sandbox(t);
  const negCfg = path.join(dir, 'Reservation.negative.cfg');
  fs.writeFileSync(negCfg, 'SPECIFICATION Spec\nCONSTANT UseLock = FALSE\nINVARIANT OneAccepted\n', 'utf8');
  return runFormalGate({
    projectRoot: REPO_ROOT,
    tlaPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.tla',
    cfgPath: 'tests/fixtures/project-skills/formal-review-reservation/Reservation.cfg',
    negativeCfgPath: negCfg,
    expectedViolatedInvariant: 'OneAccepted',
    mappingPath: 'tests/fixtures/project-skills/formal-review-reservation/mapping.json',
    adapter: 'tlc',
    mode: 'strict',
    execRunner: runner,
    ...more,
  });
}
const isNegative = (cmd) => cmd.args.some((a) => String(a).includes('negative.cfg'));

describe('AC-031 TLC verdicts come from exit codes and -tool messages', () => {
  it('passes -tool, -noGenerateSpecTE and -dumpTrace json, never -generateSpecTE', (t) => {
    const seen = [];
    const res = reservationGate(t, (cmd) => {
      seen.push(cmd.args);
      return isNegative(cmd) ? { status: 12, stdout: toolMsg(2110, 'Invariant OneAccepted is violated.', 1) } : { status: 0, stdout: OK_TOOL };
    });
    assert.equal(res.status, 'PASS', JSON.stringify(res.errors));
    for (const args of seen) {
      assert.ok(args.includes('-tool') && args.includes('-noGenerateSpecTE'), args.join(' '));
      assert.ok(!args.includes('-generateSpecTE'));
      assert.equal(args[args.indexOf('-dumpTrace') + 1], 'json');
    }
    assert.ok(seen[0].includes('-coverage'), 'baseline runs with -coverage');
    assert.ok(!seen[1].includes('-coverage'), 'negative does not need coverage');
  });

  it('judges a reworded violation message by exit 12 and the coded message', (t) => {
    const res = reservationGate(t, (cmd) =>
      isNegative(cmd)
        ? { status: 12, stdout: toolMsg(2110, 'The safety property OneAccepted does not hold in this behavior!', 1) }
        : { status: 0, stdout: OK_TOOL.replace('Model checking completed. No error has been found.', 'Done; all clear.') },
    );
    assert.equal(res.status, 'PASS', JSON.stringify(res.errors));
    assert.equal(res.checker.negative.violatedInvariant, 'OneAccepted');
  });

  it('fails on an exit code outside the EC.java table (e.g. 99)', (t) => {
    assert.equal(TLC_EXIT_STATUS[99], undefined);
    assert.equal(TLC_EXIT_STATUS[75], 'FAILURE_SPEC_EVAL');
    const res = reservationGate(t, () => ({ status: 99, stdout: toolMsg(2110, 'Invariant OneAccepted is violated.', 1) }));
    assert.equal(res.status, 'FAIL');
    assert.match(res.errors[0], /Unknown TLC exit code 99/);
  });

  it('fails a negative control that exits 12 for a different invariant', (t) => {
    const res = reservationGate(t, (cmd) =>
      isNegative(cmd) ? { status: 12, stdout: toolMsg(2110, 'Invariant TypeOK is violated.', 1) } : { status: 0, stdout: OK_TOOL },
    );
    assert.equal(res.status, 'FAIL');
  });

  it('fails a baseline that exits 0 without the coded success message', (t) => {
    const res = reservationGate(t, (cmd) =>
      isNegative(cmd) ? { status: 12, stdout: toolMsg(2110, 'Invariant OneAccepted is violated.', 1) } : { status: 0, stdout: toolMsg(2262, PINNED_TLC) + toolMsg(2772, '<A line 1>: 1:1') },
    );
    assert.equal(res.status, 'FAIL');
  });

  it('fails when the TLC version differs from the pinned one', (t) => {
    const res = reservationGate(
      t,
      (cmd) => (isNegative(cmd) ? { status: 12, stdout: toolMsg(2110, 'Invariant OneAccepted is violated.', 1) } : { status: 0, stdout: OK_TOOL.replace(PINNED_TLC, 'TLC2 Version 2.19 of 08 August 2024') }),
      { expectedTlcVersion: PINNED_TLC },
    );
    assert.equal(res.status, 'FAIL');
    assert.match(res.errors[0], /TLC version mismatch/);
  });

  it('parses coded messages, coverage and the violated invariant by whole word', () => {
    const msgs = parseTlcToolMessages(toolMsg(2110, 'Invariant OneAcceptedX is violated.') + toolMsg(2772, '<Publish line 3, col 1 to line 3, col 7 of module M>: 0:0'));
    assert.equal(violatedInvariantFrom({ log: '', messages: msgs, declared: ['OneAccepted'] }), null);
    assert.deepEqual(parseActionCoverage(msgs), [{ action: 'Publish', distinct: 0, total: 0 }]);
    assert.equal(readMinStatesBound('MinStatesReached == TLCGet("stats").distinct >= 30\n'), 30);
  });
});

describe('AC-032 vacuity: coverage and the state floor', () => {
  it('fails a baseline whose action is never enabled (coverage total 0)', (t) => {
    const res = reservationGate(t, (cmd) =>
      isNegative(cmd)
        ? { status: 12, stdout: toolMsg(2110, 'Invariant OneAccepted is violated.', 1) }
        : { status: 0, stdout: OK_TOOL + toolMsg(2772, '<Publish line 3, col 1 to line 3, col 7 of module Reservation>: 0:0') },
    );
    assert.equal(res.status, 'FAIL');
    assert.match(res.errors[0], /Vacuous actions .*Publish/);
  });

  it('fails a baseline with -tool output but no coverage at all', (t) => {
    const res = reservationGate(t, (cmd) =>
      isNegative(cmd) ? { status: 12, stdout: toolMsg(2110, 'Invariant OneAccepted is violated.', 1) } : { status: 0, stdout: toolMsg(2193, 'ok') },
    );
    assert.equal(res.status, 'FAIL');
  });

  it('every shipped model declares MinStatesReached equal to mapping min_distinct_states', () => {
    const mapping = JSON.parse(fs.readFileSync(path.join(FORMAL, 'mapping.json'), 'utf8'));
    for (const [model, contract] of Object.entries(mapping.models)) {
      const bound = readMinStatesBound(fs.readFileSync(path.join(FORMAL, model + '.tla'), 'utf8'));
      assert.equal(bound, contract.min_distinct_states, model);
      assert.ok(bound >= 1, model);
    }
  });

  it('rejects a mapping floor that disagrees with the model (TOOL_ERROR)', (t) => {
    const root = sandbox(t);
    const dir = path.join(root, 'formal');
    fs.cpSync(FORMAL, dir, { recursive: true });
    const mapping = JSON.parse(fs.readFileSync(path.join(dir, 'mapping.json'), 'utf8'));
    mapping.models.TaskLock.min_distinct_states += 1;
    fs.writeFileSync(path.join(dir, 'mapping.json'), JSON.stringify(mapping));
    const res = runFormalGate({ projectRoot: root, tlaPath: 'formal/TaskLock.tla', adapter: 'tlc', mode: 'strict', execRunner: () => ({ status: 0, stdout: OK_TOOL }) });
    assert.equal(res.status, 'TOOL_ERROR');
    assert.match(res.errors[0], /min_distinct_states/);
  });
});

describe('AC-015 formal-models plan covers every CFG', () => {
  it('references all CFGs, each negative names an invariant its CFG declares', () => {
    const { runs, configCount } = planFormalRuns(REPO_ROOT);
    assert.equal(configCount, fs.readdirSync(FORMAL).filter((f) => f.endsWith('.cfg') && !f.endsWith('.scale.cfg')).length);
    const models = Object.keys(JSON.parse(fs.readFileSync(path.join(FORMAL, 'mapping.json'), 'utf8')).models);
    assert.equal(runs.length, configCount - models.length);
    assert.ok(models.includes('GuardMediation'), 'REQ-016 model is registered');
    for (const run of runs) {
      const text = fs.readFileSync(path.join(REPO_ROOT, run.negativeCfg), 'utf8');
      assert.match(text, new RegExp('^(INVARIANT|PROPERTY)\\s+' + run.expected + '\\s*$', 'm'), run.negativeCfg);
    }
  });

  it('fails on a CFG that mapping.json does not reference', (t) => {
    const root = sandbox(t);
    fs.cpSync(FORMAL, path.join(root, 'specs/self-verification/formal'), { recursive: true });
    fs.writeFileSync(path.join(root, 'specs/self-verification/formal/TaskLock.extra.negative.cfg'), 'SPECIFICATION Spec\n');
    assert.throws(() => planFormalRuns(root), /not referenced by mapping\.json/);
  });

  it('test.yml formal-models job is required, pins TLC by SHA-256, and never passes --base-ref', () => {
    const wf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/test.yml'), 'utf8');
    const start = wf.indexOf('\n  formal-models:');
    assert.ok(start > 0, 'formal-models job exists');
    const rest = wf.slice(start + 1);
    const next = rest.search(/\n  [a-z0-9-]+:\n/);
    const job = next > 0 ? rest.slice(0, next) : rest;
    assert.match(job, /sha256sum -c/);
    assert.match(job, /run-formal-models\.mjs/);
    assert.match(job, /SDD_REQUIRE_TLC: "1"/);
    assert.doesNotMatch(job, /--base-ref/);
    const required = wf.slice(wf.indexOf('\n  required-checks:'));
    assert.match(required, /needs:[\s\S]*formal-models/);
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'contracts/release-manifest.json'), 'utf8'));
    assert.match(manifest.tlcSha256, /^[0-9a-f]{64}$/);
    assert.ok(wf.includes(manifest.tlcSha256), 'test.yml carries the manifest tlcSha256 (sync-ssot)');
  });
});

// Real TLC runs: the formal-models CI job sets TLA2TOOLS_JAR and SDD_REQUIRE_TLC=1,
// so a missing jar there is a failure, not a skip.
const TLC_JAR = process.env.TLA2TOOLS_JAR && fs.existsSync(process.env.TLA2TOOLS_JAR) ? path.resolve(process.env.TLA2TOOLS_JAR) : null;
if (process.env.SDD_REQUIRE_TLC === '1' && !TLC_JAR) throw new Error('SDD_REQUIRE_TLC=1 but TLA2TOOLS_JAR is not a file');
describe('AC-031/AC-032 with the pinned TLC', { skip: TLC_JAR ? false : 'TLA2TOOLS_JAR not set (formal-models CI job runs these)' }, () => {
  function realGate(t, mutate, model = 'GateLifecycle', negative = 'GateLifecycle.drift.negative.cfg', expected = 'NoDriftPass') {
    const root = sandbox(t);
    const dir = path.join(root, 'formal');
    fs.cpSync(FORMAL, dir, { recursive: true });
    mutate?.(dir);
    const res = runFormalGate({
      projectRoot: root, tlaPath: `formal/${model}.tla`, cfgPath: `formal/${model}.cfg`, negativeCfgPath: `formal/${negative}`,
      expectedViolatedInvariant: expected, adapter: 'tlc', mode: 'strict', jarPath: TLC_JAR, runId: 'formal-test', expectedTlcVersion: PINNED_TLC, ci: true,
    });
    return Object.assign(res, { root });
  }

  it('records the TLC version and a -dumpTrace json counterexample in the evidence', (t) => {
    const res = realGate(t);
    assert.equal(res.status, 'PASS', JSON.stringify(res.errors));
    assert.equal(res.tlcVersion, PINNED_TLC);
    assert.equal(res.checker.negative.counterexample, 'counterexample-negative.json');
    const evidence = path.join(res.root, res.evidence);
    const dumped = JSON.parse(fs.readFileSync(path.join(evidence, 'negative-counterexample-negative.json'), 'utf8'));
    assert.ok(Array.isArray(dumped.counterexample?.action) && dumped.counterexample.action.length > 0);
    assert.match(fs.readFileSync(path.join(evidence, 'baseline.log'), 'utf8'), /TLC2 Version 2026\.11\.28/);
    assert.ok(res.checker.baseline.coverage.length >= 1);
  });

  it('fails the baseline when an action guard is FALSE (vacuous action)', (t) => {
    const res = realGate(t, (dir) => {
      const file = path.join(dir, 'GateLifecycle.tla');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^Escalate == /m, 'Escalate == /\\ FALSE '));
    });
    assert.equal(res.status, 'FAIL');
    assert.match(res.errors[0], /Vacuous actions .*Escalate|fewer than/);
  });

  it('fails the baseline when the state space is below the floor', (t) => {
    const res = realGate(t, (dir) => {
      const tla = path.join(dir, 'GateLifecycle.tla');
      fs.writeFileSync(tla, fs.readFileSync(tla, 'utf8').replace(/distinct >= \d+/, 'distinct >= 1000'));
      const mapping = JSON.parse(fs.readFileSync(path.join(dir, 'mapping.json'), 'utf8'));
      mapping.models.GateLifecycle.min_distinct_states = 1000;
      fs.writeFileSync(path.join(dir, 'mapping.json'), JSON.stringify(mapping));
    });
    assert.equal(res.status, 'FAIL');
    assert.match(res.errors[0], /Post-condition MinStatesReached failed/);
  });

  it('a negative CFG used in place of the baseline fails (no false negative)', (t) => {
    const res = realGate(t, (dir) => fs.copyFileSync(path.join(dir, 'GateLifecycle.drift.negative.cfg'), path.join(dir, 'GateLifecycle.cfg')));
    assert.equal(res.status, 'FAIL');
  });
});
