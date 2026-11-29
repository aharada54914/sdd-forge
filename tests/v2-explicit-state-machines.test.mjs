import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateTlaModelStructure } from '../plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs';
import { evaluateConceptTestVerdict } from '../plugins/sdd-domain/scripts/validate-concept-test.ts';
import { evaluateSpecCheckReport, evaluateSpecLifecycleState } from '../plugins/sdd-quality-loop/scripts/v2/v2-readonly-core.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const FORMAL_DIR = path.join(REPO_ROOT, 'specs/self-verification/formal');

function resolvePython() {
  for (const bin of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return bin;
  }
  throw new Error('python interpreter not found');
}

const PYTHON = resolvePython();

function runPyJson(code, args = []) {
  const res = spawnSync(PYTHON, ['-c', code, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, `Python failed:\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`);
  return JSON.parse(res.stdout.trim());
}

describe('Wave 1: Formalized ReviewReservation (#3) and CloudDeployment (#1)', () => {
  it('validates promoted ReviewReservation.tla baseline & negative configs', () => {
    const base = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'ReviewReservation.tla'),
      cfgPath: path.join(FORMAL_DIR, 'ReviewReservation.cfg'),
    });
    assert.equal(base.ok, true, base.errors.join('; '));
    assert.deepEqual(base.invariants, ['OneAccepted', 'NonceSingleUse', 'SequenceConsistent']);

    const neg = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'ReviewReservation.tla'),
      cfgPath: path.join(FORMAL_DIR, 'ReviewReservation.negative.cfg'),
    });
    assert.equal(neg.ok, true, neg.errors.join('; '));
    assert.deepEqual(neg.invariants, ['OneAccepted']);
  });

  it('validates CloudDeployment.tla baseline & negative configs and enforces ALLOWED_TRANSITIONS', () => {
    const base = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'CloudDeployment.tla'),
      cfgPath: path.join(FORMAL_DIR, 'CloudDeployment.cfg'),
    });
    assert.equal(base.ok, true, base.errors.join('; '));
    assert.deepEqual(base.invariants, ['ApplyRequiresFreshPreviewAndApproval']);

    const neg = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'CloudDeployment.tla'),
      cfgPath: path.join(FORMAL_DIR, 'CloudDeployment.negative.cfg'),
    });
    assert.equal(neg.ok, true, neg.errors.join('; '));

    const out = runPyJson(`
import json, sys
sys.path.insert(0, "plugins/sdd-quality-loop/scripts")
import cloud_contracts as cc

chain = [
    (None, "ROUTED", {}),
    ("ROUTED", "PLANNED", {}),
    ("PLANNED", "LOCAL_VALIDATED", {}),
    ("LOCAL_VALIDATED", "PREPARE_AUTHORIZED", {}),
    ("PREPARE_AUTHORIZED", "PREVIEW_READY", {}),
    ("PREVIEW_READY", "APPLY_AUTHORIZED", {"has_fresh_preview": True, "has_valid_approval": True, "lock_valid": True}),
    ("APPLY_AUTHORIZED", "EXECUTING", {"has_fresh_preview": True, "has_valid_approval": True, "lock_valid": True}),
    ("EXECUTING", "OBSERVED", {}),
    ("OBSERVED", "VERIFIED", {}),
    ("VERIFIED", "EVIDENCE_COMPLETE", {}),
]
passed = [cc.validate_state_transition(a, b, **kw) for a, b, kw in chain]

errors = {}
for label, args, kw in [
    ("jump_to_apply", ("LOCAL_VALIDATED", "APPLY_AUTHORIZED"), {"has_fresh_preview": True, "has_valid_approval": True}),
    ("apply_without_preview", ("PREVIEW_READY", "APPLY_AUTHORIZED"), {"has_fresh_preview": False, "has_valid_approval": True}),
    ("apply_without_approval", ("PREVIEW_READY", "APPLY_AUTHORIZED"), {"has_fresh_preview": True, "has_valid_approval": False}),
    ("apply_with_bad_lock", ("PREVIEW_READY", "APPLY_AUTHORIZED"), {"has_fresh_preview": True, "has_valid_approval": True, "lock_valid": False}),
    ("from_terminal", ("EVIDENCE_COMPLETE", "ROUTED"), {}),
    ("unknown_state", ("ROUTED", "BOGUS"), {}),
]:
    try:
        cc.validate_state_transition(*args, **kw)
        errors[label] = None
    except cc.ContractError as exc:
        errors[label] = str(exc)

print(json.dumps({"passed": passed, "errors": errors}))
`);
    assert.equal(out.passed.length, 10);
    assert.equal(out.errors.jump_to_apply, 'INVALID_STATE_TRANSITION');
    assert.equal(out.errors.apply_without_preview, 'APPLY_GUARD_VIOLATION');
    assert.equal(out.errors.apply_without_approval, 'APPLY_GUARD_VIOLATION');
    assert.equal(out.errors.apply_with_bad_lock, 'APPLY_GUARD_VIOLATION');
    assert.equal(out.errors.from_terminal, 'INVALID_STATE_TRANSITION');
    assert.equal(out.errors.unknown_state, 'INVALID_STATE_TRANSITION');
  });
});

