# tests/AGENTS.md — Verification & Test Lifecycle Guidelines

- Register new suites in `tests/verification-catalog.json` and wire them into `.github/workflows/test.yml`; run `node tests/verification-catalog-status.mjs --write` whenever CI jobs or suites change.
- Never silently skip parity checks when a tool is absent; fail closed or pin the required runner (WFI-015).
- Detection suites must assemble banned marker tokens dynamically (e.g. `['T','O','D','O'].join('')`) so test files never become false positives of their own gate (WFI-012).
- Retiring an existing test requires an approved entry in `sdd/approved-test-retirements.json` (listed in `CODEOWNERS` and enforced by `scripts/check-ecosystem-impact.mjs`) with `git_blob_sha`, rationale, `negative_parity_verified: true`, and `requires_deleted` targets deleted alongside the test.
- Verify `node scripts/sync-ssot.mjs --check` and `node tests/verification-catalog-status.mjs --check` pass before opening a PR.
