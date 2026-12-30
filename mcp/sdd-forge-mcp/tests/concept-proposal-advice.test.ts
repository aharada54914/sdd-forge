import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test, type TestContext } from "node:test";
import { conceptAdvice, conceptProposalAdvice } from "../src/concept-proposal-advice.js";
import { repoPath } from "./locate-source.js";
import { makeTempSddRoot, writeFile } from "./test-helpers.js";

function fixture(t: TestContext) {
  const { root, dir, cleanup } = makeTempSddRoot("concept-advice");
  t.after(cleanup);
  const prefix = "specs/orders/concept-test";
  const seed = "Order a book.\n";
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  const write = (suffix: string, contents: string) => writeFile(dir, prefix + suffix, contents);
  const advise = (bootstrap = false) => conceptProposalAdvice(root, "orders", bootstrap);
  function propose(classification: string, version = "concept-test/v2") {
    write("-seed.md", seed);
    const document = {
      schema: version, feature: "orders", proposal: classification, rationale: "Compare the order concept.",
      distinctions: [{ concepts: ["order"], judgment: "same", confirmed: true }],
      inputs: [
        { path: "domain/domain-contract.json", sha256: "0".repeat(64) },
        { path: prefix + "-seed.md", sha256: digest(seed) },
      ],
    };
    const json = JSON.stringify(document, null, 2) + "\r\n";
    const md = "# 提案\r\n\r\n```json\r\n" + json + "```\r\n";
    write(".json", json);
    write(".md", md);
    function decide(decision: string, overrides = {}) {
      write(".decision.json", JSON.stringify({
        schema: "concept-test-decision/v1", feature: "orders", decision,
        proposal_json_sha256: digest(json), proposal_md_sha256: digest(md), ...overrides,
      }));
    }
    return { document, json, md, decide };
  }
  const task = { id: "T-001", status: "Implementation Complete" };
  function recordGate(status: "BLOCK" | "DEFER" | "REJECT", error?: string) {
    writeFile(dir, "reports/quality-gate/orders-T-001.execution.json", JSON.stringify({
      schema: "sdd-gate-execution/v1", feature: "orders", taskId: task.id, verdict: "FAIL",
      checks: { conceptTest: { passed: false, status, error } },
    }));
  }
  const afterGate = () => conceptAdvice(root, "orders", [task], false);
  return { dir, propose, write, advise, recordGate, afterGate };
}

test("an unrelated project has no Concept Test advice", t => {
  const f = fixture(t);
  assert.equal(f.advise(true), undefined);
  assert.equal(f.advise(false), undefined);
});

test("a feature seed resumes the bootstrap interview only before the specification is ready", t => {
  const f = fixture(t);
  f.write("-seed.md", "Order a book.\n");
  assert.equal(f.advise(true)?.action.command, "human: resume the original /sdd-bootstrap:bootstrap conversation for orders");
  assert.match(f.advise(true)?.action.rationale ?? "", /元のモード・入力元/);
  assert.equal(f.advise(false), undefined);
});

