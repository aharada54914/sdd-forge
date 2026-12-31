# smoke

Smoke checks that the `/sdd` plugin distribution and common test-design references are present and consistent across all hosts.

## Sub-features

- smoke: manifests share one name and version, SKILL.md and reference links resolve, host copies stay identical, and common test-design rules are present

## How to get to it (user POV)

- From the repository root, run the documented Node test command.

## Driving it with node --test

Preconditions: Node and a checkout of this repository.

- Run `node --test tests/sdd-distribution.test.mjs tests/test-design-structure.test.mjs tests/test-design-langs.test.mjs` and observe the pass count and exit status.

## Gotchas

- A generated draft is unverified until this check has been driven once.
- Do not weaken the check to make it pass.
