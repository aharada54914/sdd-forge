# Workflow

Lightweight SDD flow. This workflow has no dependency on hooks, locks, factory metrics, hash baselines, or evidence signing.

## Steps

1. Read [instructions.md](instructions.md) and write the spec under `specs/<feature>/`: `requirements.md` (`REQ-NNN`, `AC-NNN`, `OQ-NNN`), `design.md` (chosen approach and rejected options), and `tasks.md` (tasks with `Done When` lines citing AC IDs). See [spec.md](spec.md).
2. Pre-implementation review: one check that each `AC-NNN` is testable and that every AC-affecting `OQ-NNN` is resolved by a human. Stop here if an AC cannot be observed or an AC-affecting OQ is still open.
3. Human approval. Only a human writes `Approval: Approved` (in `tasks.md` per task, or at spec level when explicitly scoped). Never self-approve. Record the approved commit (`Approved-Commit: <sha>`) so post-approval diffs have a fixed baseline.
4. Implement one approved task at a time. Never implement a Draft task.
5. Verify each AC. Record each result as `passed`, `failed`, or `not-run`. A `not-run` check is distinct from `failed` and is not a pass. See [verification.md](verification.md).
6. Run exactly ONE independent review. The reviewer compares execution results against the ACs. Do not add a second review loop. If the review finds defects, keep Done open, fix the defects, re-verify affected ACs, and have the same reviewer confirm those findings are resolved (re-checking those fixes closes the same review and is not a second review loop).
7. Done is decided by looking at the verification results. Project-local governance rules in `AGENTS.md` (for example `quality-gate` while v2 is active) take precedence; under the standalone `/sdd` flow, a human or the independent reviewer marks Done only when the required ACs passed. `not-run` items stay open.

## Spec changes after approval

Changes to an approved spec require agreement from the human, an entry under `## Spec Amendments`, reverting `Approval: Approved` to `Approval: Draft`, and a fresh human-written `Approval: Approved` with an updated `Approved-Commit`. Check post-approval changes with `git diff <approved-commit> -- specs/<feature>/`. Do not treat an unrecorded edit as approved.

## High-risk changes

For a high-risk change (security, data loss, irreversible migration, or a wide blast radius), add a short security and rollback check as guidance: what could go wrong, how to detect it, and how to undo it. This is guidance, not a second approval ceremony.
