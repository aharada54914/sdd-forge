# SDD Forge

v2.3.0 — OS-independent `/sdd` Markdown plugin for specification-driven development. One skill replaces `/sdd-bootstrap:bootstrap` and `/sdd-ship:ship`.

## Quick start

Copy or install this repository as a plugin, then invoke `/sdd`.

```text
/sdd
```

1. Write `specs/<feature>/requirements.md`, `design.md`, and `tasks.md`.
2. A human writes `Approval: Approved`.
3. Implement one approved task.
4. Verify each AC as `passed`, `failed`, or `not-run`.
5. Run exactly one independent review.
6. Mark Done only from the verification results.

There is no installer script, hook config, lock file, hash baseline, evidence signature, or MCP server.

If a decision affects the work, `/sdd` can suggest one Decision Forge skill already visible to the host. For example, `project-goals` can help define a missing acceptance threshold. You choose whether to invoke it. Routine fixes and projects without that skill need no extra step. Human approval and verification still apply.

## Migration from v2

| Old entry | New entry |
|---|---|
| `/sdd-bootstrap:bootstrap` | `/sdd` |
| `/sdd-ship:ship` | `/sdd` |

v2 used eight plugins, `install.sh` / `install.ps1`, host hooks, and three read-only MCP servers. v3 ships Markdown only:

- Canonical skill: `skills/sdd/`
- Host copies: `.cursor/skills/sdd/`, `.claude/skills/sdd/`, `.agents/skills/sdd/`, `.github/skills/sdd/`
- Optional verification skill: `verify-sdd` next to those host copies

History stays in `specs/`, `reports/`, and `docs/adr/`. Domain, SQL, and cloud notes moved into `skills/sdd/references/`.

## Layout

| Path | Role |
|---|---|
| `skills/sdd/SKILL.md` | `/sdd` entry |
| `skills/sdd/references/workflow.md` | Spec → approval → implement → verify → one review → Done |
| `skills/sdd/references/spec.md` | How to write the spec files |
| `skills/sdd/references/verification.md` | How work is checked |
| `plugin.json` and host manifests | Same plugin `name` and `version` |

## Docs

- [USERGUIDE.md](USERGUIDE.md) — install-free usage and host paths
- [AGENTS.md](AGENTS.md) — contributor map
- [skills/sdd/references/hosts.md](skills/sdd/references/hosts.md) — host skill directories
- [docs/adr/](docs/adr/) — decision history
