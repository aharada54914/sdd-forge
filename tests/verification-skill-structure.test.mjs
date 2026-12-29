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
export const VERIFY_SDD_HOST_RELS = [
  '.cursor/skills/verify-sdd',
  '.claude/skills/verify-sdd',
  '.agents/skills/verify-sdd',
  '.github/skills/verify-sdd',
];

const REQUIRED_SECTIONS = ['Launch', 'Doctor', 'Drive', 'Evidence', 'Cleanup', 'Helpers'];
const REQUIRED_FEATURE_HEADINGS = [
  /^##[ \t]+Sub-features[ \t]*$/m,
  /^##[ \t]+How to get to it \(user POV\)[ \t]*$/m,
  /^##[ \t]+Driving it with .+$/m,
  /^##[ \t]+Gotchas[ \t]*$/m,
];
const REFERENCE_FILES = [
  path.join('references', 'verification-skill.md'),
  path.join('references', 'formal-verification.md'),
];
const IGNORED_ENTRIES = new Set(['.DS_Store']);

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function walkFiles(absDir, relBase = '') {
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (IGNORED_ENTRIES.has(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(abs, rel));
    else out.push(rel);
  }
  return out.sort();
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

function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) return null;
  const fields = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sep = line.indexOf(':');
    if (sep <= 0) continue;
    const key = line.slice(0, sep).trim();
    const val = line.slice(sep + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    fields[key] = val;
  }
  return fields;
}

function collectMarkdownLinks(markdown) {
  const body = stripFencedCodeBlocks(markdown);
  return [...body.matchAll(/\[[^\]]*]\(([^)]+)\)/g)].map((m) => m[1].trim());
}

