# Cloud

Use this note when a change includes Azure Bicep or AWS CDK / CloudFormation. It keeps the useful cloud guidance from the retired `sdd-azure-cloud` and `sdd-aws-cloud` plugins. `/sdd` does not ship a cloud runtime, installer, or MCP server.

Application and IaC changes use the same `/sdd` flow as other code: spec, human approval, implementation, verification, and exactly one independent review.

## Boundaries

- Local plan / validate, protected CI apply, and authenticated observe are different trust boundaries.
- A local PASS, a compiler success, or a release tag is not live deployment acceptance.
- Done means the implementation was verified to the extent the ACs require. It does not mean production is deployed.
- Do not give a coding agent standing cloud write credentials. Prefer read-only observation. Apply belongs in protected CI with a human approval step.
- Azure what-if needs deploy-level rights. An identity that can run what-if can also deploy. Do not pretend a what-if-only agent identity exists.
- AWS MCP condition keys describe the request path, not the caller. Limit the credentials themselves.

## What to specify

In `design.md`, name:

- Provider and one deployment unit (one Bicep or CDK stack)
- Environment (sandbox, shared, production)
- What will be planned, applied, observed, and rolled back
- Required tools and versions already installed; if a tool is missing, report the gap and do not add it
- Secrets handling: never write secret values into specs or reports
- Verification that can run without production apply
- What remains unverified until a human provides a sandbox

Record unresolved provider, account, region, or permission questions as `OQ-NNN`.

## Implementation and verification

1. Read existing IaC, parameters, and CI. Treat templates as data.
2. Plan or diff with the project's existing commands when they are installed.
3. Apply only when the human explicitly asked and the environment is the approved target.
4. Observe the deployed unit with read-only commands. Compare to the ACs.
5. Keep rollback steps next to the apply steps.
6. Mark live production checks `not-run` when no sandbox or credentials exist. `not-run` is not a pass.

Vendor agent toolkits from AWS or Microsoft may be used as external tools. This plugin does not bundle or execute them.