for (const classification of ["NEW_CONCEPT_CANDIDATE", "RESPONSIBILITY_CONFLICT", "REQUIRES_HUMAN_DECISION"]) {
  test(`missing judgment for ${classification} requests an operator choice`, t => {
    const f = fixture(t);
    f.propose(classification);
    for (const bootstrap of [true, false]) {
      const advice = f.advise(bootstrap);
      const action = advice?.action;
      assert.equal(advice?.decision, undefined);
      assert.equal(action?.phase, "blocked");
      assert.match(action.command, /python3 .*validate-concept-test\.py" --root \. --feature orders --confirm/);
    }
  });
}

for (const [decision, expected] of [
  ["defer-to-domain-update", "validate"],
  ["rejected", "human: stop work on the rejected proposal for orders"],
  ["proceed", undefined],
] as const) {
  test(`a decision matching both current files routes ${decision}`, t => {
    const f = fixture(t);
    f.propose("NEW_CONCEPT_CANDIDATE").decide(decision);
    for (const bootstrap of [true, false]) {
      const advice = f.advise(bootstrap);
      const action = advice?.action;
      if (expected === undefined) {
        if (bootstrap) {
          assert.equal(action?.phase, "bootstrap");
          assert.match(action.command, /resume the original .*bootstrap conversation for orders/);
        } else {
          assert.equal(action, undefined);
        }
      } else {
        assert.equal(advice?.decision, decision === "rejected" ? "REJECT" : "DEFER");
        assert.ok(action);
        if (decision === "defer-to-domain-update") {
          assert.match(action.command, /validate-concept-test.*--feature orders --require-v2/);
          assert.match(action.rationale, /更新済み|更新後/);
          assert.match(action.rationale, /未更新|まだ更新/);
        } else {
          assert.equal(action.command, expected);
        }
        assert.match(action.rationale, /specs\/orders\/concept-test\.decision\.json/);
      }
    }
  });
}

for (const format of ["json", "md"] as const) {
  test(`a byte change in the ${format} file invalidates displayed rejection`, t => {
    const f = fixture(t);
    const proposal = f.propose("RESPONSIBILITY_CONFLICT");
    proposal.decide("rejected");
    f.write("." + format, proposal[format].replaceAll("\r\n", "\n"));
    const advice = f.advise();
    assert.equal(advice?.decision, undefined);
    const action = advice?.action;
    assert.match(action?.command ?? "", /--require-v2/);
    assert.match(action?.rationale ?? "", /SHA-256/);
  });
}

test("a decision for a different feature cannot stop work as a rejection", t => {
  const f = fixture(t);
  f.propose("REQUIRES_HUMAN_DECISION").decide("rejected", { feature: "shipping" });
  assert.match(f.advise()?.action.command ?? "", /--require-v2/);
});

test("malformed, unknown and orphaned records refer to validation", t => {
  const f = fixture(t);
  f.write(".decision.json", "{}");
  assert.match(f.advise()?.action.command ?? "", /--require-v2/);
  f.write(".json", "{");
  assert.match(f.advise()?.action.command ?? "", /--require-v2/);
  f.propose("UNKNOWN");
  assert.match(f.advise()?.action.command ?? "", /--require-v2/);
  f.propose("REQUIRES_HUMAN_DECISION").decide("unknown");
  assert.match(f.advise()?.action.command ?? "", /--require-v2/);
});

test("FITS without a decision gives no stop advice and mixed FITS records require inspection", t => {
  const f = fixture(t);
  const fits = f.propose("FITS_EXISTING_CONCEPTS");
  assert.equal(f.advise(false), undefined);
  assert.equal(f.advise(true)?.action.phase, "bootstrap");
  fits.decide("rejected");
  assert.match(f.advise()?.action.command ?? "", /--require-v2/);
});

const RECREATE = "human: recreate the Concept Test proposal for orders as concept-test/v2";

function assertRecreateAdvice(action: { command: string; rationale: string } | undefined) {
  assert.equal(action?.command, RECREATE);
  assert.match(action.rationale, /concept-test\/v1/);
  // A leftover approval blocks every v2 run, so it is deleted before recreating.
  const leftover = action.rationale.indexOf("specs/orders/concept-test.approval.json");
  assert.ok(leftover >= 0 && leftover < action.rationale.indexOf("作り直"), action.rationale);
  assert.match(action.rationale, /domain\//);
  // Like the other BLOCK advice: re-validate, then re-run the quality gate.
  assert.match(action.rationale, /--require-v2 で再検証し、CONTINUE を確認後に品質ゲートを再実行/);
}

test("a v1 record, signed or not, is advised to be recreated as v2", t => {
  for (const classification of ["FITS_EXISTING_CONCEPTS", "NEW_CONCEPT_CANDIDATE"]) {
    const f = fixture(t);
    f.propose(classification, "concept-test/v1");
    if (classification !== "FITS_EXISTING_CONCEPTS") f.write(".approval.json", "{}");
    for (const bootstrap of [true, false]) assertRecreateAdvice(f.advise(bootstrap)?.action);
  }
});

test("a v2 proposal combined with an old approval is advised to delete the approval, not to decide again", t => {
  for (const classification of ["FITS_EXISTING_CONCEPTS", "NEW_CONCEPT_CANDIDATE"]) {
    const f = fixture(t);
    f.propose(classification);
    f.write(".approval.json", "{}");
    // The validator stops on the leftover file before anything else, so say so.
    const action = f.advise()?.action;
    assert.equal(action?.command, "human: delete the leftover specs/orders/concept-test.approval.json", classification);
    assert.match(action?.rationale ?? "", /node .*validate-concept-test\.ts" --root \. --feature orders --require-v2/);
    assert.doesNotMatch(action?.rationale ?? "", /\.sh|\.ps1/);
    assert.match(action?.rationale ?? "", /--require-v2 で再検証し、CONTINUE を確認後に品質ゲートを再実行/);
  }
});

test("a Markdown-only v1 record is advised to be recreated, not to re-open the bootstrap seed", t => {
  const f = fixture(t);
  f.write("-seed.md", "Order a book.\n");
  f.write(".md", '```json\n{"schema":"concept-test/v1"}\n```\n');
  for (const bootstrap of [true, false]) assertRecreateAdvice(f.advise(bootstrap)?.action);
});

test("the advice recognizes the retirement exactly as the validator and the gate emit it", t => {
  // Run the shipped producers so their wording cannot drift from the MCP copies.
  const f = fixture(t);
  writeFile(f.dir, "specs/orders/tasks.md", "## T-001 t\nApproval: Approved\nStatus: Implementation Complete\n"
    + "Risk: standard\n\n### Scope\n- `src/a.js`\n\n### Done When\n- AC-001\n");
  f.write(".json", JSON.stringify({ schema: "concept-test/v1" }));
  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, { cwd: f.dir, encoding: "utf8" });
    assert.equal(result.error, undefined, String(result.error));
    return result;
  };
  const validator = run(process.platform === "win32" ? "python" : "python3",
    [repoPath("plugins/sdd-domain/scripts/validate-concept-test.py"), "--root", f.dir, "--feature", "orders", "--require-v2"]);
  assert.equal(validator.status, 1, validator.stderr);
  const program = "import(process.argv[1]).then((m) => console.log(JSON.stringify(m.runSddGate({ feature: 'orders', "
    + "taskId: 'T-001', projectRoot: process.argv[2], skipDrift: true, skipSensors: true }).result.checks.conceptTest)))";
  const gate = () => {
    const result = run(process.execPath, ["--input-type=module", "-e", program,
      pathToFileURL(repoPath("plugins/sdd-quality-loop/scripts/v2/run-sdd-gate.mjs")).href, f.dir]);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "") as { status: string; error: string };
  };
  const workingTree = gate();
  assert.equal(workingTree.error, validator.stderr.trim());
  run("git", ["init", "-q"]);
  run("git", ["add", "specs/orders/concept-test.json"]);
  rmSync(join(f.dir, "specs/orders/concept-test.json"));
  const indexed = gate();
  assert.ok(indexed.error.startsWith(workingTree.error), indexed.error);
  for (const [check, staged] of [[workingTree, false], [indexed, true]] as const) {
    assert.equal(check.status, "BLOCK");
    // The working-tree stop is current only while the v1 record is still there.
    if (!staged) f.write(".json", JSON.stringify({ schema: "concept-test/v1" }));
    else rmSync(join(f.dir, "specs/orders/concept-test.json"), { force: true });
    f.recordGate("BLOCK", check.error);
    const advice = f.afterGate();
    assertRecreateAdvice(advice);
    assert.equal(/インデックス/.test(advice?.rationale ?? ""), staged, check.error);
  }
});

