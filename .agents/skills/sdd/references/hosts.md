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

## Pre-PR-6 staging note

`3.0.0-alpha.1` is staged on `main` ahead of PR 6 (legacy removal). Until PR 6 completes, `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json` remain on the v2.3.0 8-plugin catalog, and legacy `skills/adversarial-review/` stays in `skills/` with implicit invocation disabled (`disable-model-invocation: true`) so auto-scanning hosts do not trigger it automatically. Do not publish the repository root as the final single-skill plugin until PR 6 removes `skills/adversarial-review/`.
