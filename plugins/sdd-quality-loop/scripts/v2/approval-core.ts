// Shared logic for the tap-to-approve flow (ADR-0057).
// The approval line is `SDD承認 <feature>/<task> rev:<8 hex>` and nothing else.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeNewlines, sanitizeRelPath, sha256Text } from './v2-pure-lib.mjs';

const FEATURE = '[A-Za-z0-9][A-Za-z0-9._-]*';
const TASK = 'T-[0-9]+';
const FEATURE_NAME_RE = new RegExp(`^${FEATURE}$`);
const LINE_RE = new RegExp(`^SDD承認 (${FEATURE})/(${TASK}) rev:([0-9a-f]{8})$`);
const SPEC_FILES = ['requirements.md', 'design.md', 'acceptance-tests.md'];
const RECORD_FIELDS = /^(Approval|Status):/;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export interface ApprovalRequest {
  feature: string;
  taskId: string;
  rev: string;
}

export interface TaskSection {
  start: number;
  end: number;
  lines: string[];
}

export type ApprovalResult =
  | { ok: true; tasksPath: string }
  | { ok: false; code: ApprovalFailure; message: string };

export type ApprovalFailure =
  | 'kill-switch'
  | 'not-found'
  | 'not-draft'
  | 'stale-rev'
  | 'unsafe-path';

/** Accepts only a whole message that is exactly one approval line. */
export function parseApprovalLine(text: unknown): ApprovalRequest | null {
  if (typeof text !== 'string') return null;
  const match = LINE_RE.exec(text.trim());
  if (!match) return null;
  const [, feature = '', taskId = '', rev = ''] = match;
  return { feature, taskId, rev };
}

export function formatApprovalLine({ feature, taskId, rev }: ApprovalRequest): string {
  const line = `SDD承認 ${feature}/${taskId} rev:${rev}`;
  if (!LINE_RE.test(line)) throw new Error(`Invalid approval target: ${feature}/${taskId}`);
  return line;
}

export function findProjectDir(startDir: string): string {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'specs'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(startDir);
    dir = parent;
  }
}

/**
 * Resolves a path under specs/<feature>/. Any symbolic link on the way down is
 * refused, dangling ones included, because a later write would follow it.
 */
