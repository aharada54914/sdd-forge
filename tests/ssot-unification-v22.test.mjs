import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function runNode(scriptRel, args = [], opts = {}) {
  const scriptAbs = path.isAbsolute(scriptRel) ? scriptRel : path.join(REPO_ROOT, scriptRel);
  return spawnSync(process.execPath, [scriptAbs, ...args], {
    cwd: opts.cwd || REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...(opts.env || {}) },
  });
}

function runGit(args, cwd) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
  return res.stdout.trim();
}

function copyTree(src, dst) {
  fs.cpSync(src, dst, {
    recursive: true,
    filter: (p) => {
      const base = path.basename(p);
      return base !== '.git' && base !== 'node_modules' && base !== 'dist-test' && base !== '.worktrees';
    },
  });
}

describe('SSOT after v3 runtime retirement', () => {
  it('sync-ssot.mjs --check is CLEAN on the live repo', () => {
    const res = runNode('scripts/sync-ssot.mjs', ['--check']);
    assert.equal(res.status, 0, `sync-ssot --check failed:\n${res.stdout}\n${res.stderr}`);
    assert.match(res.stdout, /CLEAN/);
  });

  it('sync-ssot.mjs is idempotent on a copy of remaining SSOT inputs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-ssot-idemp-'));
    try {
      for (const rel of [
        'contracts',
        '.agents',
        '.claude-plugin',
        'docs',
        'README.md',
        'AGENTS.md',
        'PLUGIN-CONTRACTS.md',
        'plugin.json',
        '.github/workflows',
      ]) {
        const src = path.join(REPO_ROOT, rel);
        if (fs.existsSync(src)) {
          fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
          copyTree(src, path.join(tmp, rel));
        }
      }
      const res = runNode('scripts/sync-ssot.mjs', ['--root', tmp, '--json']);
      assert.equal(res.status, 0, res.stderr || res.stdout);
      const report = JSON.parse(res.stdout);
      assert.equal(report.exitCode, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('root AGENTS.md stays within 100 lines, names /sdd, and the repo has no CLAUDE.md', () => {
    const agentsText = fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8');
    const lines = agentsText.trimEnd().split('\n').length;
    assert.ok(lines <= 100, `Root AGENTS.md has ${lines} lines; must be <= 100`);
    assert.match(agentsText, /^## Required Workflow$/m);
    assert.match(agentsText, /\/sdd/);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'CLAUDE.md')), false);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'tests/AGENTS.md')), true);
    const conv = fs.readFileSync(path.join(REPO_ROOT, 'docs/coding-conventions.md'), 'utf8');
    for (const rule of ['R-01', 'R-02', 'R-03', 'R-04', 'R-05']) {
      assert.match(conv, new RegExp(`\\b${rule}\\b`));
    }
    const owners = fs.readFileSync(path.join(REPO_ROOT, 'CODEOWNERS'), 'utf8');
    for (const protectedPath of [
      '/contracts/',
      '/scripts/sync-ssot.mjs',
      '/sdd/approved-test-retirements.json',
      '/docs/coding-conventions.md',
    ]) {
      assert.ok(owners.includes(protectedPath), `CODEOWNERS must protect ${protectedPath}`);
    }
  });

  it('creating CLAUDE.md fails the conventions check', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-ssot-claude-'));
    try {
      copyTree(path.join(REPO_ROOT, 'contracts'), path.join(tmp, 'contracts'));
      copyTree(path.join(REPO_ROOT, 'docs/contributor/coding-standards'), path.join(tmp, 'docs/contributor/coding-standards'));
      fs.copyFileSync(path.join(REPO_ROOT, 'AGENTS.md'), path.join(tmp, 'AGENTS.md'));
      fs.writeFileSync(path.join(tmp, 'CLAUDE.md'), '# Forbidden duplicate\n', 'utf8');
      const res = runNode('scripts/sync-ssot.mjs', ['--root', tmp, '--target', 'conventions', '--check']);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /CLAUDE\.md/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('Safe test retirement and ecosystem impact', () => {
  it('verification-catalog-status --check passes and check-ecosystem-impact enforces retirement rules', () => {
    const vc = runNode('tests/verification-catalog-status.mjs', ['--check']);
    assert.equal(vc.status, 0, vc.stderr || vc.stdout);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-tia-'));
    try {
      runGit(['init', '-b', 'main'], tmp);
      runGit(['config', 'user.email', 'test@example.com'], tmp);
      runGit(['config', 'user.name', 'Test'], tmp);
      fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'tests'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'sdd'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'scripts/foo.mjs'), 'export const x = 1;\n', 'utf8');
      fs.writeFileSync(path.join(tmp, 'tests/foo.test.mjs'), '// tests scripts/foo.mjs\n', 'utf8');
      fs.writeFileSync(path.join(tmp, 'tests/bar.test.mjs'), '// standalone\n', 'utf8');
      fs.writeFileSync(
        path.join(tmp, 'tests/verification-catalog.json'),
        JSON.stringify({ schema: 'verification-catalog/v1', suites: [{ path: 'tests/foo.test.mjs', runtime: 'node' }, { path: 'tests/bar.test.mjs', runtime: 'node' }] }, null, 2) + '\n',
        'utf8',
      );
      fs.writeFileSync(
        path.join(tmp, 'sdd/approved-test-retirements.json'),
        JSON.stringify({ schema: 'sdd-approved-test-retirements/v1', retirements: [] }, null, 2) + '\n',
        'utf8',
      );
      runGit(['add', '.'], tmp);
      runGit(['commit', '-m', 'base'], tmp);
      const baseSha = runGit(['rev-parse', 'HEAD'], tmp);
      const barBlobSha = runGit(['rev-parse', 'HEAD:tests/bar.test.mjs'], tmp);

      fs.unlinkSync(path.join(tmp, 'tests/bar.test.mjs'));
      runGit(['add', '-A'], tmp);
      runGit(['commit', '-m', 'delete bar without approval'], tmp);
      const unapproved = runNode('scripts/check-ecosystem-impact.mjs', ['--root', tmp, '--base', baseSha, '--head', 'HEAD', '--json']);
      assert.equal(unapproved.status, 1);
      assert.ok(JSON.parse(unapproved.stdout).violations.some((v) => v.event === 'D' && v.file === 'tests/bar.test.mjs'));

      fs.writeFileSync(
        path.join(tmp, 'sdd/approved-test-retirements.json'),
        JSON.stringify({
          schema: 'sdd-approved-test-retirements/v1',
          retirements: [
            {
              test_path: 'tests/bar.test.mjs',
              git_blob_sha: barBlobSha,
              reason: 'Superseded by unified test',
              replaced_by_or_retired_feature: 'tests/ssot-unification-v22.test.mjs',
              negative_parity_verified: true,
              approved_by: '@maintainer',
            },
          ],
        }, null, 2) + '\n',
        'utf8',
      );
      runGit(['add', '-A'], tmp);
      runGit(['commit', '-m', 'approve bar retirement'], tmp);
      const approved = runNode('scripts/check-ecosystem-impact.mjs', ['--root', tmp, '--base', baseSha, '--head', 'HEAD', '--json']);
      assert.equal(approved.status, 0, approved.stderr || approved.stdout);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('live retirement ledger matches schema and remaining active entries stay fresh', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'contracts/approved-test-retirements.schema.json'), 'utf8'));
    const ledger = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'sdd/approved-test-retirements.json'), 'utf8'));
    assert.equal(ledger.schema, schema.properties.schema.const);
    const excluded = new Set([
      'tests/ssot-unification-v22.test.mjs',
      'tests/self-fitness.test.mjs',
      'tests/self-improvement-guard.tests.sh',
      'tests/apply-branch-protection.tests.sh',
      'tests/model-freshness-check.tests.sh',
      'tests/model-freshness-check.tests.ps1',
      'tests/doc-diagrams.tests.sh',
      'tests/doc-diagrams.tests.ps1',
      'tests/ci-suite-wiring.tests.sh',
      'tests/ci-qcd-candidate.tests.sh',
      'tests/deterministic-lane-selfcheck.tests.sh',
    ]);
    const seen = new Set();
    for (const entry of ledger.retirements) {
      assert.equal(seen.has(entry.test_path), false, `duplicate test_path: ${entry.test_path}`);
      seen.add(entry.test_path);
      assert.equal(excluded.has(entry.test_path), false, `active governance/CI test must not be retired: ${entry.test_path}`);
      if (fs.existsSync(path.join(REPO_ROOT, entry.test_path))) {
        assert.ok(Array.isArray(entry.requires_deleted) && entry.requires_deleted.length > 0);
        const headSha = runGit(['rev-parse', `HEAD:${entry.test_path}`], REPO_ROOT);
        assert.equal(entry.git_blob_sha, headSha, `stale git_blob_sha for ${entry.test_path}`);
      }
    }
  });

  it('harvest-pitfalls --check passes on the live repo', () => {
    const live = runNode('scripts/harvest-pitfalls.mjs', ['--check']);
    assert.equal(live.status, 0, live.stderr || live.stdout);
    const pluginContracts = fs.readFileSync(path.join(REPO_ROOT, 'PLUGIN-CONTRACTS.md'), 'utf8');
    const skillRef = fs.readFileSync(path.join(REPO_ROOT, 'docs/skill-reference.md'), 'utf8');
    assert.match(pluginContracts, /BEGIN GENERATED:plugin-contracts-summary/);
    assert.match(skillRef, /BEGIN GENERATED:skill-reference-summary/);
  });
});
