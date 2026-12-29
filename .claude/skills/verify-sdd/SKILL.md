---
name: verify-sdd
description: Drive this repository's /sdd Markdown plugin the way a maintainer does and capture evidence.
---

# Verify sdd-forge

Status: VERIFIED

This skill was run end-to-end and its evidence is recorded at `reports/verify-sdd/evidence.md`, which survives Cleanup. Set the status line above to `Status: DRAFT` whenever that evidence record is missing or stale.

## Launch

No long-running process is required. Work from the repository root. Ready means `skills/sdd/SKILL.md`, the four host copies, and `tests/` are readable.

## Doctor

Run `node --version` and confirm `skills/sdd/SKILL.md` exists. This check is read-only.

## Drive

Drive one mapped feature for an initial proof, or every mapped feature during maintenance, using the documented commands rather than ad-hoc scripts.

| Scenario | Command |
| --- | --- |
| smoke | `node --test tests/sdd-distribution.test.mjs tests/test-design-structure.test.mjs tests/test-design-langs.test.mjs` |
| journey | `node --test tests/sdd-workflow.test.mjs` |
| failure-recovery | `node --test tests/sdd-distribution.test.mjs tests/sdd-workflow.test.mjs tests/verification-skill-structure.test.mjs tests/test-design-structure.test.mjs tests/test-design-langs.test.mjs` |

## Evidence

Record the commit, command, exit status, pass/fail counts, and cleanup result under `reports/verify-sdd/evidence.md`. Cleanup does not delete that path.

## Cleanup

Remove only temporary directories this run created (including fixture temp dirs cleaned in test `finally` blocks). Never kill by process name. Never delete evidence.

## Helpers

No helper script ships with this skill. Invoke the commands in Drive directly.

## Features

- [smoke](features/smoke.md)
- [journey](features/journey.md)
- [failure-recovery](features/failure-recovery.md)
