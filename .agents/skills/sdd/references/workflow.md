# Workflow

Lightweight SDD flow. This workflow has no dependency on hooks, locks, factory metrics, hash baselines, or evidence signing.

## Steps

1. Write the spec. Capture requirements as `REQ-NNN`, acceptance criteria as `AC-NNN`, and open questions as `OQ-NNN`. See [spec.md](spec.md).
2. Pre-implementation review: one check that each `AC-NNN` is testable. Stop here if an AC cannot be observed.
3. Human approval. Only a human writes `Approval: Approved`. Never self-approve.
4. Implement the approved work.
5. Verify each AC. Record each result as passed, failed, or not-run. A not-run check is not a failure and is not a pass. See [verification.md](verification.md).
6. Run exactly ONE independent review. The reviewer compares execution results against the ACs. Do not add a second review loop.
7. Done is decided by looking at the verification results. A human or the independent reviewer marks Done only when the required ACs passed. not-run items stay open.

## Spec changes after approval

Changes to an approved spec need agreement from the human and an entry under `## Spec Amendments`. Check post-approval changes with `git diff` against the approved revision. Do not treat an unrecorded edit as approved.

## High-risk changes

For a high-risk change (security, data loss, irreversible migration, or a wide blast radius), add a short security and rollback check as guidance: what could go wrong, how to detect it, and how to undo it. This is guidance, not a second approval ceremony.
