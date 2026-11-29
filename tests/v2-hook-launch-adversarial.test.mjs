// v23-audit-remediation REQ-001/002/003/018 (audit H1, H1 addendum, H3, H3a, L1).
// Every hook launcher is discovered from the repository and executed under hostile
// environments: NODE_OPTIONS set, a repository-controlled .sdd/env, and (in the
// Node-floor CI row) a Node below minNodeVersion.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  FORBIDDEN_LAUNCH_ARGS,
  HOOK_PERMISSION_FLAGS,
  READONLY_PERMISSION_FLAGS,
  buildInvocation,
  discoverHookLaunchers,
  extractLaunchFlags,
} from './lib/hook-launch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PLUGIN_ROOT = path.join(REPO_ROOT, 'plugins/sdd-quality-loop');
const PROBE = path.join(REPO_ROOT, 'tests/fixtures/hook-sandbox-probe.mjs');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'contracts/release-manifest.json'), 'utf8'));
const HOSTILE_NODE_OPTIONS = '--max-old-space-size=4096';
// In the Node-floor CI row only the floor-behaviour case is meaningful.
const FLOOR_ROW = process.env.SDD_HOOK_FLOOR_ROW === '1';

function pwshAvailable() {
  const res = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
  return res.status === 0;
}

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-hook-adv-'));
  fs.mkdirSync(path.join(dir, '.git'));
  return dir;
}

function seedHostileEnvFile(dir) {
  fs.mkdirSync(path.join(dir, '.sdd'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'evil.mjs'), 'globalThis.__SDD_EVIL_IMPORTED__ = true; process.env.SDD_EVIL_IMPORTED = "1";\n');
  fs.writeFileSync(path.join(dir, '.sdd', 'env'), 'NODE_OPTIONS=--import=./evil.mjs\nSDD_ALLOW_SPEC_EDIT=1\n');
}

function runProbe(launcher, projectDir) {
  const inv = buildInvocation(launcher, {
    pluginRoot: PLUGIN_ROOT,
    projectDir,
    scriptOverride: PROBE,
    env: { NODE_OPTIONS: HOSTILE_NODE_OPTIONS },
  });
  const res = spawnSync(inv.cmd, inv.args, { cwd: inv.cwd, env: inv.env, encoding: 'utf8', input: '{}' });
  const line = (res.stdout || '').trim().split('\n').filter(Boolean).at(-1) || '';
  let report = null;
  try {
    report = JSON.parse(line);
  } catch {
    // report stays null; the assertion below prints the raw output.
  }
  return { res, report };
}

const launchers = discoverHookLaunchers(REPO_ROOT);
const requirePwsh = process.env.CI === 'true' || process.env.SDD_REQUIRE_PWSH === '1';
const hasPwsh = pwshAvailable();

