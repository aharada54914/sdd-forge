# Formal verification skill

A test checks cases someone wrote. Formal verification checks every case in a stated scope. Use this when ordering, retries, parsers, or invariants matter more than another unit test. Pair the model with a run of the real code.

Empirical driving uses [verification-skill.md](verification-skill.md).

## Locate

Find a project skill that runs a model checker, a prover, or another verifier against named code. There is no required folder name. Search the host skill folders in [hosts.md](hosts.md).

## Create

Choose the target from the code. Prefer TLA+ for ordering questions. Prefer a code-level verifier when the property is about the implementation.

Write a project-local skill under a host skill folder from [hosts.md](hosts.md), with:

- frontmatter
- the property in one sentence
- the run command
- the mapping between target code and the model (files, functions, and model names)
- the commit checked
- bounds and assumptions

Record the mapping and the commit checked. Do not sha256-pin source files. A later reader re-runs the checker against the named commit and mapping.

Prove the skill on a scratch change that breaks the property, then revert. A skill that was never run is a draft, not a deliverable.

## Maintain

Re-run the checker after covered code changes. Classify a failure as drift or a product bug. Move the recorded commit only after the model still describes the code.
