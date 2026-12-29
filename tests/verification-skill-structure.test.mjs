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
export const VERIFY_SDD_HOST_RELS = [
  '.cursor/skills/verify-sdd',
  '.claude/skills/verify-sdd',
  '.agents/skills/verify-sdd',
  '.github/skills/verify-sdd',
];

const REQUIRED_SECTIONS = ['Launch', 'Doctor', 'Drive', 'Evidence', 'Cleanup', 'Helpers'];
const REFERENCE_FILES = [
  path.join('references', 'verification-skill.md'),
  path.join('references', 'formal-verification.md'),
];

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function walkFiles(absDir, relBase = '') {
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(abs, rel));
    else out.push(rel);
  }
  return out.sort();
}

function hasHeading(markdown, title) {
  const pattern = new RegExp(`^##\\s+${title}\\s*$`, 'm');
  return pattern.test(markdown);
}

function evidenceRecordExists(root, skillAbs) {
  const candidates = [
    path.join(skillAbs, 'evidence.md'),
    path.join(skillAbs, 'EVIDENCE.md'),
    path.join(root, 'reports', 'verify-sdd', 'evidence.md'),
  ];
  return candidates.some((abs) => fs.existsSync(abs) && fs.statSync(abs).isFile());
}

export function checkReferenceFiles(root) {
  const errors = [];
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
      if (!text.includes('DRAFT')) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must mention the DRAFT marker`);
      }
      for (const hostPath of [
        '.cursor/skills/verify-<app>/',
        '.claude/skills/verify-<app>/',
        '.agents/skills/verify-<app>/',
        '.github/skills/verify-<app>/',
      ]) {
        if (!text.includes(hostPath)) {
          errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must name host path ${hostPath}`);
        }
      }
      if (/sdd\/skills\//.test(text) && !/never.{0,40}sdd\/skills\//i.test(text)) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must forbid a custom sdd/skills/ folder`);
      }
    }
    if (posixRel.endsWith('formal-verification.md')) {
      if (!/commit/i.test(text)) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must record the commit checked`);
      }
      if (/sha256/i.test(text) && !/(?:no|not|never).{0,40}sha256/i.test(text)) {
        errors.push(`${CANONICAL_SKILL_REL}/${posixRel} must not require sha256 pinning of source files`);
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
    for (const section of REQUIRED_SECTIONS) {
      if (!hasHeading(skill, section)) {
        errors.push(`${hostRel}/SKILL.md is missing ## ${section}`);
      }
    }
    const featuresAbs = path.join(hostAbs, 'features');
    if (!fs.existsSync(featuresAbs) || !fs.statSync(featuresAbs).isDirectory()) {
      errors.push(`missing ${hostRel}/features/`);
    } else {
      const featureFiles = walkFiles(featuresAbs).filter((rel) => rel.endsWith('.md'));
      if (featureFiles.length === 0) {
        errors.push(`${hostRel}/features/ is empty`);
      }
    }
    const draftPresent = /\bDRAFT\b/.test(skill);
    const evidencePresent = evidenceRecordExists(root, hostAbs);
    if (!draftPresent && !evidencePresent) {
      errors.push(`${hostRel}/SKILL.md must keep the DRAFT marker unless an evidence record exists`);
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

describe('sdd verification skill structure', () => {
  it('requires verification-skill.md and formal-verification.md on the canonical skill and host copies', () => {
    const result = checkReferenceFiles(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('requires verify-sdd at all four host paths with Launch/Doctor/Drive/Evidence/Cleanup/Helpers and a non-empty features map', () => {
    const result = checkVerifySdd(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });
});
