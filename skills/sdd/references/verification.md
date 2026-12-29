# Verification

Prove the claimed behavior against the real artifact. Distinguish `not-run` from `failed`.

1. Re-read the task `Done When` lines and the cited `AC-NNN` items.
2. Choose test layers by where a break hurts most.
3. Run the project's own tests and checks for the change.
4. Confirm REQ / AC / Done When still trace.
5. Report evidence per AC: command, status (`passed`, `failed`, or `not-run`), output summary, and any remaining `OQ-NNN`.
6. Leave the Done decision to independent verification. Do not self-approve.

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

## History proposals

When proposing tests or rules from history:

- Base them on diffs of human fix commits, not review comments alone.
- Exclude mistakes static analysis already catches.
- Keep one proposal per commit so a rejected proposal can be dropped with `git revert`.
- Run the same reference case (same input and preconditions) before and after the proposal, and classify the diff as an intended fix, a regression, or rewording.
- Adoption is decided by a human.
