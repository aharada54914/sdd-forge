# Updating v3 CI without dropping a required check

The Ubuntu job runs all top-level Node suites once. Four legacy check names forward that result. They provide no Windows or macOS coverage. Keep v2's supported runtime tests until their replacements have been assessed separately. The JSON ruleset in this repository is a target template. It cannot show live protection or authorize changing it.

## Local checks

Use Git 2.38+, Node 26.13.0 and Python 3 with PyYAML 6.0.3 in a virtual environment for maintenance. None is added to the distributed Markdown skill.

```sh
python3 -m venv /tmp/sdd-ci-tools
. /tmp/sdd-ci-tools/bin/activate
python -m pip install --only-binary=:all: PyYAML==6.0.3
node --test tests/*.test.mjs
node scripts/sync-ssot.mjs --check
```

On the Ubuntu runner, the reporter requires a native Node summary with at least one passed test and no skipped or failed tests for every suite, on the event revision. It logs the revision and per-file results. It does not trust totals printed by the tests.

## Base policy

The read-only `pull_request_target` job checks out the event's base revision, fetches the public PR head as Git objects, checks its identity and computes the merged tree without checking out or running PR files. A conflict requires a refreshed candidate. The policy reads approvals from the trusted base.

- Add a new suite in a new file. Existing tests, CI scripts, workflows, rulesets and model changes need prior independent review because a diff cannot establish that equivalent coverage remains.
- For an existing protection change, first merge the reviewed scope in `.github/approved-ci-changes.json`. Key it by path, with `from` and `to` Git blob IDs, `reason` and `replacement` evidence. Use 40 zeros for an absent side. Obtain IDs with `git rev-parse REV:path`. Keep the approval separate from the change and remove spent entries. An approval does not override workflow structure checks.
- For removal of a Node suite, use the existing `sdd/approved-test-retirements.json` procedure instead. First merge an independently reviewed retirement with the current blob, rationale, replacement, approver, negative parity and target list. Remove the target files with the test.
- To replay in a disposable clone checked out at the trusted base, fetch the PR head without switching to it. Run `python3 -I .github/scripts/ci-policy.py BASE_SHA HEAD_SHA` with full commit IDs.

## Owner cutover

1. Read `GET /repos/aharada54914/sdd-forge/rules/branches/main` and the individual rulesets. Save the active names, integration IDs, review, bypass and history settings for rollback. Check the stacked PR base and the final main candidate separately.
2. Keep live checks during bootstrap. Independently inspect the initial policy PR because its base cannot yet run the new workflow. After it lands on the trusted branch, verify all current and proposed checks on a new PR. Confirm `CI base policy` is reported on the expected PR revision. Do not require it until attribution has been proven. Test disabled commands and missing suites on a disposable branch.
3. Only with administrator approval, require `ubuntu-node-test`, `Lightweight git-diff check` and `CI base policy` from the expected integration before removing old names. Retain strict updates, human review and history protection. Check a second PR after the base advances. Confirm the integrated tree matches the tested candidate. Stop distribution if it differs.
4. If a signal is missing, stop the transition. Keep or restore the last working jobs and required names through the normal authorized process. Never merge through a bypass. Retire compatibility jobs only after a separately reviewed policy update and a successful cutover.

The template pins integration 15368 (GitHub Actions on github.com). A
`pull_request_target` run uses the base revision. Success there alone does
not prove that GitHub attaches its check to the candidate. Before any live
cutover, look up the check runs on the exact candidate SHA and inspect the
workflow identity, application ID, run link and conclusion. If only the
base has this check, keep the current protections and do not apply this
template. Investigate a separately approved candidate reporting mechanism
before reconsidering the switch.
