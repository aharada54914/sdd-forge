# Spec

Write the feature spec under `specs/<feature>/` as three Markdown files:

- `requirements.md` — `REQ-NNN`, `AC-NNN`, `OQ-NNN`, and `## Spec Amendments`
- `design.md` — chosen approach, rejected options, and `## Spec Amendments`
- `tasks.md` — tasks with `Approval: Draft` (changed to `Approval: Approved` only by a human), `Approved-Commit: <sha>`, `Done When` lines that cite AC IDs, and `## Spec Amendments`

## Requirements

Each requirement uses a stable ID:

```markdown
- REQ-001: The user can export the current report as CSV.
  - AC-001: Export writes a CSV whose header matches the on-screen columns.
  - AC-002: An empty report still writes the header row.
```

Each `AC-NNN` must be testable: a reader can tell pass from fail by observing the product.

## Open questions

Park unknowns as `OQ-NNN` with the affected requirement, owner, and whether it blocks approval or implementation. Do not invent an answer to close an OQ. Every AC-affecting `OQ-NNN` must be resolved by a human with the answer and date before approval.

```markdown
- OQ-001 (REQ-001, blocks approval): Should export include hidden columns? Owner: product.
```

## Approval

Record `Approval: Draft` in `tasks.md` per task (or in the spec header when a spec-wide approval scope is stated explicitly). Only a human writes `Approval: Approved`. An agent may draft the spec and write `Approval: Draft`, and must never write `Approval: Approved` or self-approve. Record `Approved-Commit: <sha>` at approval time so later diffs compare against a known revision.

## Spec Amendments

When an approved spec must change:

1. Record the human agreement under `## Spec Amendments` in the file that changed (and update affected `Done When` lines and verification results).
2. Revert `Approval: Approved` to `Approval: Draft` so a human writes `Approval: Approved` again and updates `Approved-Commit: <sha>`.

```markdown
## Spec Amendments

- 2026-12-29: Human agreed to drop hidden columns from the CSV. AC-001 updated.
```

After approval, inspect later edits with `git diff <approved-commit> -- specs/<feature>/`. An edit that is missing from `## Spec Amendments` or lacks fresh human approval is not an approved change.

## Done

Done is decided by looking at verification results for the ACs. Distinguish `not-run` from `failed`. A `not-run` AC is still open.