describe('Wave 2: SessionModelSelection (#2) and ConceptTestLifecycle (#4)', () => {
  it('validates SessionModelSelection.tla, explicit transitions, and confirm() profile rollback on write failure', (t) => {
    const base = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'SessionModelSelection.tla'),
      cfgPath: path.join(FORMAL_DIR, 'SessionModelSelection.cfg'),
    });
    assert.equal(base.ok, true, base.errors.join('; '));
    assert.deepEqual(base.invariants, [
      'ConfirmedRequiresMainAndSync',
      'CancelledNeverConfirmsWithoutRefresh',
      'CancelledHasNoActiveSync',
    ]);

    const neg = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'SessionModelSelection.tla'),
      cfgPath: path.join(FORMAL_DIR, 'SessionModelSelection.negative.cfg'),
    });
    assert.equal(neg.ok, true, neg.errors.join('; '));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-session-models-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const proj = path.join(tmp, 'proj');
    const cfg = path.join(tmp, 'cfg');
    fs.mkdirSync(proj, { recursive: true });
    fs.mkdirSync(cfg, { recursive: true });

    const out = runPyJson(
      `
import importlib.util, json, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("session_models", "plugins/sdd-implementation/scripts/session-models.py")
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)

errors = {}
for label, cur, nxt, refresh in [
    ("cancelled_to_confirmed", "cancelled", "confirmed", False),
    ("cancelled_to_pending_no_refresh", "cancelled", "pending", False),
    ("unknown_next", "pending", "bogus", False),
]:
    try:
        sm.validate_session_transition(cur, nxt, via_refresh=refresh)
        errors[label] = None
    except sm.SelectionError as exc:
        errors[label] = str(exc)

ok_refresh = sm.validate_session_transition("cancelled", "pending", via_refresh=True)

# Verify confirm() rolls back preferences.json if writing session JSON fails.
store = sm.Store(sys.argv[1], config_home=sys.argv[2])
orig_profile = {"schema": "session-model-preferences/v1", "project_id": store.project_id, "mains": {}, "roles": {}}
sm.write_json(store.profile_path, orig_profile)
orig_bytes = store.profile_path.read_bytes()

session_state = {
    "schema": "session-model-selection/v1",
    "project_id": store.project_id,
    "session_id": "sess-1",
    "host": "claude-code",
    "status": "pending",
    "catalog": {
        "observed_at": sm.now(),
        "providers": {h: {"installed": True, "status": "listed", "reason": ""} for h in sm.HOSTS},
        "models": [{"host": "claude-code", "model": "claude-sonnet-4-6", "efforts": ["high"], "source": "cli", "verification": "listed", "selectable": True}],
    },
    "main": {"host": "claude-code", "model": "claude-sonnet-4-6", "effort": "high"},
    "roles": {r: {"inherit": True} for r in sm.ROLES},
    "confirmed_at": None,
}
sm.write_json(store.path("sess-1"), session_state)

real_write = sm.write_json
calls = []
def failing_write(p, v):
    calls.append(Path(p).name)
    if Path(p) == store.path("sess-1"):
        raise OSError("simulated disk error")
    return real_write(p, v)

sm.write_json = failing_write
raised = False
try:
    sm.confirm(store, "sess-1", main_applied=True)
except OSError:
    raised = True
finally:
    sm.write_json = real_write

restored_exact = store.profile_path.read_bytes() == orig_bytes
session_still_pending = store.state("sess-1")["status"] == "pending"

print(json.dumps({
    "errors": errors,
    "ok_refresh": ok_refresh,
    "raised": raised,
    "restored_exact": restored_exact,
    "session_still_pending": session_still_pending,
}))
`,
      [proj, cfg],
    );
    assert.ok(out.errors.cancelled_to_confirmed);
    assert.ok(out.errors.cancelled_to_pending_no_refresh);
    assert.ok(out.errors.unknown_next);
    assert.equal(out.ok_refresh, 'pending');
    assert.equal(out.raised, true);
    assert.equal(out.restored_exact, true);
    assert.equal(out.session_still_pending, true);
  });

  it('validates ConceptTestLifecycle.tla and shared evaluateConceptTestVerdict decision table', () => {
    const base = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'ConceptTestLifecycle.tla'),
      cfgPath: path.join(FORMAL_DIR, 'ConceptTestLifecycle.cfg'),
    });
    assert.equal(base.ok, true, base.errors.join('; '));
    assert.deepEqual(base.invariants, ['NonFitsRequiresFreshProceed', 'V1ResidueNeverContinues']);

    const neg = validateTlaModelStructure({
      tlaPath: path.join(FORMAL_DIR, 'ConceptTestLifecycle.tla'),
      cfgPath: path.join(FORMAL_DIR, 'ConceptTestLifecycle.negative.cfg'),
    });
    assert.equal(neg.ok, true, neg.errors.join('; '));

    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: false,
        requireV2: false,
        proposal: null,
        hasV1Residue: false,
        hasDecisionRecord: false,
        decisionValue: null,
        decisionFresh: false,
      }).outcome,
      'SKIP',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'FITS_EXISTING_CONCEPTS',
        hasV1Residue: true,
        hasDecisionRecord: false,
        decisionValue: null,
        decisionFresh: false,
      }).outcome,
      'BLOCK',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'FITS_EXISTING_CONCEPTS',
        hasV1Residue: false,
        hasDecisionRecord: false,
        decisionValue: null,
        decisionFresh: false,
      }).outcome,
      'CONTINUE',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'FITS_EXISTING_CONCEPTS',
        hasV1Residue: false,
        hasDecisionRecord: true,
        decisionValue: 'proceed',
        decisionFresh: true,
      }).outcome,
      'BLOCK',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'NEW_CONCEPT_CANDIDATE',
        hasV1Residue: false,
        hasDecisionRecord: false,
        decisionValue: null,
        decisionFresh: false,
      }).outcome,
      'BLOCK',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'NEW_CONCEPT_CANDIDATE',
        hasV1Residue: false,
        hasDecisionRecord: true,
        decisionValue: 'proceed',
        decisionFresh: false,
      }).outcome,
      'BLOCK',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'NEW_CONCEPT_CANDIDATE',
        hasV1Residue: false,
        hasDecisionRecord: true,
        decisionValue: 'proceed',
        decisionFresh: true,
      }).outcome,
      'CONTINUE',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'RESPONSIBILITY_CONFLICT',
        hasV1Residue: false,
        hasDecisionRecord: true,
        decisionValue: 'defer-to-domain-update',
        decisionFresh: true,
      }).outcome,
      'DEFER',
    );
    assert.equal(
      evaluateConceptTestVerdict({
        hasDomain: true,
        requireV2: true,
        proposal: 'REQUIRES_HUMAN_DECISION',
        hasV1Residue: false,
        hasDecisionRecord: true,
        decisionValue: 'rejected',
        decisionFresh: true,
      }).outcome,
      'REJECT',
    );
  });
});

