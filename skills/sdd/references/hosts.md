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

## Pre-PR-6 staging note

`3.0.0-alpha.1` is staged on `main` ahead of PR 6 (legacy removal). Until PR 6 completes, `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json` remain on the v2.3.0 8-plugin catalog, and legacy `skills/adversarial-review/` stays in `skills/` with implicit invocation disabled (`disable-model-invocation: true`) so auto-scanning hosts do not trigger it automatically. Do not publish the repository root as the final single-skill plugin until PR 6 removes `skills/adversarial-review/`.
