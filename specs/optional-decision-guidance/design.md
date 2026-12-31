# Design

Put the optional mapping in the entry point. Use the identifier already shown by the host so project-local and plugin installations both work. Avoid an installation probe, an additional reference read or a required dependency.

## Impact and Verification Scope

Check routing with blinded requests and compare installed, partial and absent inventories. Verify copy parity and the current Ubuntu suite. The advisory plugin and release workflows are out of scope.

## Spec Amendments

None.