export function resolveInFeature(root: string, feature: string, relPath: string): string {
  const safe = sanitizeRelPath(relPath);
  if (safe === null || !FEATURE_NAME_RE.test(feature)) throw new Error(`Unsafe path: ${feature}/${relPath}`);
  const realRoot = fs.realpathSync(root);
  let current = realRoot;
  for (const part of ['specs', feature, ...safe.split('/')]) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Path goes through a symbolic link: ${feature}/${relPath}`);
    }
  }
  return path.join(realRoot, 'specs', feature, safe);
}

export function findTaskSection(content: string, taskId: string): TaskSection | null {
  const lines = content.split('\n');
  const heading = new RegExp(`^## ${taskId}(?![0-9])`);
  const starts = lines.flatMap((line, index) => (heading.test(line) ? [index] : []));
  const start = starts[0];
  // A duplicated task id is ambiguous; refuse instead of picking one.
  if (start === undefined || starts.length > 1) return null;
  const next = lines.findIndex((line, index) => index > start && /^## /.test(line));
  const end = next === -1 ? lines.length : next;
  return { start, end, lines: lines.slice(start, end) };
}

function readIfExists(file: string): string | null {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

export function approvalDataRelPath(taskId: string): string {
  return `approval/${taskId}.json`;
}

export function approvalRecordRelPath(taskId: string): string {
  return `approval/${taskId}.record.json`;
}

/** Image paths referenced by the approval data file, relative to the feature directory. */
export function referencedImages(dataText: string): string[] {
  const data: unknown = JSON.parse(dataText);
  if (typeof data !== 'object' || data === null || !('figures' in data) || !Array.isArray(data.figures)) {
    return [];
  }
  return data.figures.flatMap((figure: unknown) =>
    typeof figure === 'object' && figure !== null && 'src' in figure && typeof figure.src === 'string'
      ? [figure.src]
      : [],
  );
}

export function readImage(root: string, feature: string, relPath: string): Buffer {
  if (!IMAGE_EXT.test(relPath)) throw new Error(`Only png, jpg, gif or webp images are allowed: ${relPath}`);
  const file = resolveInFeature(root, feature, relPath);
  if (fs.statSync(file).size > MAX_IMAGE_BYTES) throw new Error(`Image is larger than 4 MB: ${relPath}`);
  return fs.readFileSync(file);
}

/**
 * Binds an approval to what was shown: the task section (without the fields the
 * approval itself writes), the feature specs, the page data and its images.
 */
export function computeRev(root: string, feature: string, taskId: string): string {
  const tasks = fs.readFileSync(resolveInFeature(root, feature, 'tasks.md'), 'utf8');
  const section = findTaskSection(normalizeNewlines(tasks), taskId);
  if (!section) throw new Error(`Task not found: ${feature}/${taskId}`);
  const body = section.lines.filter((line) => !RECORD_FIELDS.test(line)).join('\n').trimEnd();
  const data = readIfExists(resolveInFeature(root, feature, approvalDataRelPath(taskId)));
  const parts: Array<[string, string | null]> = [['task', body]];
  for (const name of SPEC_FILES) {
    const text = readIfExists(resolveInFeature(root, feature, name));
    parts.push([name, text === null ? null : normalizeNewlines(text)]);
  }
  parts.push(['page', data === null ? null : normalizeNewlines(data)]);
  for (const src of data === null ? [] : referencedImages(data)) {
    const bytes = readImage(root, feature, src);
    parts.push([src, crypto.createHash('sha256').update(bytes).digest('hex')]);
  }
  return sha256Text(JSON.stringify(parts)).slice(0, 8);
}

/** Writes `Approval: Approved` for one task when the line still matches what is on disk. */
export function applyApproval(root: string, request: ApprovalRequest, thread: string): ApprovalResult {
  const { feature, taskId, rev } = request;
  if (fs.existsSync(path.join(root, 'AGENT_STOP'))) {
    return { ok: false, code: 'kill-switch', message: 'AGENT_STOP があるため記録しません。' };
  }
  let tasksPath: string;
  let recordPath: string;
  try {
    tasksPath = resolveInFeature(root, feature, 'tasks.md');
    recordPath = resolveInFeature(root, feature, approvalRecordRelPath(taskId));
  } catch (error) {
    return { ok: false, code: 'unsafe-path', message: String(error) };
  }
  if (!fs.existsSync(tasksPath)) {
    return { ok: false, code: 'not-found', message: `specs/${feature}/tasks.md がありません。` };
  }
  const content = fs.readFileSync(tasksPath, 'utf8');
  const section = findTaskSection(content, taskId);
  if (!section) {
    return { ok: false, code: 'not-found', message: `${taskId} が見つからないか、重複しています。` };
  }
  const approvals = section.lines.flatMap((line, index) => (line.startsWith('Approval:') ? [index] : []));
  const offset = approvals[0];
  const current = offset === undefined ? undefined : section.lines[offset];
  if (offset === undefined || approvals.length !== 1 || current?.trimEnd() !== 'Approval: Draft') {
    return { ok: false, code: 'not-draft', message: `${taskId} は Approval: Draft ではありません。` };
  }
  let currentRev: string;
  try {
    currentRev = computeRev(root, feature, taskId);
  } catch (error) {
    return { ok: false, code: 'unsafe-path', message: String(error) };
  }
  if (currentRev !== rev) {
    return {
      ok: false,
      code: 'stale-rev',
      message: '承認ページを出した後に内容が変わりました。ページを作り直してください。',
    };
  }
  const eol = current.endsWith('\r') ? '\r' : '';
  const safeThread = thread.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64) || 'unknown';
  const lines = content.split('\n');
  // Byte-identical to a hand approval: hash-based checks on tasks.md must not notice a difference.
  lines[section.start + offset] = `Approval: Approved${eol}`;
  const temp = `${tasksPath}.approval-tmp`;
  fs.writeFileSync(temp, lines.join('\n'), { flag: 'wx' });
  fs.renameSync(temp, tasksPath);
  fs.mkdirSync(path.dirname(recordPath), { recursive: true });
  const record = { task: taskId, rev, thread: safeThread, recordedAt: new Date().toISOString() };
  fs.writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  return { ok: true, tasksPath };
}
