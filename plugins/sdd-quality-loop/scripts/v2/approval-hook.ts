#!/usr/bin/env node
// UserPromptSubmit hook (ADR-0057): when the whole prompt is one approval line,
// record it and tell the agent to start. Any other prompt is left untouched.
import { applyApproval, findProjectDir, parseApprovalLine } from './approval-core.ts';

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
    const root = findProjectDir(typeof cwd === 'string' ? cwd : process.cwd());
    const result = applyApproval(root, request, 'user-prompt');
    const target = `${request.feature}/${request.taskId}`;
    process.stdout.write(
      result.ok
        ? `[sdd-approval] ${target} の承認を記録しました。implement-task の手順で実装を開始してください。\n`
        : `[sdd-approval] ${target} の承認は記録していません (${result.code}): ${result.message}\n`,
    );
  }
} catch (error) {
  // Never block the prompt; the approval simply stays Draft.
  process.stderr.write(`[sdd-approval] ${String(error)}\n`);
}
