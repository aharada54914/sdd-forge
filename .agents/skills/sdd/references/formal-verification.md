# Formal verification skill

A test checks cases someone wrote. Formal verification checks every case in a stated scope. Use this when ordering, retries, parsers, or invariants matter more than another unit test. Pair the model with a run of the real code.

Empirical driving uses [verification-skill.md](verification-skill.md).

Follow the [evidence rules](project-verification.md) for mapped targets,
counterexamples, Lean proofs and missing tools.

## Locate

Find a project skill that runs a model checker, a prover, or another verifier against named code. There is no required folder name, and do not use the `verify-` prefix reserved for empirical verification skills. Search the host skill folders in [hosts.md](hosts.md).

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

Prove the skill on a scratch change that breaks the property (confirming the checker catches the violation), revert the scratch change, and re-run to confirm it passes again. Never weaken the property or model to make a failing check pass. A skill that was never run is a draft, not a deliverable.

## Maintain

1. Diff the covered code since the recorded commit and track moved or split functions.
2. Re-map any changed target code to the model and compare checker results before and after updating the model.
3. Re-run the checker; reproduce any counterexample against the real code and classify it as model drift or a product bug.
4. Re-prove detection after a non-trivial model update, and never weaken the property to hide a product bug.
5. Advance the recorded commit only after the model accurately describes the code and passes; never advance the recorded commit when `blocked`.
