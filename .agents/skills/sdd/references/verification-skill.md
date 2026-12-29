# Verification skill

Create or maintain a project-local skill that drives the real app the way a user does. This note is compatible with pstack `create-verification-skill` and `maintain-verification-skill`. Formal models use [formal-verification.md](formal-verification.md).

## Locate

Find `verify-*` skills by location and structure, not by a custom folder:

- `.cursor/skills/verify-<app>/`
- `.claude/skills/verify-<app>/`
- `.agents/skills/verify-<app>/`
- `.github/skills/verify-<app>/`

Keep a candidate when `SKILL.md` has Launch and Drive sections and a `features/` directory. Never write a custom `sdd/skills/` folder. Never write a wrapper that only links elsewhere. Hosts discover the skill at the host-standard path.

Several candidates: ask which one. None: create one.

## Create

Interview the repo, not the user, for surface, launch, drive, observe, and isolate. Write `verify-<app>/` at each host-standard path the project uses:

- `SKILL.md` with frontmatter `name: verify-<app>` and sections `Launch`, `Doctor`, `Drive`, `Evidence`, `Cleanup`, `Helpers`
- `features/README.md` plus one file per user-facing feature, each with H2s `Sub-features`, `How to get to it (user POV)`, `Driving it with <harness>`, `Gotchas`

Launch must reach a usable state. Doctor is one read-only health check. Drive uses real selectors or commands from the repo. Evidence survives Cleanup. Cleanup never kills by process name and never deletes evidence. Helpers show the invocation.

The skill says `DRAFT` until it has been run end-to-end once and the evidence survives cleanup. A skill that was never executed is a draft, not a deliverable.

## Maintain

Locate the skill by the same host paths and by the Launch / Drive / `features/` structure. Edit only that skill directory. Outcomes: clean, changed, or blocked.
