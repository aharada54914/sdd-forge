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

const VERIFICATION_REL = path.join('references', 'verification.md');
const FEATURE_BUCKETS = ['smoke', 'journey', 'failure-recovery'];

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function readUtf8(absPath) {
  return fs.readFileSync(absPath, 'utf8');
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

export function checkVerificationDesign(root) {
  const errors = [];
  const canonicalAbs = path.join(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
  if (!fs.existsSync(canonicalAbs) || !fs.statSync(canonicalAbs).isFile()) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`] };
  }
  const text = readUtf8(canonicalAbs);

  if (!/where a break hurts most/i.test(text) && !/hurts most/i.test(text)) {
    errors.push('verification.md must choose test layers by where a break hurts most');
  }
  if (!/reached\s*\/\s*target/i.test(text)) {
    errors.push('verification.md must report journey coverage as reached / target');
  }
  if (!/do not output a percentage/i.test(text) && !/never emit a percentage/i.test(text) && !/do not emit a percentage/i.test(text)) {
    errors.push('verification.md must forbid a percentage when the denominator is unknown');
  }
  if (!/exploratory/i.test(text) || !/candidates until reproduced and automated/i.test(text)) {
    errors.push('verification.md must keep exploratory findings as candidates until reproduced and automated');
  }
  if (!/human fix commit/i.test(text) && !/diffs of human fix commits/i.test(text)) {
    errors.push('verification.md must base history proposals on diffs of human fix commits');
  }
  if (!/static analysis/i.test(text)) {
    errors.push('verification.md must exclude mistakes static analysis already catches');
  }
  if (!/one proposal per commit/i.test(text)) {
    errors.push('verification.md must keep one proposal per commit');
  }
  if (!/intended fix/i.test(text) || !/regression/i.test(text) || !/rewording/i.test(text)) {
    errors.push('verification.md must classify against the same reference case as intended fix / regression / rewording');
  }
  if (!/adoption is decided by a human/i.test(text) && !/a human decides adoption/i.test(text)) {
    errors.push('verification.md must leave adoption to a human');
  }
  for (const bucket of FEATURE_BUCKETS) {
    if (!text.includes(bucket)) {
      errors.push(`verification.md must mention features/ bucket ${bucket}`);
    }
  }

  const canonical = fs.readFileSync(canonicalAbs);
  for (const hostRel of HOST_SKILL_RELS) {
    const hostAbs = path.join(root, hostRel, VERIFICATION_REL);
    if (!fs.existsSync(hostAbs)) {
      errors.push(`missing ${hostRel}/${toPosix(VERIFICATION_REL)}`);
      continue;
    }
    if (!canonical.equals(fs.readFileSync(hostAbs))) {
      errors.push(`${hostRel}/${toPosix(VERIFICATION_REL)} is not byte-for-byte identical to ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function checkVerifySddFeatureSplit(root) {
  const errors = [];
  const canonicalRel = VERIFY_SDD_HOST_RELS[0];
  const canonicalAbs = path.join(root, canonicalRel);
  if (!fs.existsSync(canonicalAbs)) {
    return { ok: false, errors: [`missing ${canonicalRel}/`] };
  }
  const canonicalFiles = walkFiles(canonicalAbs);

  for (const hostRel of VERIFY_SDD_HOST_RELS) {
    const featuresAbs = path.join(root, hostRel, 'features');
    if (!fs.existsSync(featuresAbs) || !fs.statSync(featuresAbs).isDirectory()) {
      errors.push(`missing ${hostRel}/features/`);
      continue;
    }
    const names = fs.readdirSync(featuresAbs);
    const joined = names.join('\n').toLowerCase();
    const readmeAbs = path.join(featuresAbs, 'README.md');
    const readme = fs.existsSync(readmeAbs) ? readUtf8(readmeAbs).toLowerCase() : '';
    for (const bucket of FEATURE_BUCKETS) {
      const named = names.some((name) => name.toLowerCase().includes(bucket));
      if (!named && !readme.includes(bucket) && !joined.includes(bucket)) {
        errors.push(`${hostRel}/features/ must split into ${bucket}`);
      }
    }
    const hostAbs = path.join(root, hostRel);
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

describe('sdd common test design', () => {
  it('requires verification.md to cover layer choice, reached/target coverage, exploratory candidates, and human-adopted history proposals', () => {
    const result = checkVerificationDesign(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('splits verify-sdd features into smoke, journey, and failure-recovery on all four host copies', () => {
    const result = checkVerifySddFeatureSplit(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });
});
