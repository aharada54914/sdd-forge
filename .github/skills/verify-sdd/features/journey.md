# journey

User-journey checks derived from the `/sdd` acceptance criteria: write a spec, keep human-only approval, and verify against ACs.

## Sub-features

- journey: workflow.md and spec.md name REQ, AC, OQ, Spec Amendments, and human-only approval

## How to get to it (user POV)

- From the repository root, run the documented Node test command.

## Driving it with node --test

Preconditions: Node and a checkout of this repository.

- Run `node --test tests/sdd-workflow.test.mjs` and observe the pass count and exit status.

## Gotchas

- not-run is distinct from failed.
- Report journey coverage as `reached / target`. If the denominator is unknown, do not output a percentage.
