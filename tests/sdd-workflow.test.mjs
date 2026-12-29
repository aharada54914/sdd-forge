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

const WORKFLOW_REL = path.join('references', 'workflow.md');
const SPEC_REL = path.join('references', 'spec.md');

const REQUIRED_TERMS = [
  'REQ',
  'AC',
  'OQ',
  'Spec Amendments',
  'Approval: Approved',
];

function readUtf8(absPath) {
  return fs.readFileSync(absPath, 'utf8');
}

function skillFile(root, skillRel, innerRel) {
  return path.join(root, skillRel, innerRel);
}

function combinedDocs(root) {
  const workflowAbs = skillFile(root, CANONICAL_SKILL_REL, WORKFLOW_REL);
  const specAbs = skillFile(root, CANONICAL_SKILL_REL, SPEC_REL);
  const parts = [];
  if (fs.existsSync(workflowAbs)) parts.push(readUtf8(workflowAbs));
  if (fs.existsSync(specAbs)) parts.push(readUtf8(specAbs));
  return parts.join('\n');
}

function mentionsAsRequirement(text, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const requirement = new RegExp(
    String.raw`(?:must|shall|required to|requires?)\s+(?:use\s+|run\s+|enable\s+)?${escaped}|${escaped}\s+(?:is|are)\s+required`,
    'i',
  );
  return requirement.test(text);
}

export function checkWorkflowDocs(root) {
  const errors = [];
  const workflowAbs = skillFile(root, CANONICAL_SKILL_REL, WORKFLOW_REL);
  const specAbs = skillFile(root, CANONICAL_SKILL_REL, SPEC_REL);

  if (!fs.existsSync(workflowAbs) || !fs.statSync(workflowAbs).isFile()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${WORKFLOW_REL.split(path.sep).join('/')}`);
  }
  if (!fs.existsSync(specAbs) || !fs.statSync(specAbs).isFile()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${SPEC_REL.split(path.sep).join('/')}`);
  }
  if (errors.length > 0) return { ok: false, errors };

  const workflow = readUtf8(workflowAbs);
  const spec = readUtf8(specAbs);
  const combined = `${workflow}\n${spec}`;

  for (const term of REQUIRED_TERMS) {
    if (!combined.includes(term)) {
      errors.push(`workflow.md and spec.md must mention ${term}`);
    }
  }

  if (!/only a human writes [`']?Approval: Approved/i.test(combined) &&
      !/Approval: Approved[`']? \(written ONLY by a human\)/i.test(combined) &&
      !/written ONLY by a human/i.test(combined)) {
    errors.push('docs must state that Approval: Approved is written only by a human');
  }

  if (!/not-run/i.test(combined) || !/\bfailed\b/i.test(combined)) {
    errors.push('docs must distinguish not-run from failed');
  }

  if (!/exactly ONE independent review/i.test(combined) &&
      !/exactly one independent review/i.test(combined) &&
      !/single independent review/i.test(combined)) {
    errors.push('docs must require exactly one independent review');
  }

  for (const term of ['hook', 'lock', 'hash-sealing', 'hash sealing']) {
    if (mentionsAsRequirement(combined, term)) {
      errors.push(`docs mention ${term} as a requirement`);
    }
  }

  const skillAbs = path.join(root, CANONICAL_SKILL_REL, 'SKILL.md');
  if (!fs.existsSync(skillAbs)) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/SKILL.md`);
  } else {
    const skill = readUtf8(skillAbs);
    if (!skill.includes('references/workflow.md')) {
      errors.push('SKILL.md must link to references/workflow.md');
    }
    if (!skill.includes('references/spec.md')) {
      errors.push('SKILL.md must link to references/spec.md');
    }
  }

  return { ok: errors.length === 0, errors };
}

export function checkHostWorkflowCopies(root) {
  const errors = [];
  for (const innerRel of [WORKFLOW_REL, SPEC_REL, 'SKILL.md']) {
    const canonicalAbs = skillFile(root, CANONICAL_SKILL_REL, innerRel);
    if (!fs.existsSync(canonicalAbs)) {
      errors.push(`missing ${CANONICAL_SKILL_REL}/${innerRel.split(path.sep).join('/')}`);
      continue;
    }
    const canonical = fs.readFileSync(canonicalAbs);
    for (const hostRel of HOST_SKILL_RELS) {
      const hostAbs = skillFile(root, hostRel, innerRel);
      if (!fs.existsSync(hostAbs)) {
        errors.push(`missing ${hostRel}/${innerRel.split(path.sep).join('/')}`);
        continue;
      }
      if (!canonical.equals(fs.readFileSync(hostAbs))) {
        errors.push(`${hostRel}/${innerRel.split(path.sep).join('/')} is not byte-for-byte identical to ${CANONICAL_SKILL_REL}/${innerRel.split(path.sep).join('/')}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

describe('sdd lighter workflow docs', () => {
  it('requires workflow.md and spec.md with REQ, AC, OQ, Spec Amendments, and human-only approval', () => {
    const result = checkWorkflowDocs(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('distinguishes not-run from failed and requires a single independent review', () => {
    const combined = combinedDocs(REPO_ROOT);
    assert.match(combined, /not-run/i);
    assert.match(combined, /\bfailed\b/i);
    assert.match(combined, /exactly ONE independent review|exactly one independent review|single independent review/i);
  });

  it('does not mention hook, lock, or hash-sealing as a requirement', () => {
    const combined = combinedDocs(REPO_ROOT);
    assert.ok(combined.length > 0, 'workflow.md and spec.md must exist');
    for (const term of ['hook', 'lock', 'hash-sealing', 'hash sealing']) {
      assert.equal(mentionsAsRequirement(combined, term), false, `${term} must not appear as a requirement`);
    }
  });

  it('keeps workflow.md, spec.md, and SKILL.md identical on all four host copies', () => {
    const result = checkHostWorkflowCopies(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });
});
