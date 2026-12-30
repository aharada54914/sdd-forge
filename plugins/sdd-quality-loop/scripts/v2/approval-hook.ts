#!/usr/bin/env node
// UserPromptSubmit hook (ADR-0057): when the whole prompt is one approval line,
// record it and tell the agent to start. Any other prompt is left untouched.
//
// This launcher only reads. The write happens in a child limited to <project>/specs,
// because the project root is unknown until the payload is read and a path in a
// Node config file is resolved against the working directory (a subdirectory fails).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findProjectDir, formatApprovalLine, parseApprovalLine } from './approval-core.ts';

async function readStdin(): Promise<string> {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

function field(payload: unknown, name: string): unknown {
  return typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[name] : undefined;
}

try {
  const payload: unknown = JSON.parse(await readStdin());
  const request = parseApprovalLine(field(payload, 'prompt'));
  if (request) {
    const cwd = field(payload, 'cwd');
    const root = fs.realpathSync(findProjectDir(typeof cwd === 'string' ? cwd : process.cwd()));
    const recorder = fileURLToPath(new URL('./record-approval.ts', import.meta.url));
    const child = spawnSync(
      process.execPath,
      [
        '--permission',
        '--allow-fs-read=*',
        `--allow-fs-write=${path.join(root, 'specs', '*')}`,
        '--disallow-code-generation-from-strings',
        recorder,
        '--line', formatApprovalLine(request),
        '--thread', 'user-prompt',
        '--root', root,
      ],
      { encoding: 'utf8' },
    );
    const target = `${request.feature}/${request.taskId}`;
    process.stdout.write(
      child.status === 0
        ? `[sdd-approval] ${target} の承認を記録しました。implement-task の手順で実装を開始してください。\n`
        : `[sdd-approval] ${target} の承認は記録していません: ${(child.stderr || String(child.error)).trim()}\n`,
    );
  }
} catch (error) {
  // Never block the prompt; the approval simply stays Draft.
  process.stderr.write(`[sdd-approval] ${String(error)}\n`);
}
