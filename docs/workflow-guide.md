# /sdd workflow guide

`/sdd` is the only current entry. It replaces `/sdd-bootstrap:bootstrap` and `/sdd-ship:ship`.

## Flow

1. Read `skills/sdd/references/instructions.md` and `skills/sdd/references/workflow.md`.
2. Write `specs/<feature>/requirements.md`, `design.md`, and `tasks.md`.
3. Stop for a human to write `Approval: Approved`.
4. Implement one approved task.
5. Verify each AC as `passed`, `failed`, or `not-run`.
6. Run exactly one independent review in a separate session or context.
7. Mark Done only from the verification results.

## Spec changes

Record requirement or design changes under `## Spec Amendments`. Unresolved questions stay `OQ-NNN`.

## Domain, SQL, and cloud

- Domain: [skills/sdd/references/domain.md](../skills/sdd/references/domain.md)
- SQL: [skills/sdd/references/sql.md](../skills/sdd/references/sql.md)
- Cloud: [skills/sdd/references/cloud.md](../skills/sdd/references/cloud.md)
