import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export const CANONICAL_SKILL_REL = 'skills/sdd';
export const HOST_SKILL_RELS = [
  '.cursor/skills/sdd',
  '.claude/skills/sdd',
  '.agents/skills/sdd',
  '.github/skills/sdd',
];
export const LANGUAGE_NOTES = [
  'typescript',
  'web',
  'python',
  'go',
  'rust',
  'jvm',
  'dotnet',
  'php',
  'ruby',
  'swift',
  'cpp',
  'sql',
  'scripts',
];

const LANG_DIR_REL = path.join('references', 'languages');
const VERIFICATION_REL = path.join('references', 'verification.md');

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function readUtf8(absPath) {
  return fs.readFileSync(absPath, 'utf8');
}

function markdownLinks(body) {
  return [...body.matchAll(/\[[^\]]*]\(([^)]+)\)/g)].map((match) => match[1].trim());
}

function linksToVerification(noteAbs, body) {
  const noteDir = path.dirname(noteAbs);
  for (const link of markdownLinks(body)) {
    const target = link.split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    const resolved = path.resolve(noteDir, target);
    if (path.basename(resolved) === 'verification.md' && fs.existsSync(resolved)) {
      return true;
    }
  }
  return false;
}

function hasInventoryOrCommand(body) {
  if (/inventory/i.test(body)) return true;
  if (/```[\s\S]+```/.test(body)) return true;
  return /`[^`\n]+`/.test(body);
}

export function checkLanguageNotes(root) {
  const errors = [];
  const langDir = path.join(root, CANONICAL_SKILL_REL, LANG_DIR_REL);
  if (!fs.existsSync(langDir) || !fs.statSync(langDir).isDirectory()) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${toPosix(LANG_DIR_REL)}/`] };
  }

  const present = fs.readdirSync(langDir).filter((name) => name.endsWith('.md')).sort();
  const expected = LANGUAGE_NOTES.map((name) => `${name}.md`).sort();
  if (present.join('\n') !== expected.join('\n')) {
    errors.push(
      `${CANONICAL_SKILL_REL}/${toPosix(LANG_DIR_REL)}/ must contain exactly ${expected.join(', ')}; found ${present.join(', ') || '(none)'}`,
    );
  }

  const verificationAbs = path.join(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
  if (!fs.existsSync(verificationAbs)) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`);
  } else {
    const verification = readUtf8(verificationAbs);
    for (const name of LANGUAGE_NOTES) {
      const needle = `languages/${name}.md`;
      if (!verification.includes(needle)) {
        errors.push(`verification.md must link to ${needle}`);
      }
    }
  }

  for (const name of LANGUAGE_NOTES) {
    const noteRel = path.join(LANG_DIR_REL, `${name}.md`);
    const noteAbs = path.join(root, CANONICAL_SKILL_REL, noteRel);
    if (!fs.existsSync(noteAbs) || !fs.statSync(noteAbs).isFile()) {
      errors.push(`missing ${CANONICAL_SKILL_REL}/${toPosix(noteRel)}`);
      continue;
    }
    const body = readUtf8(noteAbs);
    if (!linksToVerification(noteAbs, body)) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} must link to ../verification.md`);
    }
    if (!hasInventoryOrCommand(body)) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} must contain inventory or a command`);
    }
    if (!/already installed/i.test(body) && !/if not installed/i.test(body) && !/report it as a gap/i.test(body)) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} must run PBT/fuzz only when already installed, otherwise report a gap`);
    }

    const canonical = fs.readFileSync(noteAbs);
    for (const hostRel of HOST_SKILL_RELS) {
      const hostAbs = path.join(root, hostRel, noteRel);
      if (!fs.existsSync(hostAbs)) {
        errors.push(`missing ${hostRel}/${toPosix(noteRel)}`);
        continue;
      }
      if (!canonical.equals(fs.readFileSync(hostAbs))) {
        errors.push(`${hostRel}/${toPosix(noteRel)} is not byte-for-byte identical to ${CANONICAL_SKILL_REL}/${toPosix(noteRel)}`);
      }
    }
  }

  if (fs.existsSync(verificationAbs)) {
    const canonicalVerification = fs.readFileSync(verificationAbs);
    for (const hostRel of HOST_SKILL_RELS) {
      const hostAbs = path.join(root, hostRel, VERIFICATION_REL);
      if (!fs.existsSync(hostAbs)) {
        errors.push(`missing ${hostRel}/${toPosix(VERIFICATION_REL)}`);
        continue;
      }
      if (!canonicalVerification.equals(fs.readFileSync(hostAbs))) {
        errors.push(`${hostRel}/${toPosix(VERIFICATION_REL)} is not byte-for-byte identical to ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

describe('sdd language notes', () => {
  it('requires exactly 13 language notes that link to verification.md and contain inventory or a command', () => {
    const result = checkLanguageNotes(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('keeps language notes and verification.md identical on all four host copies', () => {
    const result = checkLanguageNotes(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });
});