const RETIRED_STOP = "concept-test: BLOCK: concept-test/v1 records are no longer supported; delete any leftover "
  + "specs/orders/concept-test.approval.json first, then recreate the proposal as concept-test/v2 by running the "
  + "Concept Test again. In a project without domain/, where the Concept Test does not run, delete "
  + "specs/orders/concept-test.md, specs/orders/concept-test.json and specs/orders/concept-test.approval.json instead";
const INDEXED_STOP = RETIRED_STOP + ". The Git index still holds the v1 record; stage its removal too.";

test("a gate stopped on a retired v1 record advises recreating it while the record remains", t => {
  for (const [error, staged] of [[RETIRED_STOP, false], [INDEXED_STOP, true]] as const) {
    const f = fixture(t);
    // The index note is the gate's own observation; the MCP reader cannot see the index.
    if (!staged) f.propose("FITS_EXISTING_CONCEPTS", "concept-test/v1");
    f.recordGate("BLOCK", error);
    const advice = f.afterGate();
    assertRecreateAdvice(advice);
    assert.equal(/インデックス/.test(advice?.rationale ?? ""), staged);
  }
});

test("after a migration the recorded v1 stop asks for re-validation and a gate re-run", t => {
  const f = fixture(t);
  f.recordGate("BLOCK", RETIRED_STOP);
  f.propose("FITS_EXISTING_CONCEPTS");
  const migrated = f.afterGate();
  assert.match(migrated?.command ?? "", /validate-concept-test.*--require-v2/);
  assert.match(migrated?.rationale ?? "", /CONTINUE なら品質ゲートを再実行/);
  // Without domain/ the v1 files are deleted and nothing is left to validate.
  const g = fixture(t);
  g.recordGate("BLOCK", RETIRED_STOP);
  const removed = g.afterGate();
  assert.equal(removed?.command, "human: re-run the quality gate for orders");
  assert.match(removed?.rationale ?? "", /reports\/quality-gate\/orders-T-001\.execution\.json/);
});

