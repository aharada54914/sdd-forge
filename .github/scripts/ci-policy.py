"""Check a local workflow or inspect an untrusted Git tree using the base policy."""
import json
from pathlib import Path
import re
import subprocess
import sys

import yaml


class WorkflowLoader(yaml.BaseLoader):
    # Preserve 'on' as a key. GitHub Actions uses YAML 1.2.
    def construct_mapping(self, node, deep=False):
        mapping = super().construct_mapping(node, deep)
        if len(mapping) != len(node.value):
            raise ValueError("duplicate YAML key")
        return mapping


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_workflow(read, filename, event, ids):
    workflow = yaml.load(read('.github/workflows/' + filename), Loader=WorkflowLoader)
    require(workflow['on'][event]['branches'] == ['main', 'cursor/**'], filename + ' trigger')
    require(workflow['permissions'] == {'contents': 'read'}, filename + ' permissions')
    require(not {'defaults', 'env'} & workflow.keys(), filename + ' execution overrides')
    jobs = workflow['jobs']
    require(set(jobs) == set(ids), filename + ' expected jobs')
    for key, job in jobs.items():
        require(job['runs-on'] == 'ubuntu-latest', key + ' runner')
        allowed = {'name', 'runs-on', 'timeout-minutes', 'steps'}
        if key == 'legacy-checks':
            allowed.update({'strategy', 'if', 'needs'})
        require(job.keys() <= allowed, key + ' execution overrides')
        for step in job['steps']:
            require(not {'if', 'continue-on-error', 'working-directory'} & step.keys(), key + ' conditional step')
            require(step.get('shell', 'bash') == 'bash', key + ' shell')
    return jobs


def check_policy(read):
    build = check_workflow(read, 'test.yml', 'pull_request', ['ubuntu-node-test', 'legacy-checks'])
    test = build['ubuntu-node-test']
    require(test['name'] == 'ubuntu-node-test', 'missing ubuntu-node-test check')
    steps = test['steps']
    require(steps[0]['uses'].startswith('actions/checkout@')
            and steps[0]['with'] == {'persist-credentials': 'false'}, 'checkout must use event candidate')
    run = steps[-1]
    require(run['run'] == 'node --test tests/*.test.mjs'
            and run['env'] == {'NODE_OPTIONS': '--test-reporter=./.github/scripts/ci-reporter.mjs'},
            'expected checked test command and reporter')
    legacy = build['legacy-checks']
    names = ['test (ubuntu-latest)', 'test (macos-latest)', 'test (windows-latest)', 'required-checks']
    require(legacy['needs'] == 'ubuntu-node-test' and legacy['if'] == 'always()'
            and legacy['strategy'] == {'fail-fast': 'false', 'matrix': {'check': names}}
            and legacy['name'] == '${{ matrix.check }}'
            and legacy['steps'] == [{'run': 'test "${{ needs.ubuntu-node-test.result }}" = success'}],
            'legacy names must report the Ubuntu result')

    guards = check_workflow(read, 'sdd-guardrails.yml', 'pull_request',
                            ['lightweight-git-diff', 'legacy-guardrails-and-spec-drift'])
    for key, job in guards.items():
        require('git diff --check "origin/${GITHUB_BASE_REF}...HEAD"' in
                [line.strip() for line in job['steps'][-1]['run'].splitlines()], key + ' diff check')
    require(guards['lightweight-git-diff']['name'] == 'Lightweight git-diff check', 'diff check name')
    require(guards['legacy-guardrails-and-spec-drift']['name'] == 'Lightweight Guardrails & Spec Drift Check',
            'legacy guard name')
    base = check_workflow(read, 'ci-base-policy.yml', 'pull_request_target', ['check'])['check']
    require(base['name'] == 'CI base policy' and base['steps'][0]['with']['ref'] ==
            '${{ github.event.pull_request.base.sha }}', 'base checkout')
    require(base['steps'][-1]['run'].strip().endswith(
        '"$RUNNER_TEMP/ci-tools/bin/python" -I .github/scripts/ci-policy.py "$BASE_SHA" "$HEAD_SHA"'),
        'base policy invocation')


def git(*args):
    return subprocess.check_output(['git', *args])


def check_candidate(base, head):
    for ref in (base, head):
        require(re.fullmatch('[a-f0-9]{40}', ref), 'expected full commit')
    require(git('rev-parse', 'HEAD').decode().strip() == base, 'stale base checkout')
    tree = git('merge-tree', '--write-tree', base, head).decode().strip()
    approvals = Path('.github/approved-ci-changes.json')
    approved = json.loads(approvals.read_text()) if approvals.exists() else {}
    changes = git('diff', '--no-renames', '--no-abbrev', '--raw', '-z', base, tree).decode().split('\0')
    for entry, path in zip(changes[::2], changes[1::2]):
        _, mode, old, new, status = entry.split()
        if path.startswith('tests/') and path.endswith('.test.mjs'):
            if status == 'D':
                ledger = json.loads(git('show', base + ':sdd/approved-test-retirements.json'))
                retirement = next((r for r in ledger['retirements'] if r.get('test_path') == path), {})
                targets = retirement.get('requires_deleted')
                require(retirement.get('git_blob_sha') == old and retirement.get('negative_parity_verified') is True
                        and all(retirement.get(key) for key in ['approved_by', 'reason', 'replaced_by_or_retired_feature'])
                        and isinstance(targets, list) and targets
                        and not git('ls-tree', tree, '--', *targets), f'unapproved test retirement {path!r}')
                continue
            require(mode in ('100644', '100755'), 'test file must be a regular file')
        if not (path.startswith(('.github/workflows/', '.github/scripts/', '.github/rulesets/'))
                or path.startswith('tests/') and status != 'A'
                or path.endswith(('.tla', '.cfg'))):
            continue
        change = approved.get(path, {})
        require(mode in ('100644', '100755', '000000') and change.get('from') == old
                and change.get('to') == new and change.get('reason') and change.get('replacement'),
                f'no matching prior base approval for {path!r}')
    check_policy(lambda path: git('show', tree + ':' + path))


if __name__ == '__main__':
    if len(sys.argv) == 1:
        check_policy(lambda path: Path(path).read_bytes())
    else:
        check_candidate(*sys.argv[1:])
