#!/usr/bin/env node
/**
 * SDD Forge v2 Lightweight PreToolUse Soft Guard.
 *
 * Single zero-dependency Node.js ESM implementation supporting all 4 hosts:
 *   --emit exit     Claude Code / Codex CLI (allow = exit 0; deny = stderr + exit 2)
 *   --emit copilot  GitHub Copilot CLI      (JSON permissionDecision on stdout, exit 0)
 *   --emit gemini   Gemini CLI BeforeTool   (JSON decision on stdout, exit 0)
 *
 * Three crisp responsibilities only:
 *   1. Kill switch (AGENT_STOP) — always fail-closed.
 *   2. Human approval guards — protect task/domain approvals and Concept Test decisions.
 *   3. Soft spec guard — protect approved specs/<feature>/*.md body edits
 *      according to sdd/guardrails.yaml (warn | confirm | strict; default confirm).
 *
 * Non-file-mutating tools (Bash/shell/run_shell_command/Read/Glob/Grep) pass
 * immediately with zero shell-parsing overhead.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  appendDriftEvent,
  countDomainModelApprovals,
  countPrimaryApprovals,
  extractAmendmentEntries,
  findGitRoot,
  findProjectRoot,
  isFeatureApproved,
  isSafeSpecEditOnly,
  loadGuardrailsConfig,
  matchProtectedSpecPath,
  normalizeNewlines,
  safeRealpath,
  toPosixPath,
  isMainModule,
} from './guardrails-lib.mjs';
import { recordStartup } from './runtime-profile.mjs';
import { MIN_NODE_VERSION, isNodeVersionAtLeast } from './v2-pure-lib.mjs';

const FILE_TOOLS = new Set([
  'edit',
  'write',
  'multiedit',
  'write_file',
  'edit_file',
  'replace',
  'replace_file_content',
  'multi_replace_file_content',
  'create',
]);
const PASS_THROUGH_TOOLS = new Set([
  'bash',
  'shell',
  'exec_command',
  'exec',
  'run_shell_command',
  'run_command',
  'read',
  'read_file',
  'view',
  'view_file',
  'glob',
  'grep',
  'grep_search',
  'find_by_name',
  'task',
]);

const KILL_MSG =
  'SDD キルスイッチ: プロジェクトルートに AGENT_STOP が存在します。人間が削除するまでツール実行を停止します。\n' +
  '[EN] SDD kill switch: AGENT_STOP exists at project root. All tool use is paused until removed by a human.';

const APPROVAL_MSG =
  "SDD ソフトガード: エージェントは tasks.md の 'Approval: Approved' を増やせません。承認は人間が直接行ってください。\n" +
  "[EN] SDD soft guard: agents cannot add 'Approval: Approved' in tasks.md. Only a human may approve tasks.";

const DOMAIN_APPROVAL_MSG =
  "SDD ソフトガード: エージェントは domain/context-map.md の 'Domain-Model-Status: Approved' を増やせません。ドメインモデルの承認は人間が直接行ってください。\n" +
  "[EN] SDD soft guard: agents cannot add 'Domain-Model-Status: Approved' in domain/context-map.md. Only a human may approve the domain model.";

const CONCEPT_DECISION_MSG =
  'SDD ソフトガード: concept-test.decision.json は人間専用の判断記録です。専用の対話確認手順を使用してください。\n' +
  '[EN] Only a human may record a Concept Test decision through the interactive confirmation.';

function buildSpecGuardMessage(mode, relPath, feature) {
  if (mode === 'strict') {
    return (
      `SDD ガードレール (strict): 承認済み仕様 '${relPath}' の直接編集は禁止されています。仕様変更は人間が行うか、SDD_ALLOW_SPEC_EDIT=1 で明示許可してください。\n` +
      `[EN] SDD guardrails (strict): direct edits to approved spec '${relPath}' are blocked. Ask a human to edit or explicitly set SDD_ALLOW_SPEC_EDIT=1.`
    );
  }
  return (
    `SDD ソフトガード (confirm): 承認済み仕様 '${relPath}' (feature: ${feature}) の本文変更を検知しました。\n` +
    `意図しない仕様改変（ゴールポスト移動）を防ぐため一時停止しています。次のいずれかを選んでください:\n` +
    `  1. 仕様を変える必要がない場合: 仕様は変更せず実装・テスト側を修正する\n` +
    `  2. 仕様変更が必要な場合: ユーザーと合意のうえ '${relPath}' の '## Spec Amendments' に理由を追記してから反映する（または SDD_ALLOW_SPEC_EDIT=1 で明示許可）\n` +
    `[EN] SDD soft guard (confirm): detected body edit to approved spec '${relPath}'. Confirm intent with the user, record the rationale under '## Spec Amendments' before or alongside the edit (or set SDD_ALLOW_SPEC_EDIT=1).`
  );
}

function buildSpecWarnMessage(relPath, feature) {
  return (
    `[SDD warn] 承認済み仕様 '${relPath}' (feature: ${feature}) が編集されました。後段の check-spec-drift が差分を検証します（意図的な変更なら '## Spec Amendments' に理由を記録してください）。`
  );
}

function buildSpecAmendedConfirmMessage(relPath, feature) {
  return (
    `[SDD confirm/amended] 承認済み仕様 '${relPath}' (feature: ${feature}) の変更に '## Spec Amendments' 記録を確認したため通過しました。後段の sdd-gate で改訂理由と差分を独立検証します。`
  );
}

function hasDocumentedSpecAmendment(oldContent, newContent, projectRoot, feature, relPath) {
  if (typeof newContent !== 'string') return false;
  const newEntries = extractAmendmentEntries(newContent);
  if (newEntries.length === 0) return false;
  const oldEntries = extractAmendmentEntries(oldContent || '');
  // Case 1: New non-placeholder amendment entry added in this same edit.
  if (newEntries.length > oldEntries.length) return true;
  // Case 2: Amendment entry was appended beforehand since baseline (or before baseline existed).
  const baselinePath = path.join(projectRoot, 'specs', feature, '.spec-baseline.json');
  if (fs.existsSync(baselinePath)) {
    try {
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      const fileBaselineCount = baseline?.files?.[relPath]?.amendmentCount ?? 0;
      return newEntries.length > fileBaselineCount;
    } catch {
      return false;
    }
  }
  return newEntries.length > 0;
}

function normalizePayload(rawPayload, emitMode) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return null;
  }

  // Native Antigravity camelCase protojson PreToolUse envelope (`{ toolCall: { name, args }, cwd, workspacePaths }`)
  if (rawPayload.toolCall && typeof rawPayload.toolCall === 'object') {
    const tc = rawPayload.toolCall;
    const toolName = String(tc.name || '').toLowerCase();
    const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
    const cwd =
      typeof rawPayload.cwd === 'string'
        ? rawPayload.cwd
        : Array.isArray(rawPayload.workspacePaths) && typeof rawPayload.workspacePaths[0] === 'string'
          ? rawPayload.workspacePaths[0]
          : undefined;

    if (toolName === 'write_file') {
      const filePath = args.Path || args.path || args.file_path || '';
      const content = typeof args.Content === 'string' ? args.Content : typeof args.content === 'string' ? args.content : '';
      const append = Boolean(args.Append || args.append);
      return {
        tool_name: 'write_file',
        tool_input: append
          ? { file_path: filePath, old_string: '', new_string: content }
          : { file_path: filePath, content },
        cwd,
      };
    }
    if (toolName === 'edit_file' || toolName === 'replace_file_content') {
      const filePath = args.Path || args.TargetFile || args.path || args.file_path || '';
      const oldStr = args.Target ?? args.TargetContent ?? args.old_string ?? '';
      const newStr = args.Replacement ?? args.ReplacementContent ?? args.new_string ?? '';
      const replaceAll = toolName === 'edit_file' || Boolean(args.AllowMultiple || args.replace_all);
      const startLine = Number.isInteger(args.StartLine) ? args.StartLine : null;
      const endLine = Number.isInteger(args.EndLine) ? args.EndLine : null;
      return {
        tool_name: toolName,
        tool_input: {
          file_path: filePath,
          old_string: oldStr,
          new_string: newStr,
          replace_all: replaceAll,
          start_line: startLine,
          end_line: endLine,
        },
        cwd,
      };
    }
    if (toolName === 'multi_replace_file_content' && Array.isArray(args.ReplacementChunks)) {
      const filePath = args.TargetFile || args.Path || args.path || '';
      const edits = args.ReplacementChunks.map((c) => ({
        old_string: c?.TargetContent ?? '',
        new_string: c?.ReplacementContent ?? '',
        replace_all: Boolean(c?.AllowMultiple || c?.replace_all),
        start_line: Number.isInteger(c?.StartLine) ? c.StartLine : null,
        end_line: Number.isInteger(c?.EndLine) ? c.EndLine : null,
      }));
      return {
        tool_name: 'multiedit',
        tool_input: { file_path: filePath, edits },
        cwd,
      };
    }
    return { tool_name: toolName, tool_input: args, cwd };
  }

  // Native Copilot camelCase envelope
  if (emitMode === 'copilot' && ('toolName' in rawPayload || 'toolArgs' in rawPayload)) {
    const toolName = String(rawPayload.toolName || '').toLowerCase();
    let args = rawPayload.toolArgs;
    if (typeof args === 'string' && (toolName !== 'apply_patch' || args.trimStart().startsWith('{'))) {
      try {
        args = JSON.parse(args);
      } catch {
        return null;
      }
    }
    const cwd = typeof rawPayload.cwd === 'string' ? rawPayload.cwd : undefined;
    if (toolName === 'apply_patch') {
      return { tool_name: 'apply_patch', tool_input: args, cwd };
    }
    if (toolName === 'create' && args && typeof args === 'object') {
      return {
        tool_name: 'create',
        tool_input: { file_path: args.path || '', content: args.file_text ?? '' },
        cwd,
      };
    }
    return {
      tool_name: toolName,
      tool_input: args && typeof args === 'object' ? args : {},
      cwd,
    };
  }

  return rawPayload;
}

function readDiskFile(absPath) {
  try {
    return fs.readFileSync(absPath, 'utf8');
  } catch {
    return '';
  }
}

function resolveFilePath(rawPath, projectRoot, cwd) {
  if (!rawPath) return '';
  return path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd || projectRoot, rawPath);
}

function applyScopedStringReplace(current, oldStr, newStr, options = {}) {
  const replaceAll = Boolean(options.replaceAll);
  const startLine = Number.isInteger(options.startLine) && options.startLine >= 1 ? options.startLine : null;
  const endLine = Number.isInteger(options.endLine) && options.endLine >= 1 ? options.endLine : null;

  if (!oldStr) {
    return `${current}${newStr}`;
  }

  if (startLine !== null || endLine !== null) {
    const lines = current.split('\n');
    const fromIdx = Math.max(0, (startLine ?? 1) - 1);
    const toIdx = Math.min(lines.length, endLine ?? lines.length);
    if (fromIdx >= toIdx) return null;
    const slice = lines.slice(fromIdx, toIdx).join('\n');
    if (!slice.includes(oldStr)) return null;
    const replacedSlice = replaceAll ? slice.replaceAll(oldStr, newStr) : slice.replace(oldStr, newStr);
    const before = lines.slice(0, fromIdx);
    const after = lines.slice(toIdx);
    return [...before, replacedSlice, ...after].join('\n');
  }

  if (!current.includes(oldStr)) return null;
  return replaceAll ? current.replaceAll(oldStr, newStr) : current.replace(oldStr, newStr);
}

function computeEditedContent(oldContent, toolInput) {
  if (typeof toolInput.content === 'string') {
    return toolInput.content;
  }
  if (Array.isArray(toolInput.edits)) {
    let current = normalizeNewlines(oldContent);
    for (const edit of toolInput.edits) {
      const oldStr = normalizeNewlines(edit?.old_string ?? '');
      const newStr = normalizeNewlines(edit?.new_string ?? '');
      const next = applyScopedStringReplace(current, oldStr, newStr, {
        replaceAll: Boolean(edit?.replace_all || toolInput.replace_all),
        startLine: edit?.start_line,
        endLine: edit?.end_line,
      });
      if (next === null) return null;
      current = next;
    }
    return current;
  }
  if (typeof toolInput.new_string === 'string') {
    const oldStr = normalizeNewlines(toolInput.old_string ?? '');
    const newStr = normalizeNewlines(toolInput.new_string);
    const current = normalizeNewlines(oldContent);
    return applyScopedStringReplace(current, oldStr, newStr, {
      replaceAll: Boolean(toolInput.replace_all),
      startLine: toolInput.start_line,
      endLine: toolInput.end_line,
    });
  }
  return null;
}

/**
 * Parse Codex / Copilot apply_patch text into per-file mutation descriptors.
 */
