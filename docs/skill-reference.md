# SDD skill reference

This repository ships one skill: `/sdd`. Read [workflow-guide.md](workflow-guide.md) for the flow.

## Entry

| Skill | Path | Role |
|---|---|---|
| `sdd` | `skills/sdd/SKILL.md` | Specify, implement, verify, and review one change |

Host copies stay byte-identical:

- `.cursor/skills/sdd/`
- `.claude/skills/sdd/`
- `.agents/skills/sdd/`
- `.github/skills/sdd/`

Optional verification skill: `verify-sdd` beside those host copies.

## References

- [instructions.md](../skills/sdd/references/instructions.md)
- [hosts.md](../skills/sdd/references/hosts.md)
- [workflow.md](../skills/sdd/references/workflow.md)
- [spec.md](../skills/sdd/references/spec.md)
- [verification.md](../skills/sdd/references/verification.md)
- [domain.md](../skills/sdd/references/domain.md)
- [sql.md](../skills/sdd/references/sql.md)
- [cloud.md](../skills/sdd/references/cloud.md)

## Migration

- `/sdd-bootstrap:bootstrap` → `/sdd`
- `/sdd-ship:ship` → `/sdd`

## Related docs

- [workflow-guide.md](workflow-guide.md)
- [troubleshooting.md](troubleshooting.md)

## Auto-generated summary (ADR-0056 SSOT)

<!-- BEGIN GENERATED:skill-reference-summary -->
Shipped plugins: **1** / Shipped plugin skills: **1**

| Skill | Plugin | Path |
|---|---|---|
| `sdd` | `sdd-forge` | `skills/sdd/SKILL.md` |
<!-- END GENERATED:skill-reference-summary -->
