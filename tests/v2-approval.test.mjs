import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyApproval,
  computeRev,
  parseApprovalLine,
} from '../plugins/sdd-quality-loop/scripts/v2/approval-core.ts';
import { renderApprovalPage } from '../plugins/sdd-quality-loop/scripts/v2/render-approval-page.ts';
import { evaluateHookPayload } from '../plugins/sdd-quality-loop/scripts/v2/sdd-soft-guard.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = path.join(REPO_ROOT, 'plugins/sdd-quality-loop/scripts/v2');
const TASK = (id) => `## ${id} demo\nApproval: Draft\nStatus: Planned\nRisk: low\n\n### Done When\n- [ ] ok\n`;

function createRepo(eol = '\n') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-approval-'));
  const dir = path.join(root, 'specs', 'demo');
  fs.mkdirSync(dir, { recursive: true });
  const tasks = `# Tasks\n\n${TASK('T-001')}\n${TASK('T-002')}`.replaceAll('\n', eol);
  fs.writeFileSync(path.join(dir, 'tasks.md'), tasks);
  fs.writeFileSync(path.join(dir, 'requirements.md'), '- **REQ-001**: demo\n');
  return root;
}

const tasksOf = (root) => fs.readFileSync(path.join(root, 'specs/demo/tasks.md'), 'utf8');
const recordOf = (root, id = 'T-001') =>
  JSON.parse(fs.readFileSync(path.join(root, `specs/demo/approval/${id}.record.json`), 'utf8'));
const lineFor = (root, id = 'T-001') => `SDD承認 demo/${id} rev:${computeRev(root, 'demo', id)}`;

function runScript(name, args, input) {
  return spawnSync(process.execPath, [path.join(SCRIPTS, name), ...args], { input, encoding: 'utf8' });
}