function parsePatchSections(patchText) {
  const sections = [];
  let current = null;
  for (const line of normalizeNewlines(patchText).split('\n')) {
    const header = line.match(/^\*\*\* (Update File|Add File|Delete File|Move to): (.+)$/);
    if (header && header[1] === 'Move to' && current && current.kind === 'Update File' && !current.moveTo) {
      // "*** Move to:" renames the preceding Update File section (v23 REQ-012 / M7):
      // its patched content lands at the destination, so it is a write there.
      current.moveTo = header[2].trim();
    } else if (header) {
      current = { kind: header[1], filePath: header[2].trim(), lines: [] };
      sections.push(current);
    } else if (current && line !== '*** End Patch' && line !== '*** Begin Patch') {
      current.lines.push(line);
    }
  }
  return sections;
}

function applyPatchSectionToContent(oldContent, section) {
  if (section.kind === 'Delete File') return '';
  if (section.kind === 'Add File') {
    return section.lines
      .filter((l) => l.startsWith('+'))
      .map((l) => l.slice(1))
      .join('\n');
  }

  // Group into hunks delimited by @@
  const hunks = [];
  let currentHunk = null;
  for (const line of section.lines) {
    if (line.startsWith('@@')) {
      currentHunk = [];
      hunks.push(currentHunk);
    } else if (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-')) {
      if (!currentHunk) {
        currentHunk = [];
        hunks.push(currentHunk);
      }
      currentHunk.push(line);
    }
  }

  let result = normalizeNewlines(oldContent);
  for (const hunk of hunks) {
    const beforeBlock = hunk
      .filter((l) => l.startsWith(' ') || l.startsWith('-'))
      .map((l) => l.slice(1))
      .join('\n');
    const afterBlock = hunk
      .filter((l) => l.startsWith(' ') || l.startsWith('+'))
      .map((l) => l.slice(1))
      .join('\n');
    if (beforeBlock && result.includes(beforeBlock)) {
      result = result.replace(beforeBlock, afterBlock);
    } else if (!beforeBlock) {
      result = result ? `${result}\n${afterBlock}` : afterBlock;
    } else {
      return null;
    }
  }
  return result;
}

