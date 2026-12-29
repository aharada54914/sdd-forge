---
name: formal-sdd-flow
description: Model-check the /sdd spec-to-done flow with TLC. Use when approval, Draft implementation, or not-run Done rules change.
---

# Formal /sdd flow check

Property: an agent cannot approve its own work, implementation cannot start from a Draft task, and Done cannot be marked while a required AC is `not-run`.

This checker explores the stated model. It does not prove that `skills/sdd/references/workflow.md` is the right specification.

## Run

```sh
node --test tests/sdd-formal-flow.test.mjs
```

The test runs TLC from `tools/tla/tla2tools.jar` with the host `java`. Missing Java or the jar fails closed.

Buggy replay:

```sh
java -XX:+UseParallelGC -cp tools/tla/tla2tools.jar tlc2.TLC -deadlock -config formal/sdd-flow/SddFlowBuggy.cfg formal/sdd-flow/SddFlow.tla
```

Fixed design:

```sh
java -XX:+UseParallelGC -cp tools/tla/tla2tools.jar tlc2.TLC -deadlock -config formal/sdd-flow/SddFlowFixed.cfg formal/sdd-flow/SddFlow.tla
```

## Mapping

See `formal/sdd-flow/mapping.json`.

| Model | Target |
|---|---|
| `HumanApprove` | `skills/sdd/references/workflow.md` step 3: only a human writes `Approval: Approved` |
| `AgentApprove` | past self-approval bypass class closed in `dcabd1391` and `2d64478fd`; forbidden by `Never self-approve` |
| `ImplementApproved` | workflow.md step 4: implement one approved task |
| `ImplementDraft` | workflow.md step 4: never implement a Draft task |
| `VerifyNotRun` / `MarkDone` | workflow.md step 5 and verification.md: `not-run` is not a pass |
| `NoSelfApprove` | approval may become Approved only with `approver = "human"` |
| `ImplementRequiresApproval` | implementing, verified, reviewed, or done requires human approval |
| `DoneRequiresPassed` | Done requires `acResult = "passed"` |

## Commit checked

`0964bf3de9a8bc01c4b44a3288329a4395a368b4`

## Bounds and assumptions

- One task, one AC, one review.
- Actors are only `human` and `agent`.
- Spec text, git diffs, and host tools are outside the model.
- TLC checks reachable states of this finite model only.

## Past bug replay

`dcabd1391` closed three self-approval bypasses in the v2 guard. The buggy config sets `AllowSelfApprove = TRUE`. TLC then reaches `approver = "agent"` and violates `NoSelfApprove`. The fixed config sets the constant to `FALSE` and passes.
