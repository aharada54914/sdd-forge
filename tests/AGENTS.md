# tests/AGENTS.md — Verification guidelines

- CI is the source of truth: `.github/workflows/test.yml` runs `node --test tests/*.test.mjs`.
- Add new structural checks as OS-independent `tests/*.test.mjs` files.
- Never silently skip a required assertion when a tool is absent; fail closed or record `not-run`.
- Retiring an existing test requires an approved entry in `sdd/approved-test-retirements.json` with `git_blob_sha`, rationale, `negative_parity_verified: true`, and `requires_deleted` targets deleted alongside the test.
- Verify `node scripts/sync-ssot.mjs --check` before opening a PR.
