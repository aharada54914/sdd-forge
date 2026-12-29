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
    const conv = fs.readFileSync(path.join(REPO_ROOT, 'docs/coding-conventions.md'), 'utf8');
    for (const rule of ['R-01', 'R-02', 'R-03', 'R-04', 'R-05']) {
      assert.match(conv, new RegExp(`\\b${rule}\\b`));
    }
  });

  it('checks the pinned README release line within the first five lines', () => {
    assert.ok(hasPinnedReleaseLine(fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8')));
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