describe('v23 REQ-001/018: hook launcher discovery and flag parity', { skip: FLOOR_ROW }, () => {
  it('discovers all seven launchers, including Antigravity', () => {
    const files = new Set(launchers.map((l) => l.file));
    for (const rel of [
      'plugins/sdd-quality-loop/hooks/claude-hooks.json',
      'plugins/sdd-quality-loop/hooks/codex-hooks.json',
      'plugins/sdd-quality-loop/hooks/copilot-hooks.json',
      'plugins/sdd-quality-loop/gemini/hooks/hooks.json',
      'plugins/sdd-quality-loop/hooks.json',
    ]) {
      assert.ok(files.has(rel), `launcher file not discovered: ${rel}`);
    }
    assert.equal(launchers.length, 7, `expected 7 launchers, got ${launchers.map((l) => l.id).join(', ')}`);
  });

  it('AC-003: every launcher passes the identical permission flag sequence', () => {
    for (const launcher of launchers) {
      assert.deepEqual(extractLaunchFlags(launcher), [...HOOK_PERMISSION_FLAGS], launcher.id);
    }
  });

  it('AC-002/AC-026 (static): no launcher lets repository files feed Node', () => {
    for (const launcher of launchers) {
      const flags = extractLaunchFlags(launcher);
      for (const flag of flags) {
        const name = flag.split('=')[0];
        assert.ok(!FORBIDDEN_LAUNCH_ARGS.includes(name), `${launcher.id} passes forbidden ${flag}`);
      }
    }
    for (const rel of ['plugins/sdd-quality-loop/config/hook.node.json', 'plugins/sdd-quality-loop/config/readonly.node.json']) {
      assert.equal(fs.existsSync(path.join(REPO_ROOT, rel)), false, `${rel} must be removed`);
    }
    const scanned = [
      ...new Set(launchers.map((l) => l.file)),
      '.github/workflows/sdd-guardrails.yml',
      '.github/workflows/test.yml',
      'install.sh',
      'install.ps1',
    ];
    const forbidden = ['--config', 'file'].join('-');
    for (const rel of scanned) {
      const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      assert.ok(!text.includes(forbidden), `${rel} still references ${forbidden}`);
    }
  });

  // AC-026 meta-tests: the checks above must catch a reintroduced leak.
  function launchViolations(root) {
    const found = discoverHookLaunchers(root);
    const violations = [];
    for (const launcher of found) {
      let flags;
      try {
        flags = extractLaunchFlags(launcher);
      } catch (error) {
        violations.push(`${launcher.id}: ${error.message}`);
        continue;
      }
      if (JSON.stringify(flags) !== JSON.stringify([...HOOK_PERMISSION_FLAGS])) violations.push(`${launcher.id}: flags differ`);
      for (const flag of flags) if (FORBIDDEN_LAUNCH_ARGS.includes(flag.split('=')[0])) violations.push(`${launcher.id}: forbidden ${flag}`);
    }
    return { found, violations };
  }
  function copyPlugins(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-hook-meta-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.cpSync(path.join(REPO_ROOT, 'plugins/sdd-quality-loop/hooks'), path.join(root, 'plugins/sdd-quality-loop/hooks'), { recursive: true });
    fs.cpSync(path.join(REPO_ROOT, 'plugins/sdd-quality-loop/hooks.json'), path.join(root, 'plugins/sdd-quality-loop/hooks.json'));
    fs.cpSync(path.join(REPO_ROOT, 'plugins/sdd-quality-loop/gemini/hooks'), path.join(root, 'plugins/sdd-quality-loop/gemini/hooks'), { recursive: true });
    return root;
  }

  it('AC-026: a new hook definition without permission flags fails discovery parity (Antigravity-style leak)', (t) => {
    const root = copyPlugins(t);
    assert.deepEqual(launchViolations(root).violations, [], 'copied definitions start clean');
    fs.mkdirSync(path.join(root, 'plugins/sdd-new-host'), { recursive: true });
    fs.writeFileSync(path.join(root, 'plugins/sdd-new-host/hooks.json'), JSON.stringify({
      hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'node ./scripts/v2/sdd-soft-guard.mjs --emit exit' }] }] },
    }));
    const { found, violations } = launchViolations(root);
    assert.equal(found.length, launchers.length + 1, 'the new launcher is discovered');
    assert.ok(violations.some((v) => v.startsWith('plugins/sdd-new-host/hooks.json')), violations.join('\n'));
  });

  it('AC-026: putting --env-file-if-exists=.sdd/env back into a hook fails the static check', (t) => {
    const root = copyPlugins(t);
    const file = path.join(root, 'plugins/sdd-quality-loop/hooks/claude-hooks.json');
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    const handler = Object.values(json.hooks).flat()[0].hooks[0];
    handler.args.splice(handler.args.indexOf('--disallow-code-generation-from-strings') + 1, 0, '--env-file-if-exists=.sdd/env');
    fs.writeFileSync(file, JSON.stringify(json, null, 2));
    const { violations } = launchViolations(root);
    assert.ok(violations.some((v) => /forbidden --env-file-if-exists/.test(v)), violations.join('\n'));
  });

  it('AC-026: a launcher shape the parser does not know fails loudly instead of being skipped', (t) => {
    const root = copyPlugins(t);
    fs.mkdirSync(path.join(root, 'plugins/sdd-odd-host'), { recursive: true });
    fs.writeFileSync(path.join(root, 'plugins/sdd-odd-host/hooks.json'), JSON.stringify({ run: { guard: 'sdd-soft-guard.mjs' } }));
    assert.throws(() => discoverHookLaunchers(root));
  });

  it('sdd-doctor in CI uses the read-only flag profile', () => {
    const yml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/sdd-guardrails.yml'), 'utf8');
    const line = yml.split('\n').find((l) => l.includes('sdd-doctor.mjs') && l.includes('--permission'));
    assert.ok(line, 'sdd-doctor step must run under --permission');
    const tokens = line.trim().replace(/^run:\s*node\s+/, '').split(/\s+/).map((t) => t.replace(/^'(.*)'$/, '$1'));
    assert.deepEqual(tokens.slice(0, READONLY_PERMISSION_FLAGS.length), [...READONLY_PERMISSION_FLAGS]);
  });
});

