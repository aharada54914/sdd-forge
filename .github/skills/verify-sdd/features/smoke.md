# smoke

Smoke installs `/sdd` into a sample project's host skill directories and checks the copies.

## Sub-features

- smoke: copy `skills/sdd/` into the four host layouts and confirm `SKILL.md` plus `references/workflow.md` are present and identical

## How to get to it (user POV)

- Copy or install this repository as a plugin, then open `/sdd` from the host skill directory.

## Driving it with drive.mjs

Preconditions: Node and a checkout of this repository.

- Run `node .cursor/skills/verify-sdd/drive.mjs smoke` and observe `ok smoke`.

## Gotchas

- A generated draft is unverified until this check has been driven once.
- Do not weaken the check to make it pass.
