# Verification

Verification shows that a change works. A document, an agent's confidence, or a command without its required assertions is not evidence.

## Source of truth

CI is the source of truth. The Ubuntu job runs:

```sh
node --test tests/*.test.mjs
```

Local iteration uses the same command. Record each AC as `passed`, `failed`, or `not-run`. `not-run` is distinct from `failed`.

Project verification skills follow [skills/sdd/references/verification.md](../skills/sdd/references/verification.md).

## What this repository does not require

- Hash-sealed evidence bundles
- Signed verification contracts
- Multi-OS installer matrices
- A catalog file as the list of required suites