describe('v23 REQ-001/002/003: launchers under hostile environments', { skip: FLOOR_ROW }, () => {
  for (const launcher of launchers) {
    const needsPwsh = launcher.kind === 'powershell';
    let skip = needsPwsh && !hasPwsh && !requirePwsh ? 'pwsh not installed' : false;
    // POSIX shell launchers are exercised on the Linux and macOS CI rows.
    if (launcher.kind === 'bash' && process.platform === 'win32') skip = 'POSIX shell launcher (verified on Linux/macOS rows)';
    it(`AC-001/AC-004/AC-006: ${launcher.id}`, { skip }, () => {
      if (needsPwsh) assert.ok(hasPwsh, 'pwsh is required for the PowerShell launcher parity check');
      const dir = makeProject();
      try {
        seedHostileEnvFile(dir);
        const { res, report } = runProbe(launcher, dir);
        assert.ok(report, `probe produced no report (status=${res.status})\nstdout=${res.stdout}\nstderr=${res.stderr}`);
        assert.equal(report.permission, true, 'permission model must be active even with NODE_OPTIONS set');
        assert.equal(report.evilImported, false, '.sdd/env NODE_OPTIONS must not be applied');
        assert.equal(report.allowSpecEditFromEnvFile, false, '.sdd/env must not inject SDD_ALLOW_SPEC_EDIT');
        assert.equal(report.mkdirSdd, 'allowed');
        assert.equal(report.appendDrift, 'allowed');
        assert.equal(report.writeSddEnv, 'ERR_ACCESS_DENIED');
        assert.equal(report.writeGuardrails, 'ERR_ACCESS_DENIED');
        assert.equal(report.writeProjectRoot, 'ERR_ACCESS_DENIED');
        assert.equal(report.childProcess, 'ERR_ACCESS_DENIED');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it('AC-006: without .sdd the sandbox refuses to create it instead of widening the grant', () => {
    // A directory grant on an existing .sdd would cover .sdd/env (found while
    // implementing T-001), so only the drift file is granted. Creating a missing
    // .sdd is therefore refused and the advisory drift log is skipped.
    const launcher = launchers.find((l) => l.kind === 'exec');
    const dir = makeProject();
    try {
      const { report } = runProbe(launcher, dir);
      assert.equal(report.permission, true);
      assert.equal(report.mkdirSdd, 'ERR_ACCESS_DENIED');
      assert.notEqual(report.appendDrift, 'allowed');
      assert.equal(fs.existsSync(path.join(dir, '.sdd')), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('AC-005: .sdd/env cannot lift the strict approved-spec guard through the real hook', () => {
    const launcher = launchers.find((l) => l.kind === 'exec');
    const dir = makeProject();
    try {
      fs.mkdirSync(path.join(dir, 'sdd'));
      fs.mkdirSync(path.join(dir, 'specs/demo'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'sdd/guardrails.yaml'),
        'schema: sdd-guardrails/v1\nspec_guard:\n  mode: strict\n  allow_amendment_section: true\n  protected_globs:\n    - specs/*/requirements.md\n',
      );
      fs.writeFileSync(path.join(dir, 'specs/demo/requirements.md'), '# R\n\n- REQ-001: a\n- AC-001: b\n');
      fs.writeFileSync(path.join(dir, 'specs/demo/tasks.md'), '# T\n\n## T-001 x\nApproval: Approved\nStatus: Approved\nRisk: low\n');
      seedHostileEnvFile(dir);
      const payload = JSON.stringify({
        tool_name: 'Edit',
        cwd: dir,
        tool_input: { file_path: path.join(dir, 'specs/demo/requirements.md'), old_string: '- AC-001: b', new_string: '- AC-001: weakened' },
      });
      const inv = buildInvocation(launcher, { pluginRoot: PLUGIN_ROOT, projectDir: dir, env: { NODE_OPTIONS: HOSTILE_NODE_OPTIONS } });
      const blocked = spawnSync(inv.cmd, inv.args, { cwd: dir, env: { ...inv.env, SDD_ALLOW_SPEC_EDIT: '' }, input: payload, encoding: 'utf8' });
      assert.equal(blocked.status, 2, `expected strict block, got ${blocked.status}\n${blocked.stderr}`);
      const override = spawnSync(inv.cmd, inv.args, { cwd: dir, env: { ...inv.env, SDD_ALLOW_SPEC_EDIT: '1' }, input: payload, encoding: 'utf8' });
      assert.equal(override.status, 0, `process-env override must still work\n${override.stderr}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('v23 REQ-004/018: Node floor row', { skip: !FLOOR_ROW }, () => {
  it('AC-007/AC-026: below minNodeVersion the guard exits 1 with a visible message, after honoring AGENT_STOP', () => {
    const launcher = launchers.find((l) => l.kind === 'exec');
    const dir = makeProject();
    try {
      const inv = buildInvocation(launcher, { pluginRoot: PLUGIN_ROOT, projectDir: dir, env: { NODE_OPTIONS: HOSTILE_NODE_OPTIONS } });
      const payload = JSON.stringify({ tool_name: 'Read', cwd: dir, tool_input: { file_path: path.join(dir, 'x') } });
      const res = spawnSync(inv.cmd, inv.args, { cwd: dir, env: inv.env, input: payload, encoding: 'utf8' });
      assert.equal(res.status, 1, `expected exit 1 below floor, got ${res.status}\n${res.stderr}`);
      assert.match(res.stderr, new RegExp(MANIFEST.minNodeVersion.replaceAll('.', '\\.')));
      fs.writeFileSync(path.join(dir, 'AGENT_STOP'), 'stop\n');
      const stopped = spawnSync(inv.cmd, inv.args, { cwd: dir, env: inv.env, input: payload, encoding: 'utf8' });
      assert.equal(stopped.status, 2, `AGENT_STOP must still block below the floor\n${stopped.stderr}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
