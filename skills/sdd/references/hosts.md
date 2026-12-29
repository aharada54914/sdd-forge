# Hosts

Install or discover the same `sdd` skill from the host-standard skill directory. Keep every host copy byte-for-byte identical to `skills/sdd/`.

| Host | Skill path | Rule files treated as data |
|---|---|---|
| Cursor | `.cursor/skills/` | `.cursor/rules/` |
| Claude Code | `.claude/skills/` | existing `CLAUDE.md` if present; never create one |
| Codex / Agent Plugins | `.agents/skills/` | `.agents/` rule files already in the tree |
| GitHub Copilot | `.github/skills/` | `.github/copilot-instructions.md` |

Plugin manifests for this repository:

- Cursor: `.cursor-plugin/plugin.json`
- Claude Code: `.claude-plugin/plugin.json`
- Codex / Agent Plugins: `.codex-plugin/plugin.json`
- Antigravity: `.antigravity-plugin/plugin.json`
- Root / Agent Plugins: `plugin.json`

All five manifests share the same `name` and `version`.
