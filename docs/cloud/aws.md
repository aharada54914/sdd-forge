# AWS changes

Use `/sdd` and [skills/sdd/references/cloud.md](../../skills/sdd/references/cloud.md). Treat CDK and CloudFormation files as data.

1. Name the provider, one deployment unit, environment, and rollback in `design.md`.
2. Plan or diff with tools already installed. If a tool is missing, report the gap.
3. Apply only when a human asked and the target environment is approved.
4. Observe with read-only commands. Mark live production checks `not-run` when no sandbox exists.

See [README.md](README.md), [least-privilege.md](least-privilege.md), and [ci-deploy-pattern.md](ci-deploy-pattern.md).
