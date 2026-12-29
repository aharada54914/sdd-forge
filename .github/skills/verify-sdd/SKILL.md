---
name: verify-sdd
description: Install the /sdd plugin into a host layout, drive a sample project, and capture evidence.
---

# Verify sdd-forge

Status: VERIFIED

This skill was run end-to-end and its evidence is recorded at `reports/verify-sdd/evidence.md`, which survives Cleanup. Set the status line above to `Status: DRAFT` whenever that evidence record is missing or stale.

## Launch

Work from the repository root. Create a temporary sample project and install `skills/sdd/` into `.cursor/skills/sdd/`, `.claude/skills/sdd/`, `.agents/skills/sdd/`, and `.github/skills/sdd/`. Ready means the installed Cursor `SKILL.md` is readable.

## Doctor

Confirm `skills/sdd/SKILL.md` exists in the repository and that the installed sample-project skill still states `Only a human writes \`Approval: Approved\``. This check is read-only against the repository.

## Drive

Drive one mapped feature for an initial proof, or every mapped feature during maintenance.

| Scenario | Command |
| --- | --- |
| smoke | `node .cursor/skills/verify-sdd/drive.mjs smoke` |
| journey | `node .cursor/skills/verify-sdd/drive.mjs journey` |
| failure-recovery | `node .cursor/skills/verify-sdd/drive.mjs failure-recovery` |
| all | `node .cursor/skills/verify-sdd/drive.mjs all` |

## Evidence

Record the commit, command, exit status, pass/fail counts, and cleanup result under `reports/verify-sdd/evidence.md`. Cleanup does not delete that path.

## Cleanup

Remove only the temporary sample-project directory this run created. Never kill by process name. Never delete evidence.

## Helpers

Run the sample-project driver from the repository root:

```sh
node .cursor/skills/verify-sdd/drive.mjs all
```

## Features

- [smoke](features/smoke.md)
- [journey](features/journey.md)
- [failure-recovery](features/failure-recovery.md)
