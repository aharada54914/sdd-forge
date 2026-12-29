# CI deploy approval

Keep cloud write credentials out of pull-request jobs. An agent that can edit a workflow can run that workflow.

1. Implement IaC in a pull request.
2. Run syntax and static checks without cloud write credentials.
3. Have a human review the diff.
4. Apply only from a protected environment job that waits for human approval.

A local plan is not deployment acceptance. See [least-privilege.md](least-privilege.md) and [skills/sdd/references/cloud.md](../../skills/sdd/references/cloud.md).