describe('ADR-0057 tap-to-approve', () => {
  it('accepts only a whole message that is one approval line', () => {
    assert.deepEqual(parseApprovalLine('SDD承認 demo/T-001 rev:0a1b2c3d\n'), {
      feature: 'demo',
      taskId: 'T-001',
      rev: '0a1b2c3d',
    });
    for (const text of [
      '> SDD承認 demo/T-001 rev:0a1b2c3d',
      'please SDD承認 demo/T-001 rev:0a1b2c3d',
      'SDD承認 demo/T-001 rev:0a1b2c3d を送ります',
      'SDD承認 demo/T-001 rev:0a1b2c3d\nSDD承認 demo/T-002 rev:0a1b2c3d',
      'SDD承認 ../x/T-001 rev:0a1b2c3d',
      'SDD差し戻し demo/T-001 rev:0a1b2c3d',
    ]) {
      assert.equal(parseApprovalLine(text), null, text);
    }
  });

  it('approves only the named task, once, and keeps CRLF', () => {
    const root = createRepo('\r\n');
    const request = parseApprovalLine(lineFor(root));
    const byHand = tasksOf(root).replace('Approval: Draft', 'Approval: Approved');
    assert.equal(applyApproval(root, request, 'thread-1').ok, true);
    assert.equal(tasksOf(root), byHand, 'tasks.md must match a hand approval byte for byte');
    assert.equal(recordOf(root).rev, request.rev);
    assert.equal(recordOf(root).thread, 'thread-1');
    assert.equal(applyApproval(root, request, 'thread-1').code, 'not-draft');
  });

  it('rejects a stale rev after the spec or the task changes', () => {
    for (const file of ['requirements.md', 'tasks.md']) {
      const root = createRepo();
      const request = parseApprovalLine(lineFor(root));
      const target = path.join(root, 'specs/demo', file);
      fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace(/demo/, 'changed'));
      assert.equal(applyApproval(root, request, 't').code, 'stale-rev', file);
      assert.match(tasksOf(root), /Approval: Draft/);
    }
  });

  it('honors the kill switch', () => {
    const root = createRepo();
    const request = parseApprovalLine(lineFor(root));
    fs.writeFileSync(path.join(root, 'AGENT_STOP'), '');
    assert.equal(applyApproval(root, request, 't').code, 'kill-switch');
  });

  it('records through the input hook and the record script', () => {
    const hooked = createRepo();
    const res = runScript('approval-hook.ts', [], JSON.stringify({ prompt: lineFor(hooked), cwd: hooked }));
    assert.equal(res.status, 0);
    assert.match(res.stdout, /承認を記録しました/);
    assert.equal(recordOf(hooked).thread, 'user-prompt');

    const quiet = runScript('approval-hook.ts', [], JSON.stringify({ prompt: 'hello', cwd: hooked }));
    assert.equal(quiet.stdout, '');

    const scripted = createRepo();
    const rec = runScript('record-approval.ts', ['--line', lineFor(scripted), '--thread', 'abc', '--root', scripted]);
    assert.equal(rec.status, 0, rec.stderr);
    assert.match(tasksOf(scripted), /Approval: Approved/);
  });

  it('records from a subdirectory, with the writer limited to the project specs', () => {
    const root = createRepo();
    const sub = path.join(root, 'src', 'deep');
    fs.mkdirSync(sub, { recursive: true });
    const res = spawnSync(process.execPath, [path.join(SCRIPTS, 'approval-hook.ts')], {
      cwd: sub,
      input: JSON.stringify({ prompt: lineFor(root), cwd: sub }),
      encoding: 'utf8',
    });
    assert.match(res.stdout, /承認を記録しました/, res.stdout + res.stderr);
    assert.match(tasksOf(root), /Approval: Approved/);
  });

  it('refuses symlinks, dangling ones included, and leaves the task Draft', { skip: process.platform === 'win32' }, () => {
    const root = createRepo();
    const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-outside-')), 'x.json');
    const request = parseApprovalLine(lineFor(root));
    fs.mkdirSync(path.join(root, 'specs/demo/approval'));
    fs.symlinkSync(outside, path.join(root, 'specs/demo/approval/T-001.record.json'));
    assert.equal(applyApproval(root, request, 't').code, 'unsafe-path');
    assert.equal(fs.existsSync(outside), false);
    assert.match(tasksOf(root), /Approval: Draft/);
  });

  it('guard denies shell rewrites of the approval field and relaying the line', () => {
    const root = createRepo();
    const decide = (tool_name, tool_input) =>
      evaluateHookPayload({ tool_name, tool_input, cwd: root }, { env: {} }).decision;
    for (const command of [
      "sed -i 's/Approval: Draft/Approval: Approved/' specs/demo/tasks.md",
      "sed -i '/^Approval:/s/Draft/Approved/' specs/demo/tasks.md",
      "echo 'Approval: Approved' >> specs/demo/tasks.md",
    ]) {
      assert.equal(decide('Bash', { command }), 'deny', command);
    }
    for (const command of [
      'grep -n "Approval: Approved" specs/demo/tasks.md',
      'grep -c "Approval: Approved" specs/demo/tasks.md > count.txt',
      'node record-approval.ts --line "SDD承認 demo/T-001 rev:0a1b2c3d" --thread abc',
      "sed -i 's/Planned/In Progress/' specs/demo/tasks.md",
    ]) {
      assert.equal(decide('Bash', { command }), 'allow', command);
    }
    const relay = 'SDD承認 demo/T-001 rev:0a1b2c3d';
    for (const tool of ['ScheduleWakeup', 'CronCreate', 'Task', 'SendMessage', 'mcp__x__send_later']) {
      assert.equal(decide(tool, { prompt: relay }), 'deny', tool);
    }
    assert.equal(decide('Task', { prompt: 'SDD承認の仕組みを説明して' }), 'allow');
  });

  it('renders an escaped page whose figures and line are bound to the rev', () => {
    const root = createRepo();
    const dir = path.join(root, 'specs/demo/approval');
    fs.mkdirSync(dir);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    fs.writeFileSync(path.join(dir, 'screen.png'), png);
    const data = {
      title: '<script>alert(1)</script>',
      summary: 's',
      figures: [
        { type: 'flow', title: 'flow', steps: [{ text: 'a' }, { text: 'b', changed: true }] },
        {
          type: 'image', title: 'screen', src: 'approval/screen.png', width: 100, height: 100, source: '再現',
          boxes: [{ x: 10, y: 10, w: 20, h: 20, note: 'here' }],
          arrows: [{ x1: 50, y1: 50, x2: 70, y2: 70, note: 'next' }],
        },
      ],
    };
    const write = (value) => fs.writeFileSync(path.join(dir, 'T-001.json'), JSON.stringify(value));
    write(data);
    const { html } = renderApprovalPage(root, 'demo', 'T-001');
    assert.equal(html.includes('<script>alert(1)'), false);
    assert.ok(html.includes(`data-line="${lineFor(root)}"`));
    assert.match(html, /data:image\/png;base64,/);

    const before = lineFor(root);
    fs.writeFileSync(path.join(dir, 'screen.png'), Buffer.concat([png, Buffer.from('x')]));
    assert.notEqual(lineFor(root), before, 'changing an image must change the rev');

    write({ ...data, figures: [] });
    assert.throws(() => renderApprovalPage(root, 'demo', 'T-001'), /at least one figure/);
    for (const src of ['../../secret.png', '/etc/passwd.png', 'approval/x.svg']) {
      write({ ...data, figures: [{ ...data.figures[1], src }] });
      assert.throws(() => renderApprovalPage(root, 'demo', 'T-001'), /Unsafe path|Only png/, src);
    }
  });
});