function resolveEffectiveProjectRoot(filePath, fallbackRoot) {
  const startDir = path.dirname(path.resolve(filePath));
  let current = startDir;
  for (let i = 0; i < 25; i += 1) {
    // Prefer nearest sdd/guardrails.* or .git at the same or inner directory (M-7: nested non-git SDD subprojects).
    if (
      fs.existsSync(path.join(current, 'sdd', 'guardrails.yaml')) ||
      fs.existsSync(path.join(current, 'sdd', 'guardrails.json')) ||
      fs.existsSync(path.join(current, '.git'))
    ) {
      return safeRealpath(current);
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return fallbackRoot;
}

function evaluateSingleMutation({ filePath, oldContent, newContent, fallbackOldSnippet, fallbackNewSnippet, projectRoot, config, cwd, env }) {
  const effectiveRoot = resolveEffectiveProjectRoot(filePath, projectRoot);
  const effectiveConfig = effectiveRoot === projectRoot ? config : loadGuardrailsConfig(effectiveRoot);

  // Check 1b: Kill switch in the target file's own repository root (when invoked from a parent workspace cwd)
  if (effectiveRoot !== projectRoot && fs.existsSync(path.join(effectiveRoot, 'AGENT_STOP'))) {
    return { decision: 'deny', reason: KILL_MSG, warning: null };
  }

  const normalizedTarget = toPosixPath(filePath);
  // Check both the addressed name (including a move/delete) and the resolved
  // target. For a new file, its existing parent may itself be a symlink.
  const receiptPath = /^specs\/[^/]+\/concept-test\.decision\.json$/i;
  const resolvedParent = safeRealpath(path.dirname(filePath));
  const targets = [path.resolve(filePath), path.join(resolvedParent, path.basename(filePath)), safeRealpath(filePath), followLinkTarget(filePath)];
  if (targets.some(target => [effectiveRoot, projectRoot].some(root =>
    receiptPath.test(toPosixPath(path.relative(root, target)))))) {
    return { decision: 'deny', reason: CONCEPT_DECISION_MSG, warning: null };
  }
  // Classify by the addressed path and its symlink-resolved forms, so an alias
  // such as `alias.md -> specs/x/tasks.md` is still guarded (v23 REQ-012 / M7).
  const classified = [normalizedTarget, ...targets.map(toPosixPath)].map((t) => t.toLowerCase());
  const isTasksMd = classified.some((t) => t.endsWith('tasks.md'));
  const isDomainContextMap = classified.some((t) => t.endsWith('domain/context-map.md'));

  // Check 2: Approval guard (never allow net increase of Approval: Approved in tasks.md)
  if (isTasksMd) {
    const beforeCount = newContent !== null ? countPrimaryApprovals(oldContent) : countPrimaryApprovals(fallbackOldSnippet, { conservative: true });
    const afterCount = newContent !== null ? countPrimaryApprovals(newContent) : countPrimaryApprovals(fallbackNewSnippet, { conservative: true });
    if (afterCount > beforeCount) {
      return { decision: 'deny', reason: APPROVAL_MSG, warning: null };
    }
  }

  // Check 2b: DDD domain-model approval guard (human-only Domain-Model-Status: Approved)
  if (isDomainContextMap) {
    const beforeCount =
      newContent !== null ? countDomainModelApprovals(oldContent) : countDomainModelApprovals(fallbackOldSnippet);
    const afterCount =
      newContent !== null ? countDomainModelApprovals(newContent) : countDomainModelApprovals(fallbackNewSnippet);
    if (afterCount > beforeCount) {
      return { decision: 'deny', reason: DOMAIN_APPROVAL_MSG, warning: null };
    }
  }

  // Check 3: Soft spec guard on approved features
  const specMatch =
    matchProtectedSpecPath(filePath, effectiveRoot, effectiveConfig, cwd) ||
    targets
      .filter((t) => t !== path.resolve(filePath))
      .map((t) => matchProtectedSpecPath(t, resolveEffectiveProjectRoot(t, projectRoot), loadGuardrailsConfig(resolveEffectiveProjectRoot(t, projectRoot)), cwd))
      .find(Boolean) ||
    null;
  if (!specMatch || !specMatch.feature || !isFeatureApproved(effectiveRoot, specMatch.feature)) {
    return { decision: 'allow', reason: null, warning: null };
  }

  const allowAmendments = effectiveConfig.spec_guard.allow_amendment_section;
  const safeEdit =
    newContent !== null
      ? isSafeSpecEditOnly(oldContent, newContent, specMatch.fileName, allowAmendments)
      : isSafeSpecEditOnly(fallbackOldSnippet, fallbackNewSnippet, specMatch.fileName, allowAmendments);

  if (safeEdit) {
    return { decision: 'allow', reason: null, warning: null };
  }

  const mode = effectiveConfig.spec_guard.mode;
  const explicitOverride = env.SDD_ALLOW_SPEC_EDIT === '1' || env.SDD_ALLOW_SPEC_EDIT === 'true';

  if (explicitOverride) {
    appendDriftEvent(effectiveRoot, {
      action: 'allow_override',
      mode,
      feature: specMatch.feature,
      file: specMatch.relPath,
    });
    return { decision: 'allow', reason: null, warning: null };
  }

  if (mode === 'warn') {
    const warning = buildSpecWarnMessage(specMatch.relPath, specMatch.feature);
    appendDriftEvent(effectiveRoot, {
      action: 'warn_allow',
      mode,
      feature: specMatch.feature,
      file: specMatch.relPath,
    });
    return { decision: 'allow', reason: null, warning };
  }

  if (
    mode === 'confirm' &&
    allowAmendments &&
    hasDocumentedSpecAmendment(oldContent, newContent, effectiveRoot, specMatch.feature, specMatch.relPath)
  ) {
    const warning = buildSpecAmendedConfirmMessage(specMatch.relPath, specMatch.feature);
    appendDriftEvent(effectiveRoot, {
      action: 'confirm_amended_allow',
      mode,
      feature: specMatch.feature,
      file: specMatch.relPath,
    });
    return { decision: 'allow', reason: null, warning };
  }

  appendDriftEvent(effectiveRoot, {
    action: mode === 'strict' ? 'strict_deny' : 'confirm_soft_deny',
    mode,
    feature: specMatch.feature,
    file: specMatch.relPath,
  });
  return {
    decision: 'deny',
    reason: buildSpecGuardMessage(mode, specMatch.relPath, specMatch.feature),
    warning: null,
  };
}

function resolveGuardContext(rawPayload, options = {}) {
  const workspaceCwd =
    Array.isArray(rawPayload?.workspacePaths) && typeof rawPayload.workspacePaths[0] === 'string'
      ? rawPayload.workspacePaths[0]
      : undefined;
  const cwd = options.cwd || rawPayload?.cwd || workspaceCwd || rawPayload?.tool_input?.cwd || process.cwd();
  const projectRoot = options.projectRoot || findProjectRoot(cwd);
  return { cwd, projectRoot };
}

/** AGENT_STOP at the project root or cwd. Uses only fs.existsSync so it works on any Node. */
export function isKillSwitchActive(rawPayload, options = {}) {
  const { cwd, projectRoot } = resolveGuardContext(rawPayload, options);
  return fs.existsSync(path.join(projectRoot, 'AGENT_STOP')) || fs.existsSync(path.join(cwd, 'AGENT_STOP'));
}

export const BELOW_FLOOR_EXIT_CODE = 1;

/** Bilingual message printed when the runtime is below the floor (v23 REQ-004 / AC-007). */
export function belowFloorMessage(nodeVersion, required = MIN_NODE_VERSION) {
  return (
    `[sdd-soft-guard] SDD ガードは動作していません: Node.js v${nodeVersion} は必要な v${required} 未満です。` +
    `AGENT_STOP 以外の保護は無効です。Node.js を v${required} 以上に更新してください。\n` +
    `[EN] SDD guard is NOT running: Node.js v${nodeVersion} is below the required v${required}. ` +
    `Only AGENT_STOP is enforced. Upgrade Node.js to v${required} or later.`
  );
}

/**
 * Launch-order decision (design 3.1): the kill switch first, then the runtime floor,
 * then the full evaluation. Pure apart from the kill-switch probe result passed in.
 */
export function decideLaunch({ nodeVersion, killSwitch, required = MIN_NODE_VERSION }) {
  if (killSwitch) return 'kill-switch';
  if (!isNodeVersionAtLeast(nodeVersion, required)) return 'below-floor';
  return 'evaluate';
}

export function evaluateHookPayload(rawPayload, options = {}) {
  const emitMode = options.emitMode || 'exit';
  const env = options.env || process.env;
  const { cwd, projectRoot } = resolveGuardContext(rawPayload, options);

  // Check 1: Kill switch (AGENT_STOP) — always fail-closed before payload parsing.
  if (fs.existsSync(path.join(projectRoot, 'AGENT_STOP')) || fs.existsSync(path.join(cwd, 'AGENT_STOP'))) {
    return { decision: 'deny', reason: KILL_MSG, warning: null };
  }

  const payload = normalizePayload(rawPayload, emitMode);
  if (!payload || typeof payload.tool_name !== 'string') {
    return { decision: 'allow', reason: null, warning: null };
  }

  const toolName = payload.tool_name.toLowerCase();
  const toolInput = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
  const effectiveCwd = payload.cwd || cwd;

  // Fast path: non-file-mutating tools pass immediately without shell parsing.
  if (PASS_THROUGH_TOOLS.has(toolName)) {
    return { decision: 'allow', reason: null, warning: null };
  }

  const config = loadGuardrailsConfig(projectRoot);

  // apply_patch handling (Codex / Copilot)
  if (toolName === 'apply_patch') {
    const patchText = typeof payload.tool_input === 'string'
      ? payload.tool_input
      : String(toolInput.command ?? toolInput.patch ?? toolInput.input ?? '');
    const sections = parsePatchSections(patchText);
    let combinedWarning = null;
    for (const section of sections) {
      const absPath = resolveFilePath(section.filePath, projectRoot, effectiveCwd);
      const oldContent = readDiskFile(absPath);
      const newContent = applyPatchSectionToContent(oldContent, section);
      const fallbackOld = section.lines
        .filter((l) => l.startsWith('-'))
        .map((l) => l.slice(1))
        .join('\n');
      const fallbackNew = section.lines
        .filter((l) => l.startsWith('+'))
        .map((l) => l.slice(1))
        .join('\n');
      const res = evaluateSingleMutation({
        filePath: absPath,
        oldContent,
        newContent,
        fallbackOldSnippet: fallbackOld,
        fallbackNewSnippet: fallbackNew,
        projectRoot,
        config,
        cwd: effectiveCwd,
        env,
      });
      if (res.decision === 'deny') return res;
      if (res.warning) combinedWarning = combinedWarning ? `${combinedWarning}\n${res.warning}` : res.warning;
      if (section.moveTo) {
        // The source content (after its hunks) replaces the destination.
        const destPath = resolveFilePath(section.moveTo, projectRoot, effectiveCwd);
        const destOld = readDiskFile(destPath);
        const moved = newContent ?? normalizeNewlines(oldContent ?? '');
        const destRes = evaluateSingleMutation({
          filePath: destPath,
          oldContent: destOld,
          newContent: moved,
          fallbackOldSnippet: destOld ?? '',
          fallbackNewSnippet: moved,
          projectRoot,
          config,
          cwd: effectiveCwd,
          env,
        });
        if (destRes.decision === 'deny') return destRes;
        if (destRes.warning) combinedWarning = combinedWarning ? `${combinedWarning}\n${destRes.warning}` : destRes.warning;
      }
    }
    return { decision: 'allow', reason: null, warning: combinedWarning };
  }

  // Direct file tools (Claude Edit/Write/MultiEdit, Copilot create, Gemini write_file/replace)
  if (FILE_TOOLS.has(toolName)) {
    const rawPath = toolInput.file_path || toolInput.path || '';
    if (!rawPath) return { decision: 'allow', reason: null, warning: null };
    const absPath = resolveFilePath(rawPath, projectRoot, effectiveCwd);
    const oldContent = readDiskFile(absPath);
    const newContent = computeEditedContent(oldContent, toolInput);
    const fallbackOld = Array.isArray(toolInput.edits)
      ? toolInput.edits.map((e) => e?.old_string || '').join('\n')
      : String(toolInput.old_string || '');
    const fallbackNew = Array.isArray(toolInput.edits)
      ? toolInput.edits.map((e) => e?.new_string || '').join('\n')
      : String(toolInput.new_string ?? toolInput.content ?? '');

    return evaluateSingleMutation({
      filePath: absPath,
      oldContent,
      newContent,
      fallbackOldSnippet: fallbackOld,
      fallbackNewSnippet: fallbackNew,
      projectRoot,
      config,
      cwd: effectiveCwd,
      env,
    });
  }

  // Unknown tools that carry a file path (e.g. mcp__filesystem__write_file) are
  // evaluated as writes (v23 REQ-012 / M7). Read-style names pass through.
  const unknownPath = [toolInput.file_path, toolInput.path, toolInput.notebook_path].find(
    (v) => typeof v === 'string' && v.length > 0,
  );
  if (unknownPath && !READ_STYLE_TOOL_SUFFIX.test(toolName)) {
    const absPath = resolveFilePath(unknownPath, projectRoot, effectiveCwd);
    const oldContent = readDiskFile(absPath);
    const newContent = computeUnknownToolContent(oldContent, toolInput);
    if (newContent !== null) {
      return evaluateSingleMutation({
        filePath: absPath,
        oldContent,
        newContent,
        fallbackOldSnippet: oldContent ?? '',
        fallbackNewSnippet: newContent,
        projectRoot,
        config,
        cwd: effectiveCwd,
        env,
      });
    }
    if (isGuardedTarget(absPath, projectRoot, config, effectiveCwd)) {
      // The new content cannot be inferred: treat it like the confirm mode's soft deny.
      return { decision: 'deny', reason: buildUnknownToolMessage(toolName, absPath, projectRoot), warning: null };
    }
  }

  return { decision: 'allow', reason: null, warning: null };
}

const READ_STYLE_TOOL_SUFFIX = /(?:^|[_:.-])(?:read|read_file|read_text_file|read_multiple_files|view|list|list_directory|list_allowed_directories|search|search_files|get_file_info|directory_tree|stat|glob|grep)$/i;

function computeUnknownToolContent(oldContent, toolInput) {
  for (const key of ['content', 'new_source', 'text', 'new_content']) {
    if (typeof toolInput[key] === 'string') return normalizeNewlines(toolInput[key]);
  }
  if (Array.isArray(toolInput.edits) && toolInput.edits.length > 0) {
    let result = normalizeNewlines(oldContent ?? '');
    for (const edit of toolInput.edits) {
      const from = edit?.oldText ?? edit?.old_string ?? edit?.old_text;
      const to = edit?.newText ?? edit?.new_string ?? edit?.new_text;
      if (typeof from !== 'string' || typeof to !== 'string') return null;
      const normalizedFrom = normalizeNewlines(from);
      if (!result.includes(normalizedFrom)) return null;
      result = result.replace(normalizedFrom, normalizeNewlines(to));
    }
    return result;
  }
  if (typeof toolInput.new_string === 'string') {
    const current = normalizeNewlines(oldContent ?? '');
    const from = normalizeNewlines(toolInput.old_string ?? '');
    if (!from || !current.includes(from)) return null;
    return current.replace(from, normalizeNewlines(toolInput.new_string));
  }
  return null;
}

function isGuardedTarget(absPath, projectRoot, config, cwd) {
  for (const candidate of resolvedTargetPaths(absPath)) {
    const lower = toPosixPath(candidate).toLowerCase();
    if (lower.endsWith('tasks.md') || lower.endsWith('domain/context-map.md')) return true;
    if (matchProtectedSpecPath(candidate, resolveEffectiveProjectRoot(candidate, projectRoot), config, cwd)) return true;
  }
  return false;
}

function buildUnknownToolMessage(toolName, absPath, projectRoot) {
  const rel = toPosixPath(path.relative(projectRoot, absPath));
  return (
    `SDD ガード: ツール "${toolName}" が保護対象 ${rel} を変更しようとしていますが、変更後の内容を判定できません。` +
    `承認済みの仕様と承認欄を守るため停止しました。人間が確認して編集してください。\n` +
    `[EN] SDD guard: tool "${toolName}" targets the protected file ${rel}, but its new content cannot be evaluated. ` +
    'Stopped to protect approved specs and approval fields; a human should review and make the edit.'
  );
}

/**
 * Follows a symlink chain with readlink, also when the final target does not
 * exist yet. realpath fails on a dangling link, but writing through it creates
 * the target (e.g. an alias of tasks.md after tasks.md was moved away), so the
 * guard must classify the would-be target (found by T-013 conformance).
 */
function followLinkTarget(filePath) {
  let current = path.resolve(filePath);
  for (let hop = 0; hop < 40; hop += 1) {
    let link;
    try {
      if (!fs.lstatSync(current).isSymbolicLink()) break;
      link = fs.readlinkSync(current);
    } catch {
      break;
    }
    current = path.resolve(safeRealpath(path.dirname(current)), link);
  }
  return path.join(safeRealpath(path.dirname(current)), path.basename(current));
}

/** The addressed path plus its symlink-resolved forms (file and parent). */
function resolvedTargetPaths(filePath) {
  const resolvedParent = safeRealpath(path.dirname(filePath));
  return [...new Set([path.resolve(filePath), path.join(resolvedParent, path.basename(filePath)), safeRealpath(filePath), followLinkTarget(filePath)])];
}

function parseArgs(argv) {
  let emit = 'exit';
  let projectRoot = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--emit' && argv[i + 1]) {
      emit = argv[i + 1];
      i += 1;
    } else if (argv[i].startsWith('--emit=')) {
      emit = argv[i].slice('--emit='.length);
    } else if (argv[i] === '--root' && argv[i + 1]) {
      projectRoot = argv[i + 1];
      i += 1;
    }
  }
  return {
    emit: emit === 'copilot' || emit === 'gemini' || emit === 'antigravity' ? emit : 'exit',
    projectRoot,
  };
}

