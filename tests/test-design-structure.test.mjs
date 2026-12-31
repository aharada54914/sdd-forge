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

const VERIFICATION_REL = path.join('references', 'verification.md');
const SPEC_REL = path.join('references', 'spec.md');
const FEATURE_BUCKETS = ['smoke', 'journey', 'failure-recovery'];
const EXPECTED_FEATURE_FILES = ['README.md', 'failure-recovery.md', 'journey.md', 'smoke.md'];
const REQUIRED_FEATURE_HEADINGS = [
  /^##[ \t]+Sub-features[ \t]*$/m,
  /^##[ \t]+How to get to it \(user POV\)[ \t]*$/m,
  /^##[ \t]+Driving it with .+$/m,
  /^##[ \t]+Gotchas[ \t]*$/m,
];
const IGNORED_ENTRIES = new Set(['.DS_Store']);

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

function collectMarkdownLinks(markdown) {
  const body = stripFencedCodeBlocks(markdown);
  return [...body.matchAll(/\[[^\]]*]\(([^)]+)\)/g)].map((m) => m[1].trim());
}

export function checkVerificationDesign(root) {
  const errors = [];
  const canonicalAbs = path.join(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
  if (!fs.existsSync(canonicalAbs) || !fs.statSync(canonicalAbs).isFile()) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`] };
  }
  const text = stripFencedCodeBlocks(readUtf8(canonicalAbs));

  for (const [label, re] of [
    ['layer selection by where a break hurts most', /Choose (?:the|test) layers? by where a break hurts most/i],
    ['AC-derived journey coverage as reached / target', /Derive user journeys from the ACs[\s\S]*reached\s*\/\s*target/i],
    ['forbid percentage when denominator is unknown', /denominator is unknown[\s\S]*(?:do not output|never emit|do not emit) a percentage/i],
    ['exploratory findings stay candidates until reproduced and automated', /Findings from exploratory testing stay candidates until reproduced and automated/i],
    ['history proposals based on diffs of human fix commits', /Base them on diffs of human fix commits/i],
    ['exclude mistakes static analysis already catches', /Exclude mistakes static analysis already catches/i],
    ['keep one proposal per commit', /Keep one proposal per commit/i],
    ['classify against the same reference case as intended fix / regression / rewording', /same reference case[\s\S]*intended fix[\s\S]*regression[\s\S]*rewording/i],
    ['adoption decided by a human', /Adoption is decided by a human/i],
  ]) {
    if (!re.test(text)) {
      errors.push(`verification.md must state: ${label}`);
    }
  }

  for (const [label, forbiddenRe] of [
    ['do not base on human fix commits', /do not base them on (?:diffs of )?human fix commits/i],
    ['include mistakes static analysis catches', /\binclude mistakes static analysis already catches\b/i],
    ['never keep one proposal per commit', /\bnever keep one proposal per commit\b/i],
    ['adoption not decided by human', /adoption is not decided by a human/i],
  ]) {
    if (forbiddenRe.test(text)) {
      errors.push(`verification.md contains inverted rule: ${label}`);
    }
  }

  for (const bucket of FEATURE_BUCKETS) {
    if (!new RegExp(`\`${bucket}\``).test(text)) {
      errors.push(`verification.md must name features/ bucket \`${bucket}\``);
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
    const hostAbs = path.join(root, hostRel);
    const featuresAbs = path.join(hostAbs, 'features');
    if (!fs.existsSync(featuresAbs) || !fs.statSync(featuresAbs).isDirectory()) {
      errors.push(`missing ${hostRel}/features/`);
      continue;
    }

    const presentEntries = fs
      .readdirSync(featuresAbs)
      .filter((name) => !IGNORED_ENTRIES.has(name))
      .sort();
    if (presentEntries.join('\n') !== EXPECTED_FEATURE_FILES.join('\n')) {
      errors.push(
        `${hostRel}/features/ must contain exactly ${EXPECTED_FEATURE_FILES.join(', ')}; found ${presentEntries.join(', ') || '(none)'}`,
      );
    }

    const readmeAbs = path.join(featuresAbs, 'README.md');
    const readmeLinks = fs.existsSync(readmeAbs) ? collectMarkdownLinks(readUtf8(readmeAbs)) : [];
    const skillAbs = path.join(hostAbs, 'SKILL.md');
    const skillLinks = fs.existsSync(skillAbs) ? collectMarkdownLinks(readUtf8(skillAbs)) : [];

    for (const bucket of FEATURE_BUCKETS) {
      const fileAbs = path.join(featuresAbs, `${bucket}.md`);
      if (!fs.existsSync(fileAbs) || !fs.statSync(fileAbs).isFile()) {
        errors.push(`missing ${hostRel}/features/${bucket}.md`);
        continue;
      }
      const body = stripFencedCodeBlocks(readUtf8(fileAbs));
      for (const headingRe of REQUIRED_FEATURE_HEADINGS) {
        if (!headingRe.test(body)) {
          errors.push(`${hostRel}/features/${bucket}.md is missing required heading matching ${headingRe}`);
        }
      }
      if (!readmeLinks.some((l) => l === `./${bucket}.md` || l === `${bucket}.md`)) {
        errors.push(`${hostRel}/features/README.md must link to ${bucket}.md`);
      }
      if (!skillLinks.includes(`features/${bucket}.md`)) {
        errors.push(`${hostRel}/SKILL.md must link to features/${bucket}.md`);
      }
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

  const evidenceAbs = path.join(root, 'reports', 'verify-sdd', 'evidence.md');
  if (fs.existsSync(evidenceAbs) && fs.statSync(evidenceAbs).isFile()) {
    const evidence = readUtf8(evidenceAbs);
    for (const bucket of FEATURE_BUCKETS) {
      if (!new RegExp(`\\b${bucket}\\b`).test(evidence)) {
        errors.push(`reports/verify-sdd/evidence.md must record current feature bucket "${bucket}"`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function splitSentences(markdown) {
  return stripFencedCodeBlocks(markdown)
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function checkVerifiedReporting(root) {
  const errors = [];
  const verAbs = path.join(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
  const specAbs = path.join(root, CANONICAL_SKILL_REL, SPEC_REL);
  if (!fs.existsSync(verAbs) || !fs.statSync(verAbs).isFile()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`);
  }
  if (!fs.existsSync(specAbs) || !fs.statSync(specAbs).isFile()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${toPosix(SPEC_REL)}`);
  }
  if (errors.length > 0) return { ok: false, errors };

  const verification = stripFencedCodeBlocks(readUtf8(verAbs));
  const spec = stripFencedCodeBlocks(readUtf8(specAbs));

  if (!/`passed`, `failed`, or `not-run`/.test(verification) && !/passed.*failed.*not-run/i.test(verification)) {
    errors.push('verification.md must keep per-AC passed / failed / not-run reporting');
  }
  if (!/not-run[\s\S]{0,40}failed|failed[\s\S]{0,40}not-run/i.test(verification)) {
    errors.push('verification.md must keep not-run distinct from failed');
  }
  for (const [label, re] of [
    ['verified', /\bverified\b/i],
    ['unverified (with reason)', /unverified[\s\S]{0,40}reason/i],
    ['out of scope', /out of scope/i],
  ]) {
    if (!re.test(verification)) errors.push(`verification.md must end the report with ${label}`);
    if (!re.test(spec)) errors.push(`spec.md Done must keep ${label} distinct`);
  }
  if (!/Distinguish `?not-run`? from `?failed`?/i.test(spec)) {
    errors.push('spec.md Done must keep not-run distinct from failed');
  }
  for (const sentence of splitSentences(`${verification}\n${spec}`)) {
    if (/\b(?:treat|count|mark)\s+`?not-run`?\s+as\s+`?(?:failed|pass(?:ed)?|verified)`?/i.test(sentence)) {
      if (!/\b(?:never|not|do not|don't)\b/i.test(sentence)) {
        errors.push('reporting text equates not-run with failed, passed, or verified');
      }
    }
    if (/\bout of scope\b.{0,40}\b(?:means|equals|is)\b.{0,20}\b(?:failed|verified)\b/i.test(sentence)) {
      errors.push('reporting text collapses out of scope into failed or verified');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function checkAgentWrittenTestsEvidence(root) {
  const errors = [];
  const verAbs = path.join(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
  if (!fs.existsSync(verAbs) || !fs.statSync(verAbs).isFile()) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`] };
  }
  const text = stripFencedCodeBlocks(readUtf8(verAbs));
  if (!/same-session agent-written tests are supporting evidence only/i.test(text)) {
    errors.push('verification.md must treat same-session agent-written tests as supporting evidence only');
  }
  if (!/AC-derived observation or the independent review/i.test(text)) {
    errors.push('verification.md must combine agent-written tests with AC-derived observation or the independent review');
  }
  if (!/rewritten to match the implementation/i.test(text)) {
    errors.push('verification.md must report if a test was rewritten to match the implementation');
  }
  for (const sentence of splitSentences(text)) {
    if (
      /same-session agent-written tests.{0,40}(?:are|count as|serve as).{0,20}(?:sole|only) evidence/i.test(sentence) &&
      !/\b(?:not|never|do not|don't)\b/i.test(sentence)
    ) {
      errors.push('verification.md treats same-session agent-written tests as sole evidence');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function checkPastDefectRecordShape(root) {
  const errors = [];
  const verAbs = path.join(root, CANONICAL_SKILL_REL, VERIFICATION_REL);
  if (!fs.existsSync(verAbs) || !fs.statSync(verAbs).isFile()) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${toPosix(VERIFICATION_REL)}`] };
  }
  const text = stripFencedCodeBlocks(readUtf8(verAbs));
  for (const [label, re] of [
    ['symptom', /\bsymptom\b/i],
    ['trigger condition', /trigger condition/i],
    ['root-cause location', /root-cause location/i],
    ['fix', /\bfix\b/i],
    ['recurrence prevention', /recurrence prevention/i],
  ]) {
    if (!re.test(text)) errors.push(`verification.md past-defect record must include ${label}`);
  }
  if (!/consistent (?:record )?shape/i.test(text) && !/one consistent shape/i.test(text)) {
    errors.push('verification.md must require one consistent past-defect record shape');
  }
  if (!/do not auto-update|no auto-updated ledger/i.test(text)) {
    errors.push('verification.md must forbid an auto-updated defect ledger');
  }
  return { ok: errors.length === 0, errors };
}

function copyTestDesignFixture(srcRoot, dstRoot) {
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

describe('sdd common test design', () => {
  it('requires verification.md to cover layer choice, reached/target coverage, exploratory candidates, and human-adopted history proposals', () => {
    const result = checkVerificationDesign(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('splits verify-sdd features into smoke, journey, and failure-recovery on all four host copies', () => {
    const result = checkVerifySddFeatureSplit(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when feature files are removed, legacy files reappear, or verification.md rules are inverted', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-test-design-neg-'));
    try {
      copyTestDesignFixture(REPO_ROOT, tmp);

      // 1. Deleting all 3 bucket files across all 4 hosts (leaving README.md) must fail
      for (const hostRel of VERIFY_SDD_HOST_RELS) {
        for (const bucket of FEATURE_BUCKETS) {
          fs.unlinkSync(path.join(tmp, hostRel, 'features', `${bucket}.md`));
        }
      }
      assert.equal(checkVerifySddFeatureSplit(tmp).ok, false, 'deleting all 3 feature files must fail');

      // Restore fixture and test legacy file reappearance
      copyTestDesignFixture(REPO_ROOT, tmp);
      for (const hostRel of VERIFY_SDD_HOST_RELS) {
        fs.writeFileSync(path.join(tmp, hostRel, 'features', 'plugin.distribution.md'), '# legacy\n', 'utf8');
      }
      assert.equal(checkVerifySddFeatureSplit(tmp).ok, false, 'legacy feature file must fail');

      // 3. Inverting verification.md rule must fail
      const verAbs = path.join(tmp, CANONICAL_SKILL_REL, VERIFICATION_REL);
      const origVer = readUtf8(verAbs);
      fs.writeFileSync(
        verAbs,
        origVer.replace('Exclude mistakes static analysis already catches.', 'Include mistakes static analysis already catches.'),
        'utf8',
      );
      assert.equal(checkVerificationDesign(tmp).ok, false, 'inverted static analysis rule must fail');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('sdd lightweight verification reporting additions', () => {
  it('verification.md keeps verified, unverified and out-of-scope reporting distinct', () => {
    const result = checkVerifiedReporting(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('verification.md does not treat same-session agent-written tests as sole evidence', () => {
    const result = checkAgentWrittenTestsEvidence(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-agent-tests-neg-'));
    try {
      copyTestDesignFixture(REPO_ROOT, tmp);
      const verAbs = path.join(tmp, CANONICAL_SKILL_REL, VERIFICATION_REL);
      const origVer = readUtf8(verAbs);
      fs.writeFileSync(
        verAbs,
        `${origVer}\nSame-session agent-written tests are sole evidence.\n`,
        'utf8',
      );
      assert.equal(
        checkAgentWrittenTestsEvidence(tmp).ok,
        false,
        'treating same-session agent-written tests as sole evidence must fail',
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('past defects use a consistent record shape', () => {
    const result = checkPastDefectRecordShape(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });
});
