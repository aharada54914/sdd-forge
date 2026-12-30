# Verification skill

Create or maintain a project-local skill that drives the real app the way a user does. This note is compatible with pstack `create-verification-skill` and `maintain-verification-skill`. Formal models use [formal-verification.md](formal-verification.md).

## Locate

Find `verify` or `verify-*` skills by location and structure, not by a custom folder:

- `.cursor/skills/verify/` or `.cursor/skills/verify-<app>/`
- `.claude/skills/verify/` or `.claude/skills/verify-<app>/`
- `.agents/skills/verify/` or `.agents/skills/verify-<app>/` (Codex and Antigravity)
- `.github/skills/verify/` or `.github/skills/verify-<app>/`

Keep a candidate when `SKILL.md` has `Launch` and `Drive` sections and a `features/` directory. Reuse an existing `verify/` when it is the sole logical candidate. Treat byte-identical host copies as one logical skill rather than competing candidates. Never write a custom `sdd/skills/` folder. Never write a wrapper that only links elsewhere. Hosts discover the skill at the host-standard path.

Several distinct candidates: ask which one. None: create one only when authorized.
For inspection alone, report the absence without creating or running anything.
Apply the [shared discovery rules](project-verification.md) to all related files.

## Create

Interview the repo, not the user, for surface, launch, drive, observe, and isolate. Write `verify/` (or `verify-<app>/`) at each host-standard path the project uses:

- `SKILL.md` with frontmatter (`name: verify` or `name: verify-<app>`), an explicit status line (`Status: DRAFT` or `Status: VERIFIED`), and sections `Launch`, `Doctor`, `Drive`, `Evidence`, `Cleanup`, `Helpers`
- `features/README.md` plus feature files (grouped into `smoke`, `journey`, and `failure-recovery`, or one file per user-facing feature mapped into those buckets), each with H2s `Sub-features`, `How to get to it (user POV)`, `Driving it with <harness>`, `Gotchas`

Launch must reach a usable state. Doctor is one read-only health check. Drive uses real selectors or commands from the repo. Evidence survives Cleanup. Cleanup never kills by process name and never deletes evidence. Helpers show the invocation.

Keep `Status: DRAFT` until the skill has been run end-to-end once and evidence with command, exit status, commit, and pass/fail counts survives cleanup; only then set `Status: VERIFIED`. A skill that was never executed is a draft, not a deliverable.

## Maintain

Locate the skill by the same host paths and by the `Launch` / `Drive` / `features/` structure. Exercise every mapped feature at least once and record any unrun feature as `not-run` with a reason. Never edit product code or weaken tests to make a run pass; report product bugs instead. Sync skill edits across every host copy the repository maintains. Outcomes:

- `clean` — every mapped feature passed with no skill edits needed
- `changed` — skill updated to match real behavior and re-verified
- `blocked` — environment or a product bug prevented verification