const LEFTOVER_STOP = "concept-test: BLOCK: leftover specs/orders/concept-test.approval.json from a retired v1 record: "
  + "delete it, then validate again";
const LEFTOVER_INDEXED_STOP = LEFTOVER_STOP + ". The Git index still holds it; stage its removal too.";

test("a leftover v1 approval without its record is deleted, then the gate re-run", t => {
  // Seen before any gate run: the gate blocks on it, so advise deleting it first.
  const f = fixture(t);
  f.write(".approval.json", "{}");
  const early = f.advise()?.action;
  assert.equal(early?.command, "human: delete the leftover specs/orders/concept-test.approval.json");
  // After the gate stopped on it, while it remains and once it is gone.
  f.recordGate("BLOCK", LEFTOVER_STOP);
  assert.equal(f.afterGate()?.command, "human: delete the leftover specs/orders/concept-test.approval.json");
  rmSync(join(f.dir, "specs/orders/concept-test.approval.json"));
  const rerun = f.afterGate();
  assert.equal(rerun?.command, "human: re-run the quality gate for orders");
  // The stop was the approval file, not a v1 record.
  assert.match(rerun?.rationale ?? "", /concept-test\/v1 の承認ファイルによる BLOCK/);
  // Only the gate sees a copy left in the Git index.
  const g = fixture(t);
  g.recordGate("BLOCK", LEFTOVER_INDEXED_STOP);
  const indexed = g.afterGate();
  // The gate saw it only in the index, so the working tree has nothing to delete.
  assert.equal(indexed?.command, "human: stage the removal of specs/orders/concept-test.approval.json from the Git index");
  assert.match(indexed?.rationale ?? "", /インデックス/);
  assert.match(indexed?.rationale ?? "", /記録がない場合は、そのまま品質ゲートを再実行/);
});

test("a Markdown-only v2 proposal needs its companion JSON", t => {
  const f = fixture(t);
  f.write(".md", '```json\n{"schema":"concept-test/v2"}\n```\n');
  assert.match(f.advise()?.action.command ?? "", /--require-v2/);
});

test("a missing or different Markdown proposal does not solicit a human choice", t => {
  const f = fixture(t);
  f.propose("REQUIRES_HUMAN_DECISION");
  for (const md of ["", '```json\n{"schema":"concept-test/v2","feature":"orders","proposal":"FITS_EXISTING_CONCEPTS"}\n```\n']) {
    f.write(".md", md);
    assert.match(f.advise()?.action.command ?? "", /--require-v2/);
  }
});

function markdown(copy: unknown): string {
  return "# 提案\n\n```json\n" + JSON.stringify(copy) + "\n```\n";
}

test("the complete proposal matches with reordered object keys at all levels", t => {
  const f = fixture(t);
  const { document } = f.propose("NEW_CONCEPT_CANDIDATE");
  const copy = {
    inputs: document.inputs.map(({ path, sha256 }) => ({ sha256, path })),
    distinctions: document.distinctions.map(({ concepts, judgment, confirmed }) => ({ confirmed, judgment, concepts })),
    rationale: document.rationale, proposal: document.proposal, feature: document.feature, schema: document.schema,
  };
  f.write(".md", markdown(copy));
  assert.match(f.advise()?.action.command ?? "", /--confirm/);
});

