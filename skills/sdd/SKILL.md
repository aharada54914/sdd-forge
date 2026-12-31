---
name: sdd
description: Single-entry SDD workflow for /sdd. Use when specifying, implementing, or verifying a change. Replaces /sdd-bootstrap:bootstrap and /sdd-ship:ship.
disable-model-invocation: true
---

# /sdd

One Markdown skill for specification-driven development. Read the matching reference before acting.

`/sdd` replaces `/sdd-bootstrap:bootstrap` and `/sdd-ship:ship`.

This skill has no dependency on hooks, locks, factory metrics, hash baselines, or evidence signing.

## Read first

1. [references/instructions.md](references/instructions.md) — project rules and host instruction files
2. [references/hosts.md](references/hosts.md) — skill and rule paths on each host
3. [references/workflow.md](references/workflow.md) — SDD flow
4. [references/spec.md](references/spec.md) — how to write the spec files
5. [references/verification.md](references/verification.md) — how work is checked, including language notes
6. [references/verification-skill.md](references/verification-skill.md) — create or maintain a project verification skill
7. [references/formal-verification.md](references/formal-verification.md) — create or maintain a formal verification skill
8. [references/domain.md](references/domain.md) — domain language, contexts, and aggregates
9. [references/sql.md](references/sql.md) — SQL contracts and isolated verification
10. [references/cloud.md](references/cloud.md) — Azure / AWS change guidance

## Core rules

- Only a human writes `Approval: Approved`. Never self-approve.
- Keep REQ / AC / Done When traceability in the spec files.
- Record spec changes under `## Spec Amendments`.
- Record unresolved questions as `OQ-NNN`.
- Distinguish not-run from failed. Done is decided by looking at verification results.
- Use Markdown only: no hooks, no hash-sealing, and no OS-specific scripts.

## Optional decision advice

Only when an unresolved decision affects the work and the host already lists
the relevant Decision Forge skill, briefly offer **one** by its displayed name
and say what it would help decide:

- `design-principles` for competing priorities with no agreed precedence.
- `project-goals` for undefined success measures or acceptance thresholds.
- `empirical-research` for a disputed claim needing evidence or a fair comparison.

Skip this for routine fixes, settled questions, opt-outs, or missing or unknown
availability. Never probe, install, load or invoke a skill to make this offer.
Leave invocation to the user. Continue the normal workflow without waiting for
a reply. Advice cannot change requirements, grant approval or replace verification.

## Route

- New or changed requirements → [references/workflow.md](references/workflow.md) and [references/spec.md](references/spec.md)
- Checking completed work → [references/verification.md](references/verification.md)
- Create or maintain a verification skill → [references/verification-skill.md](references/verification-skill.md)
- Create or maintain a formal verification skill → [references/formal-verification.md](references/formal-verification.md)
- Unsure which host path is active → [references/hosts.md](references/hosts.md)
- Project or host instruction files → [references/instructions.md](references/instructions.md)
- Domain language or bounded contexts → [references/domain.md](references/domain.md)
- SQL or schema changes → [references/sql.md](references/sql.md)
- Azure or AWS changes → [references/cloud.md](references/cloud.md)
