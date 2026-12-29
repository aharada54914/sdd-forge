# Contributor workflow detail

The current flow is `/sdd`. See [../workflow-guide.md](../workflow-guide.md).

1. Write the spec under `specs/<feature>/`.
2. Wait for a human `Approval: Approved`.
3. Implement one approved task.
4. Verify ACs.
5. Run exactly one independent review.
6. Mark Done only from verification results.

There are no hook guards, hash baselines, or multi-stage review loops in the current procedure.
