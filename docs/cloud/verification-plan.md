# IaC verification plan

When a task changes Bicep, CDK, or CloudFormation, write the checks into the task `Done When` lines.

- Name the command, the expected observation, and whether the check needs credentials.
- Use tools already installed. If a tool is missing, record `not-run` and the gap.
- A local validate or plan is not live deployment acceptance.
- `/sdd` does not run cloud apply. See [skills/sdd/references/cloud.md](../../skills/sdd/references/cloud.md).
