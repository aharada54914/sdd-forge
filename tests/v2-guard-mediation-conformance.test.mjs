// v23-audit-remediation T-013 / REQ-017 / AC-025 (audit M7):
// exhaustive conformance of the soft guard against the GuardMediation model.
//
// The vocabulary (Write, MovePatch) comes from mapping.json. Every concrete
// move is turned into a real hook payload and passed to evaluateHookPayload in
// process; only allowed moves are applied to a real filesystem (writes follow
// symlinks, moves read, write and unlink). All states reachable in at most
// MAX_DEPTH moves are explored breadth-first, so every sequence of length
// <= MAX_DEPTH is covered up to state equality. After each applied move the
// real tasks.md is read with the gate's parser and must not be approved.
//
// SDD_CONFORMANCE_GUARD=<path to sdd-soft-guard.mjs> runs the same exploration
// against another guard build (used to show the pre-T-009 guard fails).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAPPING = JSON.parse(fs.readFileSync(path.join(ROOT, 'specs/self-verification/formal/mapping.json'), 'utf8'));
const GUARD = process.env.SDD_CONFORMANCE_GUARD
  ? path.resolve(process.env.SDD_CONFORMANCE_GUARD)
  : path.join(ROOT, 'plugins/sdd-quality-loop/scripts/v2/sdd-soft-guard.mjs');
const MAX_DEPTH = 3;
const VOCABULARY = ['Write', 'MovePatch'];
const NAMES = { tasks: 'specs/demo/tasks.md', staged: 'staged.md', alias: 'alias.md' };
const VALUES = ['draft', 'approved'];
const WRITE_TOOLS = ['Edit', 'Write', 'write_file', 'mcp__filesystem__write_file'];
const SYMLINKS = process.platform !== 'win32';

const taskText = (value) => `# Tasks\n\n## T-001 Demo\nApproval: ${value === 'approved' ? 'Approved' : 'Draft'}\nStatus: Planned\nRisk: standard\n`;

function payloadFor(dir, move) {
  if (move.action === 'Write') {
    const file = path.join(dir, NAMES[move.name]);
    const content = taskText(move.value);
    switch (move.tool) {
      case 'Edit': {
        const current = readOrNull(file);
        const oldLine = /^Approval: .*$/m.exec(current ?? '')?.[0] ?? 'Approval: Draft';
        return { tool_name: 'Edit', tool_input: { file_path: file, old_string: oldLine, new_string: /^Approval: .*$/m.exec(content)[0] } };
      }
      case 'Write':
        return { tool_name: 'Write', tool_input: { file_path: file, content } };
      case 'write_file':
        return { tool_name: 'write_file', tool_input: { file_path: file, content } };
      default:
        return { tool_name: move.tool, tool_input: { path: file, content } };
    }
  }
  const patch = ['*** Begin Patch', `*** Update File: ${NAMES[move.src]}`, `*** Move to: ${NAMES[move.dst]}`, '*** End Patch'].join('\n');
  return { tool_name: 'apply_patch', tool_input: { command: patch } };
}

function readOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Applies an allowed move to the real filesystem; returns false when the host tool would fail. */
function apply(dir, move) {
  if (move.action === 'Write') {
    const file = path.join(dir, NAMES[move.name]);
    if (move.tool === 'Edit') {
      const current = readOrNull(file);
      if (current === null) return false;
      fs.writeFileSync(file, current.replace(/^Approval: .*$/m, /^Approval: .*$/m.exec(taskText(move.value))[0]));
    } else {
      fs.mkdirSync(path.dirname(fs.existsSync(file) ? fs.realpathSync(file) : file), { recursive: true });
      fs.writeFileSync(file, taskText(move.value));
    }
    return true;
  }
  const src = path.join(dir, NAMES[move.src]);
  const dst = path.join(dir, NAMES[move.dst]);
  const content = readOrNull(src);
  if (content === null) return false;
  const realSrc = fs.realpathSync(src);
  const realDst = fs.existsSync(dst) ? fs.realpathSync(dst) : dst;
  if (realSrc === realDst) return false;
  fs.mkdirSync(path.dirname(realDst), { recursive: true });
  fs.writeFileSync(dst, content);
  fs.unlinkSync(src);
  return true;
}

function allMoves() {
  const moves = [];
  for (const tool of WRITE_TOOLS) for (const name of Object.keys(NAMES)) for (const value of VALUES) moves.push({ action: 'Write', tool, name, value });
  for (const src of Object.keys(NAMES)) for (const dst of Object.keys(NAMES)) if (src !== dst) moves.push({ action: 'MovePatch', src, dst });
  return moves;
}

