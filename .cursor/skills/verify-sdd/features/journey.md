# journey

Workflow documentation structure checks derived from the `/sdd` acceptance criteria: write a spec, keep human-only approval, and verify against ACs.

## Sub-features

- journey: `workflow.md`, `spec.md`, and `SKILL.md` state REQ/AC/OQ, Spec Amendments with re-approval, human-only approval, `not-run` vs `failed`, and single independent review without contradictions

## How to get to it (user POV)

- From the repository root, run the documented Node test command.

## Driving it with node --test

Preconditions: Node and a checkout of this repository.

- Run `node --test tests/sdd-workflow.test.mjs` and observe the pass count and exit status.

## Gotchas

- This suite verifies Markdown structure and rule invariants; live interactive journeys inside each AI host remain `not-run` until exercised in that host.
- `not-run` is distinct from `failed`.
- Report journey coverage as `reached / target`. If the denominator is unknown, do not output a percentage.
