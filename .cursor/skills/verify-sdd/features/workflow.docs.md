# workflow.docs

Maintainer checks for the lighter `/sdd` workflow and spec references.

## Sub-features

- workflow.docs: workflow.md and spec.md name REQ, AC, OQ, Spec Amendments, and human-only approval

## How to get to it (user POV)

- From the repository root, run the documented Node test command.

## Driving it with node --test

Preconditions: Node and a checkout of this repository.

- Run `node --test tests/sdd-workflow.test.mjs` and observe the pass count and exit status.

## Gotchas

- not-run is distinct from failed.
- Do not weaken the journey to make it pass.
