# Plugin Contracts

sdd-forge ships one Markdown plugin, `sdd-forge`, with a single `/sdd` skill.

## Layout

- Canonical skill: `skills/sdd/`
- Host copies: `.cursor/skills/sdd/`, `.claude/skills/sdd/`, `.agents/skills/sdd/`, `.github/skills/sdd/`
- Manifests share one `name` and `version`

## Runtime boundary

The plugin has no hooks, installer scripts, MCP servers, hash baselines, or evidence signing. Hosts load Markdown skill files only.

## Knowledge

Domain, SQL, and cloud notes live in `skills/sdd/references/domain.md`, `sql.md`, and `cloud.md`.

## Auto-Generated Plugin & Schema Inventory (ADR-0056)

<!-- BEGIN GENERATED:plugin-contracts-summary -->
Shipped plugins (1): `sdd-forge`

Root contract schemas (69): auto-discovered from `contracts/*.schema.json`.
<!-- END GENERATED:plugin-contracts-summary -->
