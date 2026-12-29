import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const JAR = path.join(REPO_ROOT, 'tools/tla/tla2tools.jar');
const MODEL = path.join(REPO_ROOT, 'formal/sdd-flow/SddFlow.tla');
const HOSTS = [
  '.cursor/skills/formal-sdd-flow/SKILL.md',
  '.claude/skills/formal-sdd-flow/SKILL.md',
  '.agents/skills/formal-sdd-flow/SKILL.md',
  '.github/skills/formal-sdd-flow/SKILL.md',
];

function runTlc(configRel) {
  if (!fs.existsSync(JAR)) {
    return { status: 1, stdout: '', stderr: `missing ${path.relative(REPO_ROOT, JAR)}` };
  }
  return spawnSync(
    'java',
    ['-XX:+UseParallelGC', '-cp', JAR, 'tlc2.TLC', '-deadlock', '-config', path.join(REPO_ROOT, configRel), MODEL],
    { cwd: path.join(REPO_ROOT, 'formal/sdd-flow'), encoding: 'utf8' },
  );
}

describe('formal /sdd flow model', () => {
  it('keeps the formal skill on every host and records mapping, commit, bounds, and assumptions', () => {
    const canonical = fs.readFileSync(path.join(REPO_ROOT, HOSTS[0]), 'utf8');
    for (const rel of HOSTS) {
      const abs = path.join(REPO_ROOT, rel);
      assert.equal(fs.existsSync(abs), true, `missing ${rel}`);
      assert.equal(fs.readFileSync(abs, 'utf8'), canonical, `${rel} drifted from ${HOSTS[0]}`);
    }
    assert.match(canonical, /does not prove that `skills\/sdd\/references\/workflow.md` is the right specification/);
    assert.match(canonical, /0964bf3de9a8bc01c4b44a3288329a4395a368b4/);
    assert.match(canonical, /## Mapping/);
    assert.match(canonical, /## Bounds and assumptions/);
    const mapping = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'formal/sdd-flow/mapping.json'), 'utf8'));
    assert.equal(mapping.commit, '0964bf3de9a8bc01c4b44a3288329a4395a368b4');
    assert.match(mapping.pastBug, /dcabd1391/);
  });

  it('fails closed when Java or the TLC jar is absent', () => {
    const java = spawnSync('java', ['-version'], { encoding: 'utf8' });
    assert.equal(java.status, 0, 'java is required to run the formal /sdd flow check');
    assert.equal(fs.existsSync(JAR), true, 'tools/tla/tla2tools.jar is required');
  });

  it('replays the self-approval bug and fails NoSelfApprove', () => {
    const result = runTlc('formal/sdd-flow/SddFlowBuggy.cfg');
    const output = `${result.stdout}\n${result.stderr}`;
    assert.notEqual(result.status, 0, output);
    assert.match(output, /Invariant NoSelfApprove is violated/);
    assert.match(output, /approver = "agent"/);
  });

  it('passes the fixed design with human-only approval, no Draft implementation, and no not-run Done', () => {
    const result = runTlc('formal/sdd-flow/SddFlowFixed.cfg');
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /No error has been found/);
  });
});
