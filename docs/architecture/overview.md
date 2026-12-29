# Architecture overview

SDD Forge ships one OS-independent Markdown plugin. Hosts load `/sdd` from the standard skill directory. There is no installer, hook config, lock file, hash baseline, evidence signature, or MCP server.

## Layout

| Path | Role |
|---|---|
| `skills/sdd/` | Canonical `/sdd` skill and references |
| `.cursor/skills/sdd/`, `.claude/skills/sdd/`, `.agents/skills/sdd/`, `.github/skills/sdd/` | Byte-identical host copies |
| `verify-sdd` beside those host copies | Optional project verification skill |
| `plugin.json` and host manifests | Shared plugin `name` and `version` |
| `specs/<feature>/` | `requirements.md`, `design.md`, `tasks.md` |
| `reports/` | Verification and review notes |

## Flow

1. Read `skills/sdd/SKILL.md` and the matching reference.
2. Write the spec under `specs/<feature>/`.
3. Stop for a human `Approval: Approved`.
4. Implement one approved task.
5. Verify each AC as `passed`, `failed`, or `not-run`.
6. Run exactly one independent review in a separate session or context.
7. Mark Done only from the verification results.

Domain, SQL, and cloud notes live in `skills/sdd/references/`. History stays in `specs/`, `reports/`, and `docs/adr/`.

## Related docs

- [README.md](../../README.md)
- [USERGUIDE.md](../../USERGUIDE.md)
- [AGENTS.md](../../AGENTS.md)
- [PLUGIN-CONTRACTS.md](../../PLUGIN-CONTRACTS.md)
- [workflow-guide.md](../workflow-guide.md)
- [skill-reference.md](../skill-reference.md)
- [verification.md](../verification.md)
- [docs/README.md](../README.md)
