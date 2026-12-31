# plugin.distribution

Maintainer checks for the `/sdd` Markdown plugin distribution.

## Sub-features

- plugin.distribution: manifests share one name and version, SKILL.md links resolve, host copies stay identical

## How to get to it (user POV)

- From the repository root, run the documented Node test command.

## Driving it with node --test

Preconditions: Node and a checkout of this repository.

- Run `node --test tests/sdd-distribution.test.mjs` and observe the pass count and exit status.

## Gotchas

- A generated draft is unverified until this journey has been driven once.
- Do not weaken the journey to make it pass.
