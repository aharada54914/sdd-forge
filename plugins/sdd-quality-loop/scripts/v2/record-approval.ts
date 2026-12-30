#!/usr/bin/env node
// Records an approval that arrived as an artifact comment (Claude path, ADR-0057).
// Usage: node record-approval.ts --line "SDD承認 <feature>/<task> rev:<8hex>" --thread <comment-thread-id> [--root <dir>]
import { parseArgs } from 'node:util';
import { applyApproval, findProjectDir, parseApprovalLine } from './approval-core.ts';

const { values } = parseArgs({
  options: {
    line: { type: 'string' },
    thread: { type: 'string' },
    root: { type: 'string' },
  },
});

const request = parseApprovalLine(values.line);
if (!request || !values.thread) {
  process.stderr.write('record-approval: --line には承認の1行だけを、--thread にはコメントの ID を渡してください。\n');
  process.exit(1);
}
const result = applyApproval(values.root ?? findProjectDir(process.cwd()), request, values.thread);
if (!result.ok) {
  process.stderr.write(`record-approval: ${result.code}: ${result.message}\n`);
  process.exit(1);
}
process.stdout.write(`承認を記録しました: ${request.feature}/${request.taskId} rev:${request.rev}\n`);
