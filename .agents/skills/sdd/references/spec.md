# Spec

Write the feature spec under `specs/<feature>/` as three Markdown files:

- `requirements.md` — `REQ-NNN`, `AC-NNN`, `OQ-NNN`, and `## Spec Amendments`
- `design.md` — chosen approach, rejected options, and `## Spec Amendments`
- `tasks.md` — tasks with `Done When` lines that cite AC IDs, plus `## Spec Amendments`

## Requirements

Each requirement uses a stable ID:

```markdown
- REQ-001: The user can export the current report as CSV.
  - AC-001: Export writes a CSV whose header matches the on-screen columns.
  - AC-002: An empty report still writes the header row.
```

Each `AC-NNN` must be testable: a reader can tell pass from fail by observing the product.

## Open questions

Park unknowns as `OQ-NNN`. Do not invent an answer to close an OQ.

```markdown
- OQ-001: Should export include hidden columns? Owner: product.
```

## Approval

Only a human writes `Approval: Approved`. An agent may draft the spec and may write `Approval: Draft`. An agent must never write `Approval: Approved`.

## Spec Amendments

When an approved spec must change, record the agreement under `## Spec Amendments` in the file that changed:

```markdown
## Spec Amendments

- 2026-12-29: Human agreed to drop hidden columns from the CSV. AC-001 updated.
```

After approval, inspect later edits with `git diff`. An edit that is missing from `## Spec Amendments` is not an approved change.

## Done

Done is decided by looking at verification results for the ACs. Distinguish not-run from failed. A not-run AC is still open.
