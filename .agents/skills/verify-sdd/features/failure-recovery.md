# failure-recovery

Failure and recovery checks keep Draft closed, reject a missing AC, and keep `not-run` from becoming `verified`.

## Sub-features

- failure-recovery: the installed skill still forbids self-approval, a spec without `AC-NNN` stays incomplete, and a `not-run` report stays `unverified`

## How to get to it (user POV)

- If approval, ACs, or verification results are missing, `/sdd` stops instead of marking Done.

## Driving it with drive.mjs

Preconditions: the sample project already has `/sdd` installed in the host layouts.

- Run `node .cursor/skills/verify-sdd/drive.mjs failure-recovery` and observe `ok failure-recovery`.

## Gotchas

- Exploratory findings stay candidates until reproduced and automated.
- Do not weaken the journey to make it pass.
