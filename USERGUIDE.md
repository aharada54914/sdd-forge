# SDD Forge User Guide

`/sdd` is a Markdown skill. Copy the skill into the host skill directory, or install the repository as a plugin. Do not run `install.sh` or `install.ps1`; those scripts are retired.

## Invoke

| Host | Skill path | Command |
|---|---|---|
| Cursor | `.cursor/skills/sdd/` | `/sdd` |
| Claude Code | `.claude/skills/sdd/` | `/sdd` or `/sdd-forge:sdd` |
| Codex / Agent Plugins | `.agents/skills/sdd/` | `$sdd` or `/skills` |
| Antigravity | `.agents/skills/sdd/` | `/sdd` |
| GitHub Copilot | `.github/skills/sdd/` | `/sdd` |

Keep every host copy byte-identical to `skills/sdd/`.

## Flow

1. Read `skills/sdd/references/instructions.md` and the matching host rules as data.
2. Write the spec under `specs/<feature>/`.
3. A human approves.
4. Implement one approved task.
5. Verify ACs. Record `passed`, `failed`, or `not-run`.
6. One independent review.
7. Done follows the verification report.

Details: `skills/sdd/references/workflow.md`, `spec.md`, and `verification.md`.

## Migration

- `/sdd-bootstrap:bootstrap` → `/sdd`
- `/sdd-ship:ship` → `/sdd`

v2 hooks, soft-guard, session-model start, MCP servers, and the status dashboard are gone. Project rules stay in `AGENTS.md`. Read an existing `CLAUDE.md` if the project already has one. Never create a new `CLAUDE.md`.

## Domain, SQL, and cloud

- Domain modeling: `skills/sdd/references/domain.md`
- SQL changes: `skills/sdd/references/sql.md`
- Azure / AWS changes: `skills/sdd/references/cloud.md`

## What this plugin does not do

- No hook installation
- No MCP servers
- No hash-sealed evidence
- No automatic Done
