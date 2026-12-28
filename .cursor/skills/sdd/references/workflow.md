# Workflow

Lightweight SDD flow. PR 2 will expand each step. Until then, keep the core gates intact.

1. Read [instructions.md](instructions.md) and the current spec files.
2. Capture requirements as `REQ-NNN` with acceptance criteria `AC-NNN`.
3. Record design decisions and rejected options. Park unknowns as `OQ-NNN`.
4. Break work into tasks with `Done When` lines that cite AC IDs.
5. Stop for a human. Only a human writes `Approval: Approved`.
6. Implement one approved task.
7. Verify against Done When and the ACs. See [verification.md](verification.md).

When a spec must change after approval, append the reason under `## Spec Amendments` and get human approval again.
