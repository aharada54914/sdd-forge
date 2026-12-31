# Verification

Prove the claimed behavior against the real artifact. Distinguish `not-run` from `failed`.

1. Re-read the task `Done When` lines and the cited `AC-NNN` items.
2. Choose test layers by where a break hurts most.
3. Run the project's own tests and checks for the change.
4. Confirm REQ / AC / Done When still trace.
5. Report evidence per AC: command, status (`passed`, `failed`, or `not-run`), output summary, and any remaining `OQ-NNN`. Keep `not-run` distinct from `failed`. A `not-run` check is not a pass.
6. End the report with `verified`, `unverified` (with the reason), or `out of scope`. `verified` means the required ACs passed. `unverified` means a required check is `failed` or `not-run`. `out of scope` means the item was listed as not checked this time. Do not treat `not-run` as `failed`, as a pass, or as `verified`.
7. Leave the Done decision to independent verification. Do not self-approve. Independent review is a separate session or context from the implementation. Same-session self-review does not count. A different model is optional, not required. The reviewer looks at the ACs and execution results, not the implementer's explanation, and checks for omissions such as missing ACs or journeys, not just errors. Run exactly one independent review.

Same-session agent-written tests are supporting evidence only. Combine them with an AC-derived observation or the independent review. Do not treat same-session agent-written tests as sole evidence. If a test was rewritten to match the implementation, report that rewrite.

When the same surface will be driven again, create or maintain a project verification skill with [verification-skill.md](verification-skill.md). For model checkers and provers, use [formal-verification.md](formal-verification.md).

Language notes:

- [TypeScript](languages/typescript.md)
- [Web](languages/web.md)
- [Python](languages/python.md)
- [Go](languages/go.md)
- [Rust](languages/rust.md)
- [JVM](languages/jvm.md)
- [.NET](languages/dotnet.md)
- [PHP](languages/php.md)
- [Ruby](languages/ruby.md)
- [Swift](languages/swift.md)
- [C / C++](languages/cpp.md)
- [SQL](languages/sql.md)
- [Scripts](languages/scripts.md)

## Layer selection

Choose the layer by where a break hurts most. The same split applies to CLI, public API, library, and UI work.

- User-facing entries: protect with smoke checks and the core user journeys.
- Contracts behind those entries: protect with integration tests.
- Pure logic: protect with boundary cases.

Split a verification skill `features/` map into `smoke` (entry availability and consistency checks), `journey` (AC-derived user flows), and `failure-recovery` (fail-closed error paths, drift detection, and recovery checks).

## Journey coverage

Derive user journeys from the ACs. Report coverage as `reached / target` and list unreached journeys separately. If the denominator is unknown, report the gap and do not output a percentage.

## Exploratory findings

Findings from exploratory testing stay candidates until reproduced and automated. Do not count a candidate as proof.

## Past defects

When recording recurring past defects, use one consistent shape: symptom, trigger condition, root-cause location, fix, and recurrence prevention. Do not auto-update a defect ledger. A human decides whether a recorded defect becomes a test or rule.

## History proposals

When proposing tests or rules from history:

- Base them on diffs of human fix commits, not review comments alone.
- Exclude mistakes static analysis already catches.
- Keep one proposal per commit so a rejected proposal can be dropped with `git revert`.
- Run the same reference case (same input and preconditions) before and after the proposal, and classify the diff as an intended fix, a regression, or rewording.
- Adoption is decided by a human.
