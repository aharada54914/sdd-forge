# Verification

Verification overview. PR 4 will expand the checks. Until then, prove the claimed behavior against the real artifact and distinguish `not-run` from `failed`.

1. Re-read the task `Done When` lines and the cited `AC-NNN` items.
2. Run the project's own tests and checks for the change.
3. Confirm REQ / AC / Done When still trace.
4. Report evidence per AC: command, status (`passed`, `failed`, or `not-run`), output summary, and any remaining `OQ-NNN`.
5. Leave the Done decision to independent verification. Do not self-approve.

When the same surface will be driven again, create or maintain a project verification skill with [verification-skill.md](verification-skill.md). For model checkers and provers, use [formal-verification.md](formal-verification.md).
