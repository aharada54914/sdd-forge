# Limit cloud credentials

Do not give a coding agent standing cloud write credentials. Prefer read-only observation. Apply belongs in protected CI with a human approval step.

Azure what-if needs deploy-level rights. An identity that can run what-if can also deploy.

AWS MCP condition keys describe the request path, not the caller. Limit the credentials themselves.

See [skills/sdd/references/cloud.md](../../skills/sdd/references/cloud.md) and [ci-deploy-pattern.md](ci-deploy-pattern.md).
