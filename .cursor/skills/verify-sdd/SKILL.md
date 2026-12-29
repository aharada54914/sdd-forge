---
name: verify-sdd
description: Drive this repository's /sdd Markdown plugin the way a maintainer does and capture evidence.
---

# Verify sdd-forge

This skill was run end-to-end once. Evidence is at `reports/verify-sdd/evidence.md` and survives Cleanup. If that record is missing, treat the skill as `DRAFT`.

## Launch

No long-running process is required. Work from the repository root. Ready means `skills/sdd/SKILL.md`, the four host copies, and `tests/` are readable.

## Doctor

Run `node --version` and confirm `skills/sdd/SKILL.md` exists. This check is read-only.

## Drive

Drive one mapped feature from `features/` using the repository checks. Prefer the documented commands over ad-hoc scripts.

| Scenario | Command |
| --- | --- |
| smoke | `node --test tests/sdd-distribution.test.mjs` |
| journey | `node --test tests/sdd-workflow.test.mjs` |
| failure-recovery | `node --test tests/sdd-distribution.test.mjs tests/verification-skill-structure.test.mjs` |

## Evidence

Record the command, exit status, and pass/fail counts under `reports/verify-sdd/`. Cleanup does not delete that path.

## Cleanup

Remove only temporary directories this run created. Never kill by process name. Never delete evidence.

## Helpers

No helper script ships with this skill. Invoke the commands in Drive directly.

## Features

- [smoke](features/smoke.md)
- [journey](features/journey.md)
- [failure-recovery](features/failure-recovery.md)