describe('Wave 3: Tier B (#5-#8) pure tables & Tier C (#9-#10) explicit guards', () => {
  it('#5 Design-Sync upload consent precedence matrix and round-trip mode derivation', () => {
    const out = runPyJson(`
import importlib.util, json
spec = importlib.util.spec_from_file_location("rds", "plugins/sdd-bootstrap/scripts/resolve-design-sync.py")
rds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rds)

scope = {"feature": "feat-a", "session": "s1", "destination": "proj-1"}
cases = {
    "off": rds.evaluate_upload_consent("off", [], scope, None)[0],
    "not_permitted_blocks_standing": rds.evaluate_upload_consent(
        "standing", [{**scope, "decision": "not-permitted", "setting": "per-feature", "party": "egress"}], scope, None
    )[0],
    "standing_grants_with_audit": rds.evaluate_upload_consent("standing", [], scope, None)[0],
    "standing_dedup_audit": rds.evaluate_upload_consent(
        "standing", [{**scope, "decision": "granted", "setting": "standing", "party": "ds_upload_consent: standing"}], scope, None
    )[2],
    "decline": rds.evaluate_upload_consent("per-feature", [], scope, "decline")[0],
    "grant": rds.evaluate_upload_consent("per-feature", [], scope, "grant")[0],
    "withdrawn_reprompts": rds.evaluate_upload_consent(
        "per-feature",
        [
            {**scope, "decision": "granted", "setting": "per-feature", "party": "user"},
            {**scope, "decision": "withdrawn", "setting": "per-feature", "party": "user"},
        ],
        scope,
        None,
    )[0],
    "cached_grant": rds.evaluate_upload_consent(
        "per-feature",
        [{**scope, "decision": "granted", "setting": "per-feature", "party": "user"}],
        scope,
        None,
    )[0],
    "modes": [
        rds.derive_round_trip_mode("skip", True, []),
        rds.derive_round_trip_mode("manual", True, []),
        rds.derive_round_trip_mode("proceed", True, []),
        rds.derive_round_trip_mode("proceed", True, ["push_mockup"]),
        rds.derive_round_trip_mode("proceed", False, []),
    ],
}
print(json.dumps(cases))
`);
    assert.equal(out.off, 'manual');
    assert.equal(out.not_permitted_blocks_standing, 'manual');
    assert.equal(out.standing_grants_with_audit, 'proceed');
    assert.equal(out.standing_dedup_audit, null);
    assert.equal(out.decline, 'manual');
    assert.equal(out.grant, 'proceed');
    assert.equal(out.withdrawn_reprompts, 'prompt');
    assert.equal(out.cached_grant, 'proceed');
    assert.deepEqual(out.modes, ['skip', 'manual', 'native-sync', 'partial-native', 'alternative-adapter']);
  });

  it('#6 evaluateSpecLifecycleState unifies spec-check freshness, drift, and Open Questions', () => {
    const hash = 'a'.repeat(64);
    const currentPass = evaluateSpecCheckReport(
      `# Spec Check\n- **Verdict**: PASS\n- **Review-Inputs-SHA256**: ${hash}\n`,
      hash,
    );
    const stalePass = evaluateSpecCheckReport(
      `# Spec Check\n- **Verdict**: PASS\n- **Review-Inputs-SHA256**: ${'b'.repeat(64)}\n`,
      hash,
    );
    const needsFix = evaluateSpecCheckReport(
      `# Spec Check\n- **Verdict**: NEEDS_FIX\n- **Review-Inputs-SHA256**: ${hash}\n`,
      hash,
    );

    assert.equal(
      evaluateSpecLifecycleState({ specCheckEvaluation: currentPass, driftStatus: 'CLEAN', openQuestions: [{ confirmed: true }] })
        .readiness,
      'READY',
    );
    assert.equal(
      evaluateSpecLifecycleState({ specCheckEvaluation: stalePass, driftStatus: 'CLEAN', openQuestions: [] }).readiness,
      'NEEDS_REVIEW',
    );
    assert.equal(
      evaluateSpecLifecycleState({ specCheckEvaluation: currentPass, driftStatus: 'CLEAN', openQuestions: [{ confirmed: false }] })
        .readiness,
      'NEEDS_REVIEW',
    );
    assert.equal(
      evaluateSpecLifecycleState({ specCheckEvaluation: currentPass, driftStatus: 'UNDECLARED_DRIFT', openQuestions: [] })
        .readiness,
      'BLOCKED',
    );
    assert.equal(
      evaluateSpecLifecycleState({ specCheckEvaluation: needsFix, driftStatus: 'CLEAN', openQuestions: [] }).readiness,
      'BLOCKED',
    );
  });

  it('#7 Research acquisition status matrix & watch status transition classifier', () => {
    const out = runPyJson(`
import importlib.util, json, sys
sys.path.insert(0, "plugins/sdd-quality-loop/scripts")
sys.path.insert(0, "plugins/sdd-bootstrap/scripts")
spec_a = importlib.util.spec_from_file_location("ra", "plugins/sdd-bootstrap/scripts/research-acquire.py")
ra = importlib.util.module_from_spec(spec_a)
spec_a.loader.exec_module(ra)
spec_w = importlib.util.spec_from_file_location("rw", "plugins/sdd-bootstrap/scripts/research-watch.py")
rw = importlib.util.module_from_spec(spec_w)
spec_w.loader.exec_module(rw)

ra.validate_source_status_combination("retrieved", "verified", {"extracted_sha256": "a"*64})
ra.validate_source_status_combination("failed", "unverified", None)

errs = {}
for label, args in [
    ("failed_verified", ("failed", "verified", {"extracted_sha256": "a"*64})),
    ("verified_no_extract", ("retrieved", "verified", None)),
    ("invalid_retrieval", ("bogus", "unverified", None)),
]:
    try:
        ra.validate_source_status_combination(*args)
        errs[label] = None
    except Exception as exc:
        errs[label] = getattr(exc, "code", str(exc))

watch = [
    rw.classify_watch_status(False, 0),
    rw.classify_watch_status(False, 3),
    rw.classify_watch_status(True, 2),
    rw.classify_watch_status(True, 0),
]
print(json.dumps({"errs": errs, "watch": watch}))
`);
    assert.equal(out.errs.failed_verified, 'status-combination-invalid');
    assert.equal(out.errs.verified_no_extract, 'verified-requires-extraction');
    assert.equal(out.errs.invalid_retrieval, 'retrieval-status-invalid');
    assert.deepEqual(out.watch, ['initial-window', 'initial-window', 'new-items', 'no-new-items']);
  });

  it('#8 project-skill.py classify_feature_outcome fails closed across all edge cases', () => {
    const out = runPyJson(`
import importlib.util, json, sys
sys.path.insert(0, "plugins/sdd-bootstrap/scripts")
spec = importlib.util.spec_from_file_location("ps", "plugins/sdd-bootstrap/scripts/project-skill.py")
ps = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ps)

rows = {
    "invalid_map": ps.classify_feature_outcome({"outcome": "passed", "cleanup": True, "observation_written": True}, invalid_map=True),
    "missing_result": ps.classify_feature_outcome(None),
    "unavailable": ps.classify_feature_outcome({"outcome": "unavailable"}),
    "not_run": ps.classify_feature_outcome({"outcome": "not-run"}),
    "failed": ps.classify_feature_outcome({"outcome": "failed", "reason": "boom"}),
    "unknown_outcome": ps.classify_feature_outcome({"outcome": "maybe"}),
    "missing_cleanup": ps.classify_feature_outcome({"outcome": "passed", "cleanup": False, "observation_written": True}),
    "missing_obs": ps.classify_feature_outcome({"outcome": "passed", "cleanup": True, "observation_written": False}),
    "shared_check": ps.classify_feature_outcome({"outcome": "passed", "cleanup": True, "observation_written": True}, shared_check=True),
    "passed": ps.classify_feature_outcome({"outcome": "passed", "cleanup": True, "observation_written": True}),
}
print(json.dumps(rows))
`);
    assert.deepEqual(out.invalid_map, ['unassessed', 'invalid-feature-map']);
    assert.deepEqual(out.missing_result, ['not-run', 'check-not-executed']);
    assert.deepEqual(out.unavailable, ['unreachable', 'prerequisite-unavailable']);
    assert.deepEqual(out.not_run, ['not-run', 'entry-not-executed']);
    assert.deepEqual(out.failed, ['check-failed', 'boom']);
    assert.deepEqual(out.unknown_outcome, ['unassessed', 'unknown-check-outcome']);
    assert.deepEqual(out.missing_cleanup, ['unassessed', 'execution-evidence-incomplete']);
    assert.deepEqual(out.missing_obs, ['unassessed', 'execution-evidence-incomplete']);
    assert.deepEqual(out.shared_check, ['unassessed', 'shared-check-does-not-prove-each-feature']);
    assert.deepEqual(out.passed, ['check-passed', 'declared-check-passed']);
  });

  it('#9 probe-nontty-review.py uses explicit hash phases & #10 publish-dashboard.py gates lastSourceAt', () => {
    const probeSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'plugins/sdd-review-loop/scripts/probe-nontty-review.py'),
      'utf8',
    );
    assert.match(probeSrc, /PHASE_EXPECT_HASH/);
    assert.match(probeSrc, /PHASE_RETRY_FIRST_HASH/);
    assert.match(probeSrc, /PHASE_HASHES_COMPLETE/);

    const out = runPyJson(`
import importlib.util, json
spec = importlib.util.spec_from_file_location("pd", "plugins/sdd-ship/scripts/publish-dashboard.py")
pd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pd)

advances = {o: pd.should_advance_last_success(o) for o in pd.PUBLISH_OUTCOMES}
print(json.dumps({"advances": advances, "fatal": sorted(pd.FATAL_PUBLISH_OUTCOMES)}))
`);
    assert.equal(out.advances.running, true);
    for (const [k, v] of Object.entries(out.advances)) {
      if (k !== 'running') assert.equal(v, false, `${k} must not advance last_success`);
    }
    assert.deepEqual(out.fatal, ['auth-failed', 'data-rejected']);
  });
});