test("rationale, distinctions, input pins, missing or extra fields and array order all participate in the comparison", t => {
  const f = fixture(t);
  const { document } = f.propose("NEW_CONCEPT_CANDIDATE");
  const { rationale, ...withoutRationale } = document;
  for (const copy of [
    { ...document, rationale: rationale + " different" },
    { ...document, distinctions: [{ ...document.distinctions[0], confirmed: false }] },
    { ...document, inputs: document.inputs.map(pin => ({ ...pin, sha256: "9".repeat(64) })) },
    withoutRationale,
    { ...document, extra: true },
    { ...document, inputs: [...document.inputs].reverse() },
  ]) {
    f.write(".md", markdown(copy));
    const advice = f.advise();
    assert.equal(advice?.decision, undefined);
    assert.match(advice?.action.command ?? "", /--require-v2/);
    assert.match(advice?.action.rationale ?? "", /Markdown/);
  }
});

test("a recorded DEFER revalidates with and without a matching local receipt", t => {
  const f = fixture(t);
  f.recordGate("DEFER");
  for (const addReceipt of [false, true]) {
    if (addReceipt) f.propose("RESPONSIBILITY_CONFLICT").decide("defer-to-domain-update");
    const advice = f.afterGate();
    assert.match(advice?.command ?? "", /validate-concept-test.*--require-v2/);
    assert.match(advice?.rationale ?? "", /DEFER/);
    assert.match(advice?.rationale ?? "", /更新済み|更新後/);
    assert.match(advice?.rationale ?? "", /未更新|まだ更新/);
  }
});

test("a new proceed or FITS after an earlier stop routes to validation and gate re-run", t => {
  for (const status of ["BLOCK", "DEFER", "REJECT"] as const) {
    for (const fits of [true, false]) {
      const f = fixture(t);
      f.recordGate(status, status === "BLOCK" ? "concept-test: BLOCK: run --confirm in a separate human-operated terminal" : undefined);
      if (fits) f.propose("FITS_EXISTING_CONCEPTS");
      else f.propose("REQUIRES_HUMAN_DECISION").decide("proceed");
      const advice = f.afterGate();
      assert.match(advice?.command ?? "", /validate-concept-test.*--require-v2/);
      assert.match(advice?.rationale ?? "", /CONTINUE.*品質ゲート/);
    }
  }
});

for (const classification of ["FITS_EXISTING_CONCEPTS", "NEW_CONCEPT_CANDIDATE"]) {
  test(`bootstrap resumes with its original mode and source after CONTINUE for ${classification}`, t => {
    const f = fixture(t);
    const proposal = f.propose(classification);
    if (classification !== "FITS_EXISTING_CONCEPTS") proposal.decide("proceed");
    const action = f.advise(true)?.action;
    assert.equal(action?.phase, "bootstrap");
    assert.match(action.command, /human: resume the original .*bootstrap conversation for orders/);
    assert.match(action.rationale, /--feature orders --require-v2/);
    assert.match(action.rationale, /CONTINUE/);
    assert.match(action.rationale, /元のモード・入力元・対象feature/);
    assert.equal(f.advise(false), undefined);
  });
}

test("an unrelated or inconsistent execution at the expected filename supplies no DDD stop", t => {
  const f = fixture(t);
  const report = {
    schema: "sdd-gate-execution/v1", feature: "orders", taskId: "T-001", verdict: "FAIL",
    checks: { conceptTest: { status: "REJECT", passed: false } },
  };
  for (const contents of [
    "{", JSON.stringify({ ...report, feature: "shipping" }), JSON.stringify({ ...report, taskId: "T-002" }),
    JSON.stringify({ ...report, schema: "unknown" }), JSON.stringify({ ...report, verdict: "PASS" }),
    JSON.stringify({ ...report, checks: { conceptTest: { status: "REJECT", passed: true } } }),
    JSON.stringify({ ...report, checks: { conceptTest: { status: "UNKNOWN", passed: false } } }),
  ]) {
    writeFile(f.dir, "reports/quality-gate/orders-T-001.execution.json", contents);
    assert.equal(f.afterGate(), undefined);
  }
});