function emitDecision(result, emitMode) {
  if (emitMode === 'copilot') {
    const out = { permissionDecision: result.decision };
    if (result.decision === 'deny' && result.reason) {
      out.permissionDecisionReason = result.reason;
    }
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  }
  if (emitMode === 'gemini' || emitMode === 'antigravity') {
    const out = { decision: result.decision };
    if (result.decision === 'deny' && result.reason) {
      out.reason = result.reason;
    } else if (result.decision === 'allow' && result.warning) {
      if (emitMode === 'antigravity') {
        out.reason = result.warning;
      }
      process.stderr.write(`${result.warning}\n`);
    }
    process.stdout.write(JSON.stringify(out));
    process.exit(0);
  }
  if (result.decision === 'deny') {
    if (result.reason) process.stderr.write(`${result.reason}\n`);
    process.exit(2);
  }
  if (result.warning) {
    process.stderr.write(`${result.warning}\n`);
  }
  process.exit(0);
}

async function readStdin() {
  if (typeof process.env.PAYLOAD === 'string') return process.env.PAYLOAD;
  if (process.stdin.isTTY) return '';
  let data = '';
  for await (const chunk of process.stdin) {
    data += chunk;
  }
  return data;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--warmup')) {
    process.exit(0);
  }
  recordStartup('sdd-soft-guard');
  const { emit, projectRoot } = parseArgs(argv);
  // Self-attestation (v23-audit-remediation design 2.6): every host launcher passes
  // the Node permission flags. A missing sandbox means a launcher regressed; say so
  // without changing the decision.
  if (!process.permission && process.env.SDD_GUARD_QUIET_SANDBOX_WARNING !== '1') {
    process.stderr.write('[sdd-soft-guard] warning: Node permission sandbox is inactive; the hook launcher must pass --permission.\n');
  }
  const raw = await readStdin();

  let parsed = {};
  if (raw.trim()) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Malformed JSON: still run kill switch check, otherwise soft-allow rather than bricking DX.
      parsed = {};
    }
  }

  const launch = decideLaunch({
    nodeVersion: process.versions.node,
    killSwitch: isKillSwitchActive(parsed, { projectRoot: projectRoot || undefined }),
  });
  if (launch === 'kill-switch') {
    emitDecision({ decision: 'deny', reason: KILL_MSG, warning: null }, emit);
    return;
  }
  if (launch === 'below-floor') {
    // Exit 1 is a visible, non-blocking hook error on every host; exit 2 would
    // block every tool call, and exit 0 would hide the disabled guard.
    process.stderr.write(`${belowFloorMessage(process.versions.node)}\n`);
    process.exit(BELOW_FLOOR_EXIT_CODE);
  }
  const result = evaluateHookPayload(parsed, {
    emitMode: emit,
    projectRoot: projectRoot || undefined,
  });
  emitDecision(result, emit);
}

if (isMainModule(import.meta.url, 'sdd-soft-guard.mjs')) {
  main();
}
