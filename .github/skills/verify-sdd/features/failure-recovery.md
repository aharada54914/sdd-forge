# failure-recovery

Failure and recovery checks for the `/sdd` plugin: manifest/copy drift, broken links, symlinks, reversed workflow/test-design rules, missing features, and missing or empty evidence records.

## Sub-features

- failure-recovery: fail-closed fixture tests reject manifest version drift, host copy drift, broken links, symlinks, reversed rules, missing feature buckets, and `Status: VERIFIED` without valid evidence

## How to get to it (user POV)

- From the repository root, run the documented Node test commands that include fail-closed fixture cases.

## Driving it with node --test

Preconditions: Node and a checkout of this repository.

- Run `node --test tests/sdd-distribution.test.mjs tests/sdd-workflow.test.mjs tests/verification-skill-structure.test.mjs tests/test-design-structure.test.mjs tests/test-design-langs.test.mjs` and observe that every fail-closed fixture passes and cleans up its temp directory.

## Gotchas

- Exploratory findings stay candidates until reproduced and automated.
- Do not weaken the journey to make it pass.
