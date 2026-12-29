import fs from 'node:fs';
import path from 'node:path';

export const CANONICAL_SKILL_REL = 'skills/sdd';

export const HOST_SKILL_RELS = [
  '.cursor/skills/sdd',
  '.claude/skills/sdd',
  '.agents/skills/sdd',
  '.github/skills/sdd',
];

export const VERIFY_SDD_HOST_RELS = [
  '.cursor/skills/verify-sdd',
  '.claude/skills/verify-sdd',
  '.agents/skills/verify-sdd',
  '.github/skills/verify-sdd',
];

const IGNORED_ENTRIES = new Set(['.DS_Store']);

export function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

export function assertRegularFileOrDir(absPath, relLabel, errors) {
  const stat = fs.lstatSync(absPath);
  if (stat.isSymbolicLink()) {
    errors.push(`${relLabel} must be a regular file or directory, not a symlink`);
    return null;
  }
  return stat;
}

export function walkFiles(absDir, relBase = '', errors) {
  if (!Array.isArray(errors)) {
    throw new Error('walkFiles requires an errors array; pass the check errors so rejected entries cannot be dropped');
  }
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  const dirStat = assertRegularFileOrDir(absDir, relBase || absDir, errors);
  if (!dirStat || !dirStat.isDirectory()) return out;

  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (IGNORED_ENTRIES.has(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    const stat = assertRegularFileOrDir(abs, rel, errors);
    if (!stat) continue;
    if (stat.isDirectory()) {
      out.push(...walkFiles(abs, rel, errors));
    } else if (stat.isFile()) {
      out.push(rel);
    } else {
      errors.push(`${rel} must be a regular file`);
    }
  }
  return out.sort();
}

export function stripFencedCodeBlocks(markdown) {
  const lines = markdown.split(/\r?\n/);
  const out = [];
  let fence = null;
  for (const line of lines) {
    const m = /^\s*(`{3,}|~{3,})/.exec(line);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (m[1][0] === fence) fence = null;
      continue;
    }
    if (!fence) out.push(line);
  }
  return out.join('\n');
}

export function collectMarkdownLinks(markdown) {
  const links = [];
  const body = stripFencedCodeBlocks(markdown);
  for (const match of body.matchAll(/\[[^\]]*]\(([^)]+)\)/g)) {
    links.push(match[1].trim());
  }
  return links;
}

export function splitSentences(markdown) {
  return stripFencedCodeBlocks(markdown)
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const SHARED_HELPER_DECLS = [
  ['stripFencedCodeBlocks', /function stripFencedCodeBlocks\b/],
  ['collectMarkdownLinks', /function collectMarkdownLinks\b/],
  ['walkFiles', /function walkFiles\b/],
  ['toPosix', /function toPosix\b/],
  ['splitSentences', /function splitSentences\b/],
  ['HOST_SKILL_RELS', /(?:export\s+)?const HOST_SKILL_RELS\b/],
  ['VERIFY_SDD_HOST_RELS', /(?:export\s+)?const VERIFY_SDD_HOST_RELS\b/],
];

const RESTATING_COMMENT = /^\s*\/\/\s*(?:\d+\.|Per-file checks|Contradiction and forbidden|Validate relative links|Restore fixture)/;

export function checkRestatingTestComments(root) {
  const errors = [];
  const testsDir = path.join(root, 'tests');
  for (const name of fs.readdirSync(testsDir).filter((entry) => entry.endsWith('.test.mjs')).sort()) {
    const rel = `tests/${name}`;
    const lines = fs.readFileSync(path.join(testsDir, name), 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      if (RESTATING_COMMENT.test(line)) {
        errors.push(`${rel}:${index + 1} restates the next assertion; delete the comment and keep the assert message`);
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

export function checkSharedTestHelpers(root) {
  const errors = [];
  const testsDir = path.join(root, 'tests');
  const helperRel = 'tests/sdd-helpers.mjs';
  if (!fs.existsSync(path.join(root, helperRel))) {
    errors.push(`missing ${helperRel}; import shared markdown/host helpers from that file`);
    return { ok: false, errors };
  }
  for (const name of fs.readdirSync(testsDir).filter((entry) => entry.endsWith('.test.mjs')).sort()) {
    const rel = `tests/${name}`;
    const text = fs.readFileSync(path.join(testsDir, name), 'utf8');
    for (const [helper, pattern] of SHARED_HELPER_DECLS) {
      if (pattern.test(text)) {
        errors.push(`${rel} redeclares ${helper}; import it from ${helperRel}`);
      }
    }
    for (const match of text.matchAll(/\bwalkFiles\(([^)]*)\)/g)) {
      const args = match[1].split(',').map((part) => part.trim()).filter(Boolean);
      if (args.length < 3) {
        errors.push(`${rel} calls walkFiles without an errors array; pass the check errors so rejected entries cannot be dropped`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}
