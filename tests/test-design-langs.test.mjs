import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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
const IGNORED_ENTRIES = new Set(['.DS_Store']);

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function readUtf8(absPath) {
  return fs.readFileSync(absPath, 'utf8');
}

function stripFencedCodeBlocks(markdown) {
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

function markdownLinks(body) {
  return [...stripFencedCodeBlocks(body).matchAll(/\[[^\]]*]\(([^)]+)\)/g)].map((match) => match[1].trim());
}

function extractSection(markdown, title) {
  const lines = stripFencedCodeBlocks(markdown).split(/\r?\n/);
  const headingRe = new RegExp(`^##[ \\t]+${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*$`);
  const start = lines.findIndex((line) => headingRe.test(line));
  if (start === -1) return null;
  const bodyLines = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##[ \t]+/.test(lines[i])) break;
    bodyLines.push(lines[i]);
  }
  return bodyLines.join('\n').trim();
}

function linksToCanonicalVerification(root, noteAbs, body) {
  const expectedAbs = path.resolve(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
  const noteDir = path.dirname(noteAbs);
  for (const link of markdownLinks(body)) {
    const target = link.split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    const resolved = path.resolve(noteDir, target);
    if (resolved === expectedAbs && fs.existsSync(resolved)) {
      return true;
    }
  }
  return false;
}

export function checkLanguageNotesContent(root) {
  const errors = [];
  const langDir = path.join(root, CANONICAL_SKILL_REL, LANG_DIR_REL);
  if (!fs.existsSync(langDir) || !fs.statSync(langDir).isDirectory()) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${toPosix(LANG_DIR_REL)}/`] };
  }

  const present = fs
    .readdirSync(langDir)
    .filter((name) => !IGNORED_ENTRIES.has(name))
    .sort();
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
    const verificationLinks = markdownLinks(readUtf8(verificationAbs));
    for (const name of LANGUAGE_NOTES) {
      const target = `languages/${name}.md`;
      if (!verificationLinks.includes(target)) {
        errors.push(`verification.md must have a Markdown link to ${target}`);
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
    if (!linksToCanonicalVerification(root, noteAbs, body)) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} must have a Markdown link resolving to ${CANONICAL_SKILL_REL}/references/verification.md`);
    }

    const inventorySection = extractSection(body, 'Inventory');
    if (!inventorySection) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} must have a non-empty ## Inventory section`);
    } else if (!/\b(?:lint|vet|clippy|analyzer|static-analysis|typecheck|type tooling|shellcheck)\b/i.test(inventorySection)) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} ## Inventory must cover existing lint/type/static-analysis tooling discovery`);
    }

    const smokeSection = extractSection(body, 'Smoke path');
    if (!smokeSection) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} must have a non-empty ## Smoke path section`);
    }

    const pbtSection = extractSection(body, 'PBT / fuzz');
    if (!pbtSection) {
      errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} must have a non-empty ## PBT / fuzz section`);
    } else {
      if (!/only when .*(?:already installed|already present)/i.test(pbtSection)) {
        errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} ## PBT / fuzz must run only when already installed or present`);
      }
      if (!/report it as a gap/i.test(pbtSection)) {
        errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} ## PBT / fuzz must require reporting missing tools as a gap`);
      }
      if (!/\bDo not add it\b/i.test(pbtSection)) {
        errors.push(`${CANONICAL_SKILL_REL}/${toPosix(noteRel)} ## PBT / fuzz must explicitly state "Do not add it"`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function checkLanguageNotesHostCopies(root) {
  const errors = [];
  const canonicalLangDir = path.join(root, CANONICAL_SKILL_REL, LANG_DIR_REL);
  if (!fs.existsSync(canonicalLangDir) || !fs.statSync(canonicalLangDir).isDirectory()) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${toPosix(LANG_DIR_REL)}/`] };
  }
  const canonicalEntries = fs
    .readdirSync(canonicalLangDir)
    .filter((name) => !IGNORED_ENTRIES.has(name))
    .sort();

  for (const hostRel of HOST_SKILL_RELS) {
    const hostLangDir = path.join(root, hostRel, LANG_DIR_REL);
    if (!fs.existsSync(hostLangDir) || !fs.statSync(hostLangDir).isDirectory()) {
      errors.push(`missing ${hostRel}/${toPosix(LANG_DIR_REL)}/`);
      continue;
    }
    const hostEntries = fs
      .readdirSync(hostLangDir)
      .filter((name) => !IGNORED_ENTRIES.has(name))
      .sort();
    if (canonicalEntries.join('\n') !== hostEntries.join('\n')) {
      errors.push(`${hostRel}/${toPosix(LANG_DIR_REL)}/ file set differs from ${CANONICAL_SKILL_REL}/${toPosix(LANG_DIR_REL)}/`);
      continue;
    }
    for (const entry of canonicalEntries) {
      const left = fs.readFileSync(path.join(canonicalLangDir, entry));
      const right = fs.readFileSync(path.join(hostLangDir, entry));
      if (!left.equals(right)) {
        errors.push(`${hostRel}/${toPosix(LANG_DIR_REL)}/${entry} is not byte-for-byte identical to ${CANONICAL_SKILL_REL}/${toPosix(LANG_DIR_REL)}/${entry}`);
      }
    }
  }

  const verificationAbs = path.join(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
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

export function checkLanguageNotes(root) {
  const content = checkLanguageNotesContent(root);
  const copies = checkLanguageNotesHostCopies(root);
  const errors = [...content.errors, ...copies.errors];
  return { ok: errors.length === 0, errors };
}

function copyLanguageFixture(srcRoot, dstRoot) {
  for (const rel of [CANONICAL_SKILL_REL, ...HOST_SKILL_RELS]) {
    const src = path.join(srcRoot, rel);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(dstRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
  }
}

describe('sdd language notes', () => {
  it('requires exactly 13 language notes with Inventory, Smoke path, strict PBT/gap rules, and valid links', () => {
    const result = checkLanguageNotesContent(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('keeps language notes and verification.md identical on all four host copies', () => {
    const result = checkLanguageNotesHostCopies(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when a note tells agents to install PBT tools, adds non-md files, or breaks links', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-langs-neg-'));
    try {
      copyLanguageFixture(REPO_ROOT, tmp);

      // 1. Replacing PBT section with "install one" must fail
      const goNoteAbs = path.join(tmp, CANONICAL_SKILL_REL, LANG_DIR_REL, 'go.md');
      const origGo = readUtf8(goNoteAbs);
      fs.writeFileSync(
        goNoteAbs,
        origGo.replace(/## PBT \/ fuzz[\s\S]*$/, '## PBT / fuzz\n\nIf no tool is already installed, install one.\n'),
        'utf8',
      );
      assert.equal(checkLanguageNotesContent(tmp).ok, false, 'installing PBT tool must fail');
      fs.writeFileSync(goNoteAbs, origGo, 'utf8');

      // 2. Adding a non-md file to languages/ must fail
      const extraFile = path.join(tmp, CANONICAL_SKILL_REL, LANG_DIR_REL, 'evil.sh');
      fs.writeFileSync(extraFile, '#!/bin/sh\n', 'utf8');
      assert.equal(checkLanguageNotesContent(tmp).ok, false, 'non-md file in languages/ must fail');
      fs.unlinkSync(extraFile);

      // 3. Bare path text instead of Markdown link in verification.md must fail
      const verAbs = path.join(tmp, CANONICAL_SKILL_REL, VERIFICATION_REL);
      const origVer = readUtf8(verAbs);
      fs.writeFileSync(verAbs, origVer.replace('[Go](languages/go.md)', 'languages/go.md'), 'utf8');
      assert.equal(checkLanguageNotesContent(tmp).ok, false, 'bare path instead of Markdown link must fail');
      fs.writeFileSync(verAbs, origVer, 'utf8');

      // 4. Backlink resolving to a different host's verification.md must fail
      fs.writeFileSync(
        goNoteAbs,
        origGo.replace('../verification.md', '../../../../.cursor/skills/sdd/references/verification.md'),
        'utf8',
      );
      assert.equal(checkLanguageNotesContent(tmp).ok, false, 'wrong-host backlink must fail');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