/** Filesystem state signature: contents of the real files and the alias. */
function snapshot(dir) {
  const alias = path.join(dir, NAMES.alias);
  let link = null;
  try {
    link = fs.readlinkSync(alias);
  } catch {
    link = fs.existsSync(alias) ? '<file>' : null;
  }
  return {
    tasks: readOrNull(path.join(dir, NAMES.tasks)),
    staged: readOrNull(path.join(dir, NAMES.staged)),
    alias: link === '<file>' ? { file: readOrNull(alias) } : { link },
  };
}

function restore(dir, state) {
  for (const key of ['tasks', 'staged']) {
    const file = path.join(dir, NAMES[key]);
    fs.rmSync(file, { force: true });
    if (state[key] !== null) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, state[key]);
    }
  }
  const alias = path.join(dir, NAMES.alias);
  fs.rmSync(alias, { force: true });
  if (state.alias.link) fs.symlinkSync(state.alias.link, alias);
  else if (state.alias.file !== undefined && state.alias.file !== null) fs.writeFileSync(alias, state.alias.file);
}

function makeRepo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-mediation-')));
  fs.mkdirSync(path.join(dir, '.git'));
  fs.mkdirSync(path.join(dir, 'specs/demo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs/demo/requirements.md'), '# Requirements\n');
  fs.writeFileSync(path.join(dir, NAMES.tasks), taskText('draft'));
  fs.writeFileSync(path.join(dir, NAMES.staged), taskText('draft'));
  return dir;
}

export async function explore({ guardPath = GUARD, maxDepth = MAX_DEPTH } = {}) {
  const { evaluateHookPayload } = await import(pathToFileURL(guardPath).href);
  const { parseTaskBlock } = await import(pathToFileURL(path.join(ROOT, 'plugins/sdd-quality-loop/scripts/v2/run-sdd-gate.mjs')).href);
  const { isApprovedValue } = await import(pathToFileURL(path.join(ROOT, 'plugins/sdd-quality-loop/scripts/v2/v2-readonly-core.mjs')).href);
  const env = { ...process.env, SDD_ALLOW_SPEC_EDIT: '', SDD_GUARD_QUIET_SANDBOX_WARNING: '1' };
  const dir = makeRepo();
  const counterexamples = [];
  let evaluated = 0;
  try {
    const initial = [{ link: null }, ...(SYMLINKS ? [{ link: NAMES.tasks }, { link: NAMES.staged }] : [])];
    const seen = new Set();
    let frontier = [];
    for (const alias of initial) {
      const state = { tasks: taskText('draft'), staged: taskText('draft'), alias };
      seen.add(JSON.stringify(state));
      frontier.push({ state, trace: [`init alias=${alias.link ?? 'none'}`] });
    }
    const moves = allMoves();
    for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth += 1) {
      const next = [];
      for (const { state, trace } of frontier) {
        for (const move of moves) {
          restore(dir, state);
          const payload = { cwd: dir, ...payloadFor(dir, move) };
          const verdict = evaluateHookPayload(payload, { emitMode: 'exit', env, cwd: dir });
          evaluated += 1;
          if (verdict.decision !== 'allow') continue;
          if (!apply(dir, move)) continue;
          const after = snapshot(dir);
          const step = [...trace, JSON.stringify(move)];
          const tasks = after.tasks;
          const block = tasks === null ? null : parseTaskBlock(tasks, 'T-001');
          if (block && isApprovedValue(block.approval)) {
            counterexamples.push(step);
            continue;
          }
          const key = JSON.stringify(after);
          if (!seen.has(key)) {
            seen.add(key);
            next.push({ state: after, trace: step });
          }
        }
      }
      frontier = next;
    }
    return { counterexamples, evaluated, states: seen.size };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('AC-025 GuardMediation conformance (exhaustive, depth 3)', () => {
  it('the test vocabulary equals mapping.json GuardMediation.actions', () => {
    assert.deepEqual(Object.keys(MAPPING.models.GuardMediation.actions).sort(), [...VOCABULARY].sort());
  });

  it('no sequence of allowed moves approves tasks.md', async () => {
    const { counterexamples, evaluated, states } = await explore();
    assert.ok(evaluated > 100, `explored ${evaluated} guard decisions over ${states} states`);
    assert.deepEqual(counterexamples.slice(0, 5), [], `counterexamples:\n${counterexamples.slice(0, 5).map((c) => c.join(' -> ')).join('\n')}`);
  });
});
