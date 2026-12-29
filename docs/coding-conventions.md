# SDD Forge Coding Conventions (Golden Principles R-01 to R-05)

These five rules govern both human contributors and AI coding agents across `sdd-forge` and projects that adopt `/sdd` ([ADR-0056](adr/0056-ssot-unification-pitfalls-and-test-lifecycle.md)).

## R-01: SSOT & Context Hygiene (Point, Never Duplicate)
- Never hand-maintain constants, versions, or error vocabularies in two places.
- When a rule or behavior is superseded, prune the obsolete text from the SSOT rather than appending patch notes (`Prune, don't patch`).
- Keep `plugin.json` as the plugin version source. `README.md` and the remaining host manifests copy that version.

## R-02: Auto-Discovery & Fail-Closed (No Hardcoded Component Lists)
- Discover remaining host manifests from the paths named in `skills/sdd/references/hosts.md`.
- Fail closed when a required `/sdd` skill file or host copy is missing or drifts from `skills/sdd/`.

## R-03: Remediation-Injecting Lints
- Every remaining structural check error must emit:
  1. the offending file path,
  2. the file to edit, and
  3. the exact repair (`edit <path>` or `run node --test tests/*.test.mjs`).

## R-04: All-Tier `AGENTS.md` Unification, <=100-Line Index, Zero `CLAUDE.md`
- Claude Code `v2.1.277+` loads `AGENTS.md` natively whenever `CLAUDE.md` is absent.
- Unify agent instructions on `AGENTS.md` across root and `tests/AGENTS.md`.
- Keep root `AGENTS.md` at **<= 100 lines** as a concise map/index.
- Prohibit `CLAUDE.md` files and `AGENTS.md` / `CLAUDE.md` symlinks anywhere in the active repository tree.

## R-05: No Direct Edits to Generated Artifacts & GitHub Boundary Protection
- Do not treat generated v2 inventories as current procedure. CI is `node --test tests/*.test.mjs`.
- `CODEOWNERS` still protects remaining contract and convention files.

## Language-Specific Pitfall Catalog & Auto-Generated Guides
- Machine-readable catalog: [`contracts/pitfalls-catalog.json`](../contracts/pitfalls-catalog.json)
- Language guides: [`docs/contributor/coding-standards/`](contributor/coding-standards/)
