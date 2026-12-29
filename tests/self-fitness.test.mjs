import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkRetiredRuntime } from './sdd-distribution.test.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function hasPinnedReleaseLine(readme) {
  const lines = readme.split(/\r\n|[\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]/u, 5);
  return lines.some((line) => /^v\p{Nd}+\.\p{Nd}+\.\p{Nd}+(?:-[0-9A-Za-z.-]+)? — /u.test(line));
}

export function checkPluginVersion(root) {
  const errors = [];
  const plugin = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'));
  const version = plugin.version;
  if (typeof version !== 'string' || version.length === 0) {
    errors.push('plugin.json is missing a version; README.md and contracts/release-manifest.json must copy that version');
    return { ok: false, errors };
  }
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const firstLines = readme.split(/\r\n|[\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]/u, 5);
  if (!firstLines.some((line) => line.startsWith(`v${version} — `))) {
    errors.push(`README.md pinned release line must name plugin.json version ${version}; edit README.md to start with v${version} —`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'contracts/release-manifest.json'), 'utf8'));
  if (manifest.version !== version) {
    errors.push(`contracts/release-manifest.json version ${manifest.version} must match plugin.json ${version}; edit contracts/release-manifest.json`);
  }
  return { ok: errors.length === 0, errors };
}

describe('sdd-forge v3 self-fitness', () => {
  it('ships a Markdown-only /sdd plugin with no retired runtime', () => {
    const result = checkRetiredRuntime(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('keeps AGENTS.md on the /sdd workflow and forbids a new CLAUDE.md', () => {
    const agentsText = fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8');
    assert.match(agentsText, /\/sdd/);
    assert.match(agentsText, /Approval: Approved/);
    assert.match(agentsText, /Do not create `CLAUDE.md`/);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, 'CLAUDE.md')), false);
    const lines = agentsText.trimEnd().split('\n').length;
    assert.ok(lines <= 100, `Root AGENTS.md has ${lines} lines; must be <= 100`);
  });

  it('checks the pinned README release line within the first five lines', () => {
    assert.ok(hasPinnedReleaseLine(fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8')));
  });

  it('keeps README and release-manifest versions aligned with plugin.json', () => {
    const result = checkPluginVersion(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when README still names a retired plugin version', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-version-'));
    try {
      fs.mkdirSync(path.join(tmp, 'contracts'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'plugin.json'), JSON.stringify({ name: 'sdd-forge', version: '3.0.0-alpha.1' }), 'utf8');
      fs.writeFileSync(path.join(tmp, 'README.md'), '# SDD Forge\n\nv2.3.0 — leftover\n', 'utf8');
      fs.writeFileSync(path.join(tmp, 'contracts/release-manifest.json'), JSON.stringify({ version: '2.3.0' }), 'utf8');
      const result = checkPluginVersion(tmp);
      assert.equal(result.ok, false);
      assert.match(result.errors.join('\n'), /README\.md pinned release line must name plugin\.json version 3\.0\.0-alpha\.1/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails closed when a retired installer reappears', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-fitness-'));
    try {
      fs.cpSync(path.join(REPO_ROOT, 'skills/sdd'), path.join(tmp, 'skills/sdd'), { recursive: true });
      for (const host of ['.cursor/skills/sdd', '.claude/skills/sdd', '.agents/skills/sdd', '.github/skills/sdd']) {
        fs.cpSync(path.join(REPO_ROOT, host), path.join(tmp, host), { recursive: true });
      }
      fs.writeFileSync(path.join(tmp, 'install.sh'), '#!/bin/sh\n', 'utf8');
      const result = checkRetiredRuntime(tmp);
      assert.equal(result.ok, false);
      assert.match(result.errors.join('\n'), /install\.sh/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
