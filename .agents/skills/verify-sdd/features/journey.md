# journey

Journey writes a sample spec, keeps Draft closed, accepts a human `Approval: Approved`, implements the sample change, and records a verification report.

## Sub-features

- journey: sample `specs/sample-feature/` goes through Draft, human approval, implementation, and `verified` only after AC-001 passed

## How to get to it (user POV)

- After installing `/sdd`, write `specs/<feature>/`, wait for a human approval, implement one task, and verify ACs.

## Driving it with drive.mjs

Preconditions: the sample project already has `/sdd` installed in the host layouts.

- Run `node .cursor/skills/verify-sdd/drive.mjs journey` and observe `ok journey`.

## Gotchas

- Live interactive journeys inside each AI host remain `not-run` until exercised in that host.
- `not-run` is distinct from `failed`.
- Report journey coverage as `reached / target`. If the denominator is unknown, do not output a percentage.
