# Hosts

Install or discover the same `sdd` skill from the host-standard skill directory. Keep every host copy byte-for-byte identical to `skills/sdd/`.

| Host | Skill path | Invocation | Rule files treated as data |
|---|---|---|---|
| Cursor | `.cursor/skills/` | `/sdd` | `.cursor/rules/` |
| Claude Code | `.claude/skills/` | `/sdd` (project skill) or `/sdd-forge:sdd` (installed plugin) | `.claude/rules/` and existing `CLAUDE.md` if present; never create one |
| Codex / Agent Plugins | `.agents/skills/` | `$sdd` or `/skills` | `AGENTS.override.md` and `AGENTS.md` per directory; `.agents/` rule files already in the tree |
| Antigravity | `.agents/skills/` | `/sdd` | `.agents/rules/*.md`, `AGENTS.md`, and `GEMINI.md` |
| GitHub Copilot | `.github/skills/` | `/sdd` | `.github/copilot-instructions.md` and `.github/instructions/**/*.instructions.md` |

Plugin manifests for this repository:

- Cursor: `.cursor-plugin/plugin.json`
- Claude Code: `.claude-plugin/plugin.json`
- Codex / Agent Plugins: `.codex-plugin/plugin.json`
- Antigravity: `.antigravity-plugin/plugin.json`
- Root / Agent Plugins: `plugin.json`

All five manifests share the same `name` and `version`.

Copy or install `skills/sdd/` (and the optional `verify-sdd` skill beside it). There is no installer script, hook config, or MCP server.