function splitSentences(markdown) {
  return stripFencedCodeBlocks(markdown)
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function hasNonEmptySection(markdown, title) {
  const stripped = stripFencedCodeBlocks(markdown);
  const lines = stripped.split(/\r?\n/);
  const headingRe = new RegExp(`^##[ \\t]+${title}[ \\t]*$`);
  const idx = lines.findIndex((line) => headingRe.test(line));
  if (idx === -1) return false;
  for (let i = idx + 1; i < lines.length; i += 1) {
    if (/^##[ \t]+/.test(lines[i])) break;
    if (lines[i].trim().length > 0) return true;
  }
  return false;
}

function findValidEvidence(root, skillAbs) {
  const candidates = [
    path.join(skillAbs, 'evidence.md'),
    path.join(skillAbs, 'EVIDENCE.md'),
    path.join(root, 'reports', 'verify-sdd', 'evidence.md'),
  ];
  for (const abs of candidates) {
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const text = fs.readFileSync(abs, 'utf8').trim();
    if (text.length === 0) continue;
    const hasExitZero = /Exit status:\s*0\b/i.test(text);
    const hasZeroFail = /\bfail\s+0\b/i.test(text);
    const hasCommit = /\bCommit:\s*[0-9a-f]{7,40}\b/i.test(text);
    if (hasExitZero && hasZeroFail && hasCommit) return true;
  }
  return false;
}

function everyMentionNegated(markdown, needleRe) {
  const sentences = splitSentences(markdown);
  let found = 0;
  for (const sentence of sentences) {
    if (!needleRe.test(sentence)) continue;
    found += 1;
    if (!/\b(?:no|not|never|do not|don't|forbid|avoid)\b/i.test(sentence)) {
      return { found, ok: false, offender: sentence };
    }
  }
  return { found, ok: found > 0, offender: null };
}

export function checkReferenceFiles(root) {
  const errors = [];
  const mainSkillAbs = path.join(root, CANONICAL_SKILL_REL, 'SKILL.md');
  if (!fs.existsSync(mainSkillAbs)) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/SKILL.md`);
  } else {
    const mainLinks = collectMarkdownLinks(fs.readFileSync(mainSkillAbs, 'utf8'));
    for (const ref of ['references/verification-skill.md', 'references/formal-verification.md']) {
      if (!mainLinks.includes(ref)) {
        errors.push(`${CANONICAL_SKILL_REL}/SKILL.md must link to ${ref}`);
      }
    }
  }

  for (const innerRel of REFERENCE_FILES) {
    const posixRel = toPosix(innerRel);
    const canonicalAbs = path.join(root, CANONICAL_SKILL_REL, innerRel);
    if (!fs.existsSync(canonicalAbs) || !fs.statSync(canonicalAbs).isFile()) {
      errors.push(`missing ${CANONICAL_SKILL_REL}/${posixRel}`);
      continue;
    }
    const canonical = fs.readFileSync(canonicalAbs);
    const text = canonical.toString('utf8');
    if (posixRel.endsWith('verification-skill.md')) {
      for (const section of REQUIRED_SECTIONS) {
        if (!text.includes(section)) {
          errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must mention ${section}`);
        }
      }
      if (!text.includes('features/')) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must mention features/`);
      }
      if (!/\bDRAFT\b/.test(text)) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must mention the DRAFT marker`);
      }
      for (const hostPath of [
        '.cursor/skills/verify/',
        '.cursor/skills/verify-<app>/',
        '.claude/skills/verify/',
        '.claude/skills/verify-<app>/',
        '.agents/skills/verify/',
        '.agents/skills/verify-<app>/',
        '.github/skills/verify/',
        '.github/skills/verify-<app>/',
      ]) {
        if (!text.includes(hostPath)) {
          errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must name host path ${hostPath}`);
        }
      }
      const sddSkillsBan = everyMentionNegated(text, /sdd\/skills\//i);
      if (!sddSkillsBan.ok) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must forbid a custom sdd/skills/ folder without contradictions`);
      }
    }
    if (posixRel.endsWith('formal-verification.md')) {
      if (!/\bcommit\b/i.test(text)) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must record the commit checked`);
      }
      if (!/\bmapping\b/i.test(text) || !/\bbounds\b/i.test(text) || !/\bassumptions\b/i.test(text)) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must require mapping, bounds, and assumptions`);
      }
      const shaBan = everyMentionNegated(text, /\bsha256\b/i);
      if (!shaBan.ok) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must forbid sha256 pinning of source files without contradictions`);
      }
    }
    for (const hostRel of HOST_SKILL_RELS) {
      const hostAbs = path.join(root, hostRel, innerRel);
      if (!fs.existsSync(hostAbs)) {
        errors.push(`missing ${hostRel}/${posixRel}`);
        continue;
      }
      if (!canonical.equals(fs.readFileSync(hostAbs))) {
        errors.push(`${hostRel}/${posixRel} is not byte-for-byte identical to ${CANONICAL_SKILL_REL}/${posixRel}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function checkVerifySdd(root) {
  const errors = [];
  const canonicalRel = VERIFY_SDD_HOST_RELS[0];
  const canonicalAbs = path.join(root, canonicalRel);
  if (!fs.existsSync(canonicalAbs) || !fs.statSync(canonicalAbs).isDirectory()) {
    return { ok: false, errors: [`missing ${canonicalRel}/`] };
  }

  const canonicalFiles = walkFiles(canonicalAbs);
  if (canonicalFiles.length === 0) {
    errors.push(`${canonicalRel}/ contains no files`);
  }

  for (const hostRel of VERIFY_SDD_HOST_RELS) {
    const hostAbs = path.join(root, hostRel);
    if (!fs.existsSync(hostAbs) || !fs.statSync(hostAbs).isDirectory()) {
      errors.push(`missing ${hostRel}/`);
      continue;
    }
    const skillAbs = path.join(hostAbs, 'SKILL.md');
    if (!fs.existsSync(skillAbs)) {
      errors.push(`missing ${hostRel}/SKILL.md`);
      continue;
    }
    const skill = fs.readFileSync(skillAbs, 'utf8');
    const fm = parseFrontmatter(skill);
    if (!fm || fm.name !== 'verify-sdd' || !fm.description) {
      errors.push(`${hostRel}/SKILL.md must have YAML frontmatter with name: verify-sdd and description`);
    }

    for (const section of REQUIRED_SECTIONS) {
      if (!hasNonEmptySection(skill, section)) {
        errors.push(`${hostRel}/SKILL.md is missing non-empty ## ${section}`);
      }
    }

    // Validate relative links in SKILL.md
    for (const link of collectMarkdownLinks(skill)) {
      const target = link.split('#')[0];
      if (!target || /^[a-z]+:/i.test(target)) continue;
      const resolved = path.resolve(hostAbs, target);
      const relToHost = toPosix(path.relative(hostAbs, resolved));
      if (relToHost.startsWith('..') || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        errors.push(`${hostRel}/SKILL.md links to missing file ${link}`);
      }
    }

    const featuresAbs = path.join(hostAbs, 'features');
    if (!fs.existsSync(featuresAbs) || !fs.statSync(featuresAbs).isDirectory()) {
      errors.push(`missing ${hostRel}/features/`);
    } else {
      const readmeAbs = path.join(featuresAbs, 'README.md');
      if (!fs.existsSync(readmeAbs) || !fs.statSync(readmeAbs).isFile()) {
        errors.push(`missing ${hostRel}/features/README.md`);
      } else {
        const readmeText = fs.readFileSync(readmeAbs, 'utf8');
        for (const link of collectMarkdownLinks(readmeText)) {
          const target = link.split('#')[0];
          if (!target || /^[a-z]+:/i.test(target)) continue;
          const resolved = path.resolve(featuresAbs, target);
          const relToFeatures = toPosix(path.relative(featuresAbs, resolved));
          if (relToFeatures.startsWith('..') || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
            errors.push(`${hostRel}/features/README.md links to missing file ${link}`);
          }
        }
      }
      const featureFiles = walkFiles(featuresAbs).filter(
        (rel) => rel.endsWith('.md') && path.basename(rel).toLowerCase() !== 'readme.md',
      );
      if (featureFiles.length === 0) {
        errors.push(`${hostRel}/features/ must contain at least one feature file besides README.md`);
      }
      for (const featRel of featureFiles) {
        const featBody = stripFencedCodeBlocks(fs.readFileSync(path.join(featuresAbs, featRel), 'utf8'));
        for (const headingRe of REQUIRED_FEATURE_HEADINGS) {
          if (!headingRe.test(featBody)) {
            errors.push(`${hostRel}/features/${featRel} is missing required heading matching ${headingRe}`);
          }
        }
      }
    }

    if (!skill.includes('node .cursor/skills/verify-sdd/drive.mjs') && hostRel === canonicalRel) {
      errors.push(`${hostRel}/SKILL.md Drive must install /sdd into a host layout with drive.mjs`);
    }
    if (hostRel === canonicalRel && !fs.existsSync(path.join(hostAbs, 'drive.mjs'))) {
      errors.push(`${hostRel}/drive.mjs is missing`);
    }

    const statusMatch = /^Status:[ \t]*(DRAFT|VERIFIED)[ \t]*$/m.exec(stripFencedCodeBlocks(skill));
    if (!statusMatch) {
      errors.push(`${hostRel}/SKILL.md must declare an explicit "Status: DRAFT" or "Status: VERIFIED" line`);
    } else if (statusMatch[1] === 'VERIFIED' && !findValidEvidence(root, hostAbs)) {
      errors.push(`${hostRel}/SKILL.md declares Status: VERIFIED without a valid evidence record (Commit, Exit status: 0, fail 0)`);
    }

    const hostFiles = walkFiles(hostAbs);
    if (canonicalFiles.join('\n') !== hostFiles.join('\n')) {
      errors.push(`${hostRel} file set differs from ${canonicalRel}`);
      continue;
    }
    for (const rel of canonicalFiles) {
      const left = fs.readFileSync(path.join(canonicalAbs, rel));
      const right = fs.readFileSync(path.join(hostAbs, rel));
      if (!left.equals(right)) {
        errors.push(`${hostRel}/${rel} is not byte-for-byte identical to ${canonicalRel}/${rel}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

function copyVerificationFixture(srcRoot, dstRoot) {
  const rels = [
    CANONICAL_SKILL_REL,
    ...HOST_SKILL_RELS,
    ...VERIFY_SDD_HOST_RELS,
    'reports/verify-sdd/evidence.md',
  ];
  for (const rel of rels) {
    const src = path.join(srcRoot, rel);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(dstRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
  }
}

describe('sdd verification skill structure', () => {
  it('requires verification-skill.md and formal-verification.md on the canonical skill and host copies', () => {
    const result = checkReferenceFiles(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('requires verify-sdd at all four host paths with valid frontmatter, sections, links, features, and verified evidence', () => {
    const result = checkVerifySdd(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when evidence is deleted or empty, frontmatter/features break, or forbidden rules are added', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-verify-neg-'));
    try {
      copyVerificationFixture(REPO_ROOT, tmp);

      // 1. Deleting evidence.md must fail even when prose mentions DRAFT
      const evidenceAbs = path.join(tmp, 'reports/verify-sdd/evidence.md');
      const origEvidence = fs.readFileSync(evidenceAbs, 'utf8');
      fs.unlinkSync(evidenceAbs);
      assert.equal(checkVerifySdd(tmp).ok, false, 'deleting evidence.md must fail for Status: VERIFIED');

      // 2. Empty evidence.md must fail
      fs.writeFileSync(evidenceAbs, '\n', 'utf8');
      assert.equal(checkVerifySdd(tmp).ok, false, 'empty evidence.md must fail for Status: VERIFIED');
      fs.writeFileSync(evidenceAbs, origEvidence, 'utf8');

      // 3. Removing frontmatter must fail
      const cursorSkillAbs = path.join(tmp, '.cursor/skills/verify-sdd/SKILL.md');
      const origSkill = fs.readFileSync(cursorSkillAbs, 'utf8');
      fs.writeFileSync(cursorSkillAbs, origSkill.replace(/^---[\s\S]*?---\r?\n/, ''), 'utf8');
      assert.equal(checkVerifySdd(tmp).ok, false, 'missing frontmatter must fail');

      // 4. Headings only inside fenced code blocks must fail
      fs.writeFileSync(
        cursorSkillAbs,
        '---\nname: verify-sdd\ndescription: x\n---\nStatus: DRAFT\n~~~\n## Launch\n## Doctor\n## Drive\n## Evidence\n## Cleanup\n## Helpers\n~~~\n',
        'utf8',
      );
      assert.equal(checkVerifySdd(tmp).ok, false, 'headings inside code fences must fail');
      fs.writeFileSync(cursorSkillAbs, origSkill, 'utf8');

      // 5. Contradictory sha256 requirement in formal-verification.md must fail
      const formalAbs = path.join(tmp, 'skills/sdd/references/formal-verification.md');
      const origFormal = fs.readFileSync(formalAbs, 'utf8');
      fs.writeFileSync(formalAbs, `${origFormal}\nYou must sha256-pin every source file.\n`, 'utf8');
      assert.equal(checkReferenceFiles(tmp).ok, false, 'contradictory sha256 pinning must fail');
      fs.writeFileSync(formalAbs, origFormal, 'utf8');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
