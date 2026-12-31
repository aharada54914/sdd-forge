# AGENTS.md

Map for humans and agents. Use `AGENTS.md` only. Do not create `CLAUDE.md`.

## Required Workflow

1. Invoke `/sdd` and read `skills/sdd/SKILL.md`.
2. Write `specs/<feature>/requirements.md`, `design.md`, and `tasks.md`.
3. Stop for a human to write `Approval: Approved`. Never self-approve.
4. Implement one Approved task. Do not implement Draft tasks.
5. Verify each AC as `passed`, `failed`, or `not-run`.
6. Run exactly one independent review in a separate session or context.
7. Mark Done only from the verification results.

This repository ships a Markdown plugin. It has no hooks, locks, factory metrics, hash baselines, evidence signing, or multi-stage review loops.

## Domain pointers

- Skill entry: `skills/sdd/SKILL.md`
- Domain notes: `skills/sdd/references/domain.md`
- SQL notes: `skills/sdd/references/sql.md`
- Cloud notes: `skills/sdd/references/cloud.md`
- Coding conventions: `docs/coding-conventions.md`
- Test retirement ledger: `sdd/approved-test-retirements.json`
- History: `specs/`, `reports/`, `docs/adr/`

## Active Spec Directories

Historical feature specs remain under `specs/`. Current work uses `/sdd` and `specs/<feature>/`.
