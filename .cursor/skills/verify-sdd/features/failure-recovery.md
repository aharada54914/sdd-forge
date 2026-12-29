# failure-recovery

Failure and recovery checks for the `/sdd` plugin: missing files, drifted host copies, and unverified drafts.

## Sub-features

- failure-recovery: distribution and structure tests fail closed when a host copy drifts or a required reference is missing

## How to get to it (user POV)

- From the repository root, run the documented Node test commands that include fail-closed cases.

## Driving it with node --test

Preconditions: Node and a checkout of this repository.

- Run `node --test tests/sdd-distribution.test.mjs tests/verification-skill-structure.test.mjs` and observe that drift and missing-file cases fail closed.

## Gotchas

- Exploratory findings stay candidates until reproduced and automated.
- Do not weaken the journey to make it pass.
