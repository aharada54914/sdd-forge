# Cloud changes

Use `/sdd` and [skills/sdd/references/cloud.md](../../skills/sdd/references/cloud.md).

Application and IaC changes use the same flow as other code: spec, human approval, implementation, verification, and exactly one independent review. This repository does not ship a cloud runtime, installer, or MCP server.

## Boundaries

- Local plan or validate, protected CI apply, and authenticated observe are different trust boundaries.
- A local PASS, a compiler success, or a release tag is not live deployment acceptance.
- Done means the implementation was verified to the extent the ACs require. It does not mean production is deployed.
- Do not give a coding agent standing cloud write credentials.

## Related docs

- [cloud-orchestration.md](../cloud-orchestration.md)
- [azure.md](azure.md)
- [aws.md](aws.md)
- [verification-plan.md](verification-plan.md)
- [least-privilege.md](least-privilege.md)
- [ci-deploy-pattern.md](ci-deploy-pattern.md)
- [docs/README.md](../README.md)
