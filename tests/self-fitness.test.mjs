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
  return lines.some((line) => /^v\p{Nd}+\.\p{Nd}+\.\p{Nd}+ — /u.test(line));
}

export function checkReleaseManifestPaths(root) {
  const errors = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'contracts/release-manifest.json'), 'utf8'));
  const paths = [...(manifest.requiredPaths || []), ...(manifest.cloudEntryFiles || [])];
  if (paths.length === 0) {
    errors.push('contracts/release-manifest.json must list requiredPaths for the remaining /sdd plugin');
  }
  for (const rel of paths) {
    if (typeof rel !== 'string' || rel.length === 0) {
      errors.push('contracts/release-manifest.json contains an empty path');
      continue;
    }
    if (rel.startsWith('plugins/sdd-') || rel.startsWith('mcp/') || rel.startsWith('skills/orchestrate') || rel === 'install-payload.txt' || rel === 'scripts/cloud.py') {
      errors.push(`contracts/release-manifest.json still names retired runtime ${rel}; edit contracts/release-manifest.json`);
    }
    if (!fs.existsSync(path.join(root, rel))) {
      errors.push(`contracts/release-manifest.json names missing path ${rel}; edit contracts/release-manifest.json`);
    }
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

  it('requires every release-manifest path to exist and omit retired runtime trees', () => {
    const result = checkReleaseManifestPaths(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when the release manifest still names a deleted plugin path', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-manifest-paths-'));
    try {
      fs.mkdirSync(path.join(tmp, 'contracts'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, 'contracts/release-manifest.json'),
        JSON.stringify({
          requiredPaths: ['plugins/sdd-quality-loop/scripts/v2/sdd-doctor.mjs'],
          cloudEntryFiles: ['skills/orchestrate/SKILL.md'],
        }),
        'utf8',
      );
      const result = checkReleaseManifestPaths(tmp);
      assert.equal(result.ok, false);
      assert.match(result.errors.join('\n'), /plugins\/sdd-quality-loop\/scripts\/v2\/sdd-doctor\.mjs/);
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
