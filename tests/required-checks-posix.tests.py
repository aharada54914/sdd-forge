#!/usr/bin/env python3
"""Validate parsed workflow contracts and execute its actual failure boundaries."""
import copy
import importlib.util
import json
import os
import pathlib
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('workflow_contract', ROOT / 'tests/verification-workflow.py')
WF = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(WF)
WORKFLOW = pathlib.Path(sys.argv.pop(1)) if len(sys.argv) > 1 else ROOT / '.github/workflows/test.yml'
REQUIRED = (
    'test', 'test-windows-heavy', 'installers', 'loops-routing', 'version-gates',
    'version-gates-windows-bump', 'version-gates-windows-lanes', 'mcp-tests',
    'local-env-mcp-tests', 'ci-mcp-tests', 'cli-hook-enforcement',
    'posix-regression', 'posix-unwired-sharded', 'a9-advisory-inputs', 'a9-advisory',
    'coding-standards', 'windows-powershell',
    'sql-contract', 'sql-postgres', 'sql-mysql', 'sql-tsql',
)


def unconditional(step):
    return WF.enabled(step.get('if'), {}, None) and step.get('continue-on-error', False) is False


class RequiredChecksTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WF.load_workflow(WORKFLOW)
        cls.catalog = json.loads((ROOT / 'tests/verification-catalog.json').read_text())
        cls.job = cls.workflow['jobs']['required-checks']
        cls.needs = cls.job.get('needs', [])
        if isinstance(cls.needs, str):
            cls.needs = [cls.needs]
        bodies = [step['run'] for step in cls.job.get('steps', []) if isinstance(step.get('run'), str)]
        if WF.verifier_job(cls.workflow) is not True or len(bodies) != 4:
            raise ValueError('expected exact prepared verifier caller')
        cls.body = bodies[-1]

    def consumers(self, job_name, suite):
        job = self.workflow['jobs'][job_name]
        return [step for step in job['steps']
                if suite in WF.step_suites(step, self.catalog, {}, step.get('shell', 'bash'))]

    def test_dependencies_and_always(self):
        self.assertEqual(len(self.needs), len(set(self.needs)))
        self.assertTrue(set(REQUIRED).issubset(self.needs))
        self.assertTrue(set(self.needs).issubset(self.workflow['jobs']))
        self.assertIn(self.job.get('if'), ('always()', '${{ always() }}'))
        self.assertIs(self.job.get('continue-on-error', False), False)
        step = self.job['steps'][-1]
        self.assertTrue(unconditional(step))
        self.assertEqual(step.get('shell', 'bash'), 'bash')

    def test_sql_databases_run_once_per_engine_with_bound_receipts(self):
        obligations = WF.plan_obligations(self.workflow, self.catalog)
        for engine in ('postgres', 'mysql', 'tsql'):
            suite = f'tests/sql-development-{engine}.tests.py'
            matching = [row for row in obligations if suite in row['suites']]
            with self.subTest(engine=engine):
                self.assertEqual(len(matching), 1)
                self.assertEqual(matching[0]['job'], f'sql-{engine}')
                self.assertEqual(matching[0]['runner'], 'ubuntu-latest')
                self.assertIs(matching[0]['receipt_required'], True)
                self.assertIn(matching[0]['job'], self.needs)

    def test_native_matrix_can_cancel_but_required_verifier_always_runs(self):
        job = self.workflow['jobs']['test']
        self.assertEqual(job.get('if'), '${{ !cancelled() }}')
        self.assertEqual(job.get('needs'), ['ci-plan'])
        self.assertEqual(self.job.get('if'), 'always()')
        self.assertIs(job.get('continue-on-error', False), False)

    def test_windows_powershell_engines_are_explicit_required_and_recorded(self):
        job = self.workflow['jobs']['windows-powershell']
        self.assertEqual(job['runs-on'], 'windows-2022')
        self.assertIs(job['strategy']['fail-fast'], False)
        self.assertEqual(WF.matrix_rows(job), [
            {'version': '5.1', 'executable': 'powershell', 'profile': 'ci-windows-powershell51'},
            {'version': '7.6', 'executable': 'pwsh', 'profile': 'ci-windows-powershell7'},
        ])
        self.assertTrue(unconditional(job))
        self.assertEqual(self.catalog['profiles']['ci-windows-powershell51'], [
            'tests/windows-powershell.tests.ps1', 'tests/evidence-generation-boundary.tests.ps1'])
        self.assertEqual(self.catalog['profiles']['ci-windows-powershell7'], ['tests/windows-powershell.tests.ps1'])
        for row in WF.matrix_rows(job):
            profile = self.catalog['profiles'][row['profile']]
            consumers = [step for step in job['steps']
                         if set(profile) == WF.step_suites(step, self.catalog, row, step.get('shell', 'bash'))]
            self.assertEqual(len(consumers), 1)
            self.assertTrue(unconditional(consumers[0]))
            self.assertEqual(consumers[0]['shell'], 'cmd')
            command = WF.expand_matrix(consumers[0]['run'], row)
            self.assertIn('--powershell ' + row['executable'] + ' ', command)
        self.assertEqual(job['env']['SDD_EXPECTED_POWERSHELL'], '${{ matrix.version }}')
        uploads = [step for step in job['steps'] if step.get('uses', '').startswith('actions/upload-artifact@')
                   and step.get('with', {}).get('name') == 'windows-powershell-${{ matrix.version }}']
        self.assertEqual(len(uploads), 1)
        self.assertEqual(uploads[0]['if'], 'always()')
        self.assertEqual(uploads[0]['with']['if-no-files-found'], 'error')
        self.assertIn('powershell-runtime.json', uploads[0]['with']['path'])
        self.assertIn('powershell-verification.json', uploads[0]['with']['path'])

    def test_previously_missing_suites_have_unconditional_steps(self):
        suites = (
            'tests/guard-dispatch-fallback.tests.sh',
            'tests/guard-negative-corpus.tests.sh',
            'tests/deterministic-lane-selfcheck.tests.sh',
            'tests/workflow-scenarios/workflow-scenarios.tests.sh',
            'tests/design-system-contract.tests.sh',
            'tests/design-system-contract.tests.ps1',
            'tests/design-sync-standing-consent.tests.sh',
            'tests/design-sync-standing-consent.tests.ps1',
        )
        for suite in suites:
            with self.subTest(suite=suite):
                matches = self.consumers('posix-regression', suite)
                self.assertEqual(len(matches), 1)
                self.assertTrue(unconditional(matches[0]))
                self.assertEqual(matches[0].get('shell'), 'pwsh' if suite.endswith('.ps1') else 'bash')

    def test_selected_plan_full_suite_runs_on_all_native_platforms(self):
        job = self.workflow['jobs']['test']
        platforms = {WF.expand_matrix(job['runs-on'], row) for row in WF.matrix_rows(job)}
        self.assertEqual(platforms, {'windows-latest', 'macos-26-intel', 'ubuntu-latest'})
        contexts = {WF.expand_matrix(job['name'], row): WF.expand_matrix(job['runs-on'], row)
                    for row in WF.matrix_rows(job)}
        self.assertEqual(contexts, {'test (windows-latest)': 'windows-latest',
                                    'test (macos-latest)': 'macos-26-intel',
                                    'test (ubuntu-latest)': 'ubuntu-latest'})
        consumers = self.consumers('test', 'tests/sdd-domain-multitarget-T-003.tests.py')
        self.assertEqual(len(consumers), 1)
        self.assertTrue(unconditional(consumers[0]))
        self.assertEqual(consumers[0]['shell'], 'pwsh')
        installs = []
        for step in job['steps']:
            tokens = shlex.split(step.get('run', ''))
            if tokens[:2] == ['npm', 'ci'] and '--prefix' in tokens:
                index = tokens.index('--prefix')
                if tokens[index + 1:index + 2] == ['mcp/sdd-forge-mcp'] and '--ignore-scripts' in tokens:
                    installs.append(step)
        self.assertEqual(len(installs), 1)
        self.assertTrue(unconditional(installs[0]))
        self.assertLess(job['steps'].index(installs[0]), job['steps'].index(consumers[0]))

    def test_transport_dependency_is_pinned_and_installed_first(self):
        steps = self.workflow['jobs']['posix-regression']['steps']
        installs = [step for step in steps if '/v0.51.0/rtk-x86_64-unknown-linux-musl.tar.gz' in step.get('run', '')]
        self.assertEqual(len(installs), 1)
        step = installs[0]
        self.assertTrue(unconditional(step))
        self.assertEqual(step.get('shell'), 'bash')
        body = '\n'.join(line for line in step['run'].splitlines() if not line.lstrip().startswith('#'))
        self.assertIn('set -euo pipefail', body)
        self.assertIn('5028d3b19a8f0990d30fec9fbb07e32782bc5698e618fb1861aad8a9ccba4eb5', body)
        self.assertLess(body.index('sha256sum --check'), body.index('tar -xzf'))
        self.assertIn('"$GITHUB_PATH"', body)
        consumers = self.consumers('posix-regression', 'tests/quality-nontty-transport.tests.py')
        self.assertEqual(len(consumers), 1)
        self.assertLess(steps.index(step), steps.index(consumers[0]))

    def test_domain_finalization_has_its_own_unconditional_native_step(self):
        consumers = self.consumers('test', 'tests/domain-review-finalize.tests.py')
        self.assertEqual(len(consumers), 1)
        self.assertTrue(unconditional(consumers[0]))
        self.assertEqual(consumers[0]['shell'], 'pwsh')
        self.assertEqual(len([line for line in consumers[0]['run'].splitlines() if line.strip()]), 1)

    def test_each_native_python_failure_propagates_to_the_step(self):
        executable = "'" + sys.executable.replace("'", "''") + "'"
        for suite in ('tests/concept-test.tests.py', 'tests/domain-review-finalize.tests.py'):
            with self.subTest(suite=suite):
                consumers = self.consumers('test', suite)
                self.assertEqual(len(consumers), 1)
                step = consumers[0]
                self.assertEqual(step['shell'], 'pwsh')
                body = re.sub(r'python3? (?:-B )?(tests/[\w.-]+\.py)',
                              lambda match: f'& {executable} -c "raise SystemExit({23 if match[1] == suite else 0})"',
                              step['run'])
                script = ("$ErrorActionPreference = 'stop'\n"
                          "$PSNativeCommandUseErrorActionPreference = $false\n" + body +
                          "\nif (Test-Path variable:\\LASTEXITCODE) { exit $LASTEXITCODE }\n")
                run = subprocess.run([shutil.which('pwsh') or 'pwsh', '-NoProfile', '-Command', script],
                                     capture_output=True, text=True, timeout=30)
                self.assertEqual(run.returncode, 23, run.stdout + run.stderr)

    def test_catalog_declared_ci_jobs_have_actual_execution(self):
        # v23-audit-remediation REQ-007: `ci_jobs` is retired; the catalog must not carry it.
        self.assertFalse(any('ci_jobs' in row for row in self.catalog['suites']))

    def assert_a9_private_workflow(self, workflow):
        jobs = {name: workflow['jobs'][name] for name in ('a9-advisory-inputs', 'a9-advisory')}
        self.assertNotIn('pull_request_target', workflow.get('on', {}))
        for job in jobs.values():
            self.assertEqual(job.get('permissions'), {'contents': 'read'})
            checkouts = [step for step in job['steps']
                         if step.get('uses', '').startswith('actions/checkout@')]
            self.assertEqual(len(checkouts), 2)
            for step in checkouts:
                self.assertIs(step.get('with', {}).get('persist-credentials'), False)
            self.assertEqual({(step['with'].get('path'), step['with'].get('ref')) for step in checkouts}, {
                ('trusted', '${{ github.event.pull_request.base.sha }}'),
                ('subject', '${{ github.event.pull_request.head.sha }}'),
            })
        serialized = json.dumps(jobs)
        for forbidden in ('secrets.', 'upload-artifact', 'pull_request_target',
                          'python3 subject/', 'source subject/', 'bash subject/'):
            self.assertNotIn(forbidden, serialized)
        self.assertEqual(jobs['a9-advisory'].get('if'),
                         "needs.a9-advisory-inputs.outputs.active == 'true'")

    def test_a9_workflow_trust_and_private_retention_boundary(self):
        # Workflow-only validation belongs in this required structural lane;
        # native A9 consumer tests need no Node dependency for YAML parsing.
        self.assert_a9_private_workflow(self.workflow)
        changed = copy.deepcopy(self.workflow)
        changed['jobs']['unrelated-upload'] = {'steps': [{'uses': 'actions/upload-artifact@v4'}]}
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / 'workflow.yml'
            path.write_text('# Different comments and layout\n' + json.dumps(changed, indent=3))
            self.assert_a9_private_workflow(WF.load_workflow(path))

    def test_a9_workflow_privacy_mutations_are_rejected(self):
        for name in ('a9-advisory-inputs', 'a9-advisory'):
            for mutation in ('upload', 'permissions', 'credentials', 'missing-credentials',
                             'head-ref', 'secrets', 'python', 'source', 'bash'):
                with self.subTest(job=name, mutation=mutation):
                    changed = copy.deepcopy(self.workflow)
                    job = changed['jobs'][name]
                    if mutation == 'upload':
                        job['steps'].append({'uses': 'actions/upload-artifact@v4'})
                    elif mutation == 'permissions':
                        job['permissions']['contents'] = 'write'
                    elif mutation in ('credentials', 'missing-credentials', 'head-ref'):
                        checkout = next(step for step in job['steps']
                                        if step.get('with', {}).get('path') == 'subject')['with']
                        if mutation == 'credentials':
                            checkout['persist-credentials'] = True
                        elif mutation == 'missing-credentials':
                            del checkout['persist-credentials']
                        else:
                            checkout['ref'] = '${{ github.sha }}'
                    else:
                        command = {'secrets': 'echo "${{ secrets.PRIVATE }}"',
                                   'python': 'python3 subject/script.py',
                                   'source': 'source subject/script.sh',
                                   'bash': 'bash subject/script.sh'}[mutation]
                        job['steps'].append({'run': command})
                    with self.assertRaises(AssertionError):
                        self.assert_a9_private_workflow(changed)
        changed = copy.deepcopy(self.workflow)
        changed['jobs']['a9-advisory']['if'] = 'always()'
        with self.assertRaises(AssertionError):
            self.assert_a9_private_workflow(changed)

    def test_yaml_format_and_step_names_do_not_define_coverage(self):
        changed = copy.deepcopy(self.workflow)
        for job in changed['jobs'].values():
            for step in job.get('steps', []):
                step['name'] = 'arbitrary display name'
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / 'workflow.yml'
            # JSON is YAML's flow-style subset; this also changes all indentation
            # and serializes needs/matrices independently of the source layout.
            path.write_text(json.dumps(changed, indent=3))
            parsed = WF.load_workflow(path)
        self.assertEqual(WF.workflow_coverage(parsed, self.catalog), WF.workflow_coverage(self.workflow, self.catalog))
        self.assertEqual(parsed['jobs']['required-checks']['needs'], self.needs)
        self.assertEqual(parsed['jobs']['required-checks']['steps'][-1]['run'], self.body)

    def test_removed_disabled_or_prose_invocations_cannot_prove_coverage(self):
        suite = 'tests/guard-dispatch-fallback.tests.sh'
        catalog = {'suites': [{'path': suite, 'runtime': 'bash', 'ci_jobs': ['fixture']}], 'profiles': {'focused': [suite]}}
        direct = {'run': f'bash ./{suite}', 'shell': 'bash'}
        def workflow(step):
            return {'jobs': {'fixture': {'runs-on': 'ubuntu-latest', 'steps': [step]}}}
        self.assertEqual(WF.coverage_errors(workflow(direct), catalog), [])
        profile = {'run': 'python3 tests/verification.py --profile focused --run', 'shell': 'bash'}
        self.assertEqual(WF.coverage_errors(workflow(profile), catalog), [])
        for step in (
            {'run': 'echo done', 'name': suite},
            {'run': '# bash ' + suite},
            {'run': 'echo bash ' + suite},
            {'run': "cat <<'EOF'\nbash " + suite + '\nEOF'},
            {'run': 'if false; then\nbash ' + suite + '\nfi'},
            dict(direct, **{'if': False}),
            dict(direct, **{'continue-on-error': True}),
            dict(direct, **{'working-directory': 'elsewhere'}),
            {'run': 'python3 tests/verification.py --profile focused --list'},
            {'run': f'bash {suite} --list'},
            {'run': f'bash -n {suite}'},
            {'run': f'\"bash {suite}\"'},
            {'run': 'python3 tests/verification.py --profile missing --run'},
        ):
            with self.subTest(step=step):
                self.assertTrue(WF.coverage_errors(workflow(step), catalog))
        disabled = workflow(direct)
        disabled['jobs']['fixture']['if'] = False
        self.assertTrue(WF.coverage_errors(disabled, catalog))

    def test_matrix_suite_profile_and_condition_coverage(self):
        paths = ['tests/a.tests.py', 'tests/b.tests.py']
        catalog = {'suites': [{'path': path, 'runtime': 'python', 'ci_jobs': ['matrix']} for path in paths],
                   'profiles': {'both': paths}}
        workflow = {'jobs': {'matrix': {'runs-on': 'windows-latest',
                    'strategy': {'matrix': {'include': [{'suite': path} for path in paths]}},
                    'steps': [{'run': 'python tests/verification.py --suite "${{ matrix.suite }}" --run',
                               'shell': 'pwsh'}]}}}
        self.assertEqual(WF.coverage_errors(workflow, catalog), [])
        workflow['jobs']['matrix']['steps'][0]['if'] = "matrix.suite == 'tests/a.tests.py'"
        errors = WF.coverage_errors(workflow, catalog)
        self.assertEqual(len(errors), 1)
        self.assertIn(paths[1], errors[0])
        workflow['jobs']['matrix']['steps'][0]['if'] = 'unknown()'
        self.assertEqual(len(WF.coverage_errors(workflow, catalog)), 2)

    def test_duplicate_yaml_keys_and_wrong_shell_are_not_execution(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / 'workflow.yml'
            path.write_text('jobs: {}\njobs: {}\n')
            with self.assertRaises(ValueError):
                WF.load_workflow(path)
        catalog = {'suites': [{'path': 'tests/a.ps1', 'runtime': 'powershell', 'ci_jobs': ['job']}], 'profiles': {}}
        workflow = {'jobs': {'job': {'runs-on': 'ubuntu-latest', 'steps': [{'run': './tests/a.ps1', 'shell': 'bash'}]}}}
        self.assertTrue(WF.coverage_errors(workflow, catalog))
        workflow['jobs']['job']['steps'][0]['shell'] = 'pwsh'
        self.assertEqual(WF.coverage_errors(workflow, catalog), [])

    def test_powershell_multiline_native_failure_is_not_coverage(self):
        paths = ['tests/a.tests.py', 'tests/b.tests.py']
        catalog = {'suites': [{'path': path, 'runtime': 'python', 'ci_jobs': ['job']} for path in paths],
                   'profiles': {'both': paths}}
        workflow = {'jobs': {'job': {'runs-on': 'windows-latest',
                    'steps': [{'run': '\n'.join('python ' + path for path in paths), 'shell': 'pwsh'}]}}}
        self.assertEqual(len(WF.coverage_errors(workflow, catalog)), 2)
        executable = "'" + sys.executable.replace("'", "''") + "'"
        # Real host semantics reproduce why two individually invoked native
        # processes cannot prove that the first test's failure gates the job.
        body = f'& {executable} -c "raise SystemExit(23)"\n& {executable} -c "raise SystemExit(0)"\nexit $LASTEXITCODE'
        run = subprocess.run([shutil.which('pwsh') or 'pwsh', '-NoProfile', '-Command', body],
                             text=True, capture_output=True, timeout=30)
        self.assertEqual(run.returncode, 0)
        workflow['jobs']['job']['steps'][0]['run'] = 'python tests/verification.py --profile both --run'
        self.assertEqual(WF.coverage_errors(workflow, catalog), [])

    def test_fallback_shards_are_complete_unconditional_and_required(self):
        self.assertEqual(WF.shard_errors(self.workflow), [])
        job_name = 'posix-unwired-sharded'
        mutants = []
        for indices in ([0, 1, 2], [0, 1, 2, 2], [0, 1, 2, 4]):
            value = copy.deepcopy(self.workflow)
            value['jobs'][job_name]['strategy']['matrix']['shard'] = indices
            mutants.append(value)
        for field, setting in (('if', False), ('continue-on-error', True)):
            value = copy.deepcopy(self.workflow)
            value['jobs'][job_name][field] = setting
            mutants.append(value)
        value = copy.deepcopy(self.workflow)
        value['jobs']['required-checks']['needs'].remove(job_name)
        mutants.append(value)
        for mode in ('if', 'continue-on-error', 'count', 'echo'):
            value = copy.deepcopy(self.workflow)
            step = next(step for step in value['jobs'][job_name]['steps']
                        if 'tests/run-ci-unwired.sh' in step.get('run', ''))
            if mode in ('if', 'continue-on-error'):
                step[mode] = False if mode == 'if' else True
            elif mode == 'count':
                step['run'] = step['run'].replace('--shard-count 4', '--shard-count 3')
            else:
                step['run'] = 'echo ' + step['run']
            mutants.append(value)
        for number, value in enumerate(mutants):
            with self.subTest(mutation=number):
                self.assertTrue(WF.shard_errors(value))
        job = self.workflow['jobs'][job_name]
        step = next(step for step in job['steps'] if 'tests/run-ci-unwired.sh' in step.get('run', ''))
        with tempfile.TemporaryDirectory() as directory:
            fail = pathlib.Path(directory) / 'fail.sh'
            fail.write_text('exit 23\n')
            body = WF.expand_matrix(step['run'], {'shard': 0}).replace('./tests/run-ci-unwired.sh', shlex.quote(str(fail)))
            run = subprocess.run(['bash', '-e', '-o', 'pipefail', '-c', body],
                                 capture_output=True, text=True, timeout=10)
            self.assertEqual(run.returncode, 23)

    def execute_body(self, failed_job=None, result='success', active='true'):
        # Use the existing real C CLI fixture, with exact A9 Git/event reconstruction.
        # Every live dependency gets a required run obligation and an API observation.
        spec = importlib.util.spec_from_file_location('required_ci_fixture', ROOT / 'tests/verification-ci.tests.py')
        assert spec and spec.loader
        fixtures = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fixtures)
        fixture = fixtures.A9AggregateTests()
        try:
            fixture.setUp()
            for name in self.needs:
                if name in fixture.workflow['jobs']:
                    continue
                fixture.workflow['jobs'][name] = {'name': name, 'runs-on': 'ubuntu-latest',
                    'steps': [{'name': 'required workload', 'run': 'echo fixture'}]}
                row = copy.deepcopy(fixture.normal_jobs[0])
                row.update(id=500 + len(fixture.normal_jobs), name=name, labels=['ubuntu-latest'])
                row['steps'] = [dict(row['steps'][0], name='required workload', number=1)]
                fixture.normal_jobs.append(row)
            fixture.write('.github/workflows/test.yml', json.dumps(fixture.workflow))
            fixture.a9_base = fixture.commit('all actual dependency identities')
            fixture.configure(event='pull_request', head_context=active != 'false')
            fixture.receipts = [receipt for receipt in fixture.receipts if receipt[0] < 300]
            target = fixture.workflow['jobs'].get(failed_job, {}).get('name', failed_job)
            if failed_job:
                for row in fixture.jobs:
                    if row['name'] == target or failed_job == 'test' and row['name'].startswith('test ('):
                        row['conclusion'] = result or None
                        if not result:
                            row['status'] = 'in_progress'
            if active == '':
                # Missing detector evidence cannot authorize advisory skipping.
                next(row for row in fixture.jobs if row['name'] == fixture.workflow['jobs']['a9-advisory-inputs']['name'])['steps'] = []
            plan, observations = fixture.prepare()
            runtime = fixture.scratch / 'runtime'
            (runtime / 'verification-plan').mkdir(parents=True)
            shutil.copyfile(plan, runtime / 'verification-plan/plan.json')
            shutil.copytree(observations, runtime / 'verification-observations')
            body = self.body.replace('python3 -B tests/verification-ci.py',
                                     shlex.quote(sys.executable) + ' -B ' + shlex.quote(str(ROOT / 'tests/verification-ci.py')))
            env = dict(os.environ, RUNNER_TEMP=str(runtime), GITHUB_RUN_ID='123', API_HEAD_SHA=fixture.api_run['head_sha'])
            return subprocess.run(['bash', '-e', '-o', 'pipefail', '-c', body], cwd=fixture.root,
                                  env=env, capture_output=True, text=True, timeout=30)
        finally:
            fixture.doCleanups()

    def test_all_success(self):
        run = self.execute_body()
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)

    def test_inactive_advisory_is_skipped_not_success(self):
        self.assertEqual(self.execute_body('a9-advisory', 'skipped', 'false').returncode, 0)
        for active, result in (('false', 'success'), ('false', 'failure'), ('', 'skipped'), ('true', 'skipped')):
            with self.subTest(active=active, result=result):
                self.assertNotEqual(self.execute_body('a9-advisory', result, active).returncode, 0)

    def test_each_dependency_non_success(self):
        for name in self.needs:
            for result in ('failure', 'cancelled', 'skipped', ''):
                with self.subTest(job=name, result=result):
                    run = self.execute_body(name, result)
                    self.assertNotEqual(run.returncode, 0, f'{name}={result!r} was accepted')


if __name__ == '__main__':
    unittest.main(verbosity=2)
