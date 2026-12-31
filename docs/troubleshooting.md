# Troubleshooting

## `/sdd` does not start implementation

A task stays blocked until a human writes `Approval: Approved` in `tasks.md`. Agents never self-approve.

## Verification is incomplete

Record `not-run` when a check did not execute. Do not treat `not-run` as a pass. Re-run `node --test tests/*.test.mjs` for this repository.

## Host cannot find `/sdd`

Confirm the host skill directory from [skills/sdd/references/hosts.md](../skills/sdd/references/hosts.md). Keep every host copy byte-identical to `skills/sdd/`.

## Old v2 commands

`/sdd-bootstrap:bootstrap` and `/sdd-ship:ship` are retired. Use `/sdd`.
