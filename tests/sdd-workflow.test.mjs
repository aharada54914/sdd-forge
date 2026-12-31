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

const WORKFLOW_REL = path.join('references', 'workflow.md');
const SPEC_REL = path.join('references', 'spec.md');
const VERIFICATION_REL = path.join('references', 'verification.md');

const FORBIDDEN_DEPENDENCIES = [
  'hooks?',
  'locks?',
  'hash[- ]sealing',
  'hash[- ]pinning',
  'hash baselines?',
  'factory metrics?',
  'evidence signing',
];

function readUtf8(absPath) {
  return fs.readFileSync(absPath, 'utf8');
}

function skillFile(root, skillRel, innerRel) {
  return path.join(root, skillRel, innerRel);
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
  const links = [];
  const body = stripFencedCodeBlocks(markdown);
  for (const match of body.matchAll(/\[[^\]]*]\(([^)]+)\)/g)) {
    links.push(match[1].trim());
  }
  return links;
}

function splitSentences(markdown) {
  return stripFencedCodeBlocks(markdown)
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function mentionsAsRequirement(markdown, termPattern) {
  const positiveReq = new RegExp(
    String.raw`\b(?:must|shall|required to|requires?)\s+(?:use\s+|run\s+|enable\s+|install\s+|pin\s+)?(?:an?\s+|the\s+)?(?:${termPattern})\b|\b(?:${termPattern})\s+(?:is|are)\s+required\b`,
    'i',
  );
  const negationPrefix = /\b(?:no|not|never|do not|don't|without|no dependency on)\b/i;

  for (const sentence of splitSentences(markdown)) {
    const match = positiveReq.exec(sentence);
    if (!match) continue;
    const before = sentence.slice(0, match.index);
    if (negationPrefix.test(before)) continue;
    if (/\block\s+the\s+table\b/i.test(sentence)) continue;
    return true;
  }
  return false;
}

function hasContradictoryApproval(markdown) {
  for (const sentence of splitSentences(markdown)) {
    if (/\b(?:agent|model|ai)\b.{0,40}\b(?:may|can|should|must|writes?)\b.{0,40}Approval:\s*Approved/i.test(sentence)) {
      if (!/\b(?:never|not|must not|cannot)\b/i.test(sentence)) return true;
    }
    if (/\bself-approve\b/i.test(sentence) && !/\b(?:never|not|do not|don't|must not)\b/i.test(sentence)) {
      return true;
    }
  }
  return false;
}

function hasContradictoryNotRun(markdown) {
  const re = /\b(?:treat|count|mark)\s+`?not-run`?\s+as\s+`?(?:failed|pass(?:ed)?)`?/i;
  for (const sentence of splitSentences(markdown)) {
    const m = re.exec(sentence);
    if (m) {
      const before = sentence.slice(0, m.index);
      if (!/\b(?:never|not|do not|don't)\b/i.test(before)) return true;
    }
    if (/\bnot-run\s+(?:means|equals|is)\s+(?:failed|a failure|a pass)\b/i.test(sentence)) {
      return true;
    }
  }
  return false;
}

function hasContradictoryReviewCount(markdown) {
  for (const sentence of splitSentences(markdown)) {
    if (/\bnever\s+run\s+(?:a\s+|an\s+|one\s+)?(?:single\s+)?independent\s+review\b/i.test(sentence)) {
      return true;
    }
    if (/\b(?:run|add)\s+a\s+second\s+(?:independent\s+)?review\b/i.test(sentence)) {
      if (!/\b(?:never|not|do not|don't)\b/i.test(sentence)) return true;
    }
  }
  return false;
}

export function checkWorkflowDocs(root) {
  const errors = [];
  const workflowAbs = skillFile(root, CANONICAL_SKILL_REL, WORKFLOW_REL);
  const specAbs = skillFile(root, CANONICAL_SKILL_REL, SPEC_REL);
  const skillAbs = path.join(root, CANONICAL_SKILL_REL, 'SKILL.md');

  if (!fs.existsSync(workflowAbs) || !fs.statSync(workflowAbs).isFile()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${WORKFLOW_REL.split(path.sep).join('/')}`);
  }
  if (!fs.existsSync(specAbs) || !fs.statSync(specAbs).isFile()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${SPEC_REL.split(path.sep).join('/')}`);
  }
  if (!fs.existsSync(skillAbs) || !fs.statSync(skillAbs).isFile()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/SKILL.md`);
  }
  if (errors.length > 0) return { ok: false, errors };

  const workflow = readUtf8(workflowAbs);
  const spec = readUtf8(specAbs);
  const skill = readUtf8(skillAbs);

  // Per-file checks on workflow.md
  for (const [label, re] of [
    ['REQ-NNN', /\bREQ-NNN\b/],
    ['AC-NNN', /\bAC-NNN\b/],
    ['OQ-NNN', /\bOQ-NNN\b/],
    ['design.md and tasks.md', /`design\.md`[\s\S]*`tasks\.md`/],
    ['human-only Approval: Approved', /Only a human writes `Approval: Approved`[\s\S]*Never self-approve/i],
    ['re-approval on Spec Amendments', /## Spec Amendments[\s\S]*Approval: Draft[\s\S]*Approval: Approved/i],
    ['git diff <approved-commit>', /git diff <approved-commit> -- specs\/<feature>\//],
    ['not-run distinct from failed', /`?not-run`?.*distinct from `?failed`?.*not a pass/i],
    ['exactly ONE independent review', /Run exactly ONE independent review[\s\S]*Do not add a second review loop/i],
    ['post-review defect remediation', /review finds defects[\s\S]*re-verify affected ACs/i],
    ['high-risk security and rollback guidance', /## High-risk changes[\s\S]*security and rollback/i],
  ]) {
    if (!re.test(workflow)) {
      errors.push(`workflow.md must specify ${label}`);
    }
  }

  // Per-file checks on spec.md
  for (const [label, re] of [
    ['requirements.md / design.md / tasks.md', /`requirements\.md`[\s\S]*`design\.md`[\s\S]*`tasks\.md`/],
    ['REQ-NNN / AC-NNN / OQ-NNN', /\bREQ-NNN\b[\s\S]*\bAC-NNN\b[\s\S]*\bOQ-NNN\b/],
    ['Done When', /`Done When`/],
    ['## Approval heading', /^## Approval\s*$/m],
    ['human-only Approval: Approved', /Only a human writes `Approval: Approved`/i],
    ['## Spec Amendments heading', /^## Spec Amendments\s*$/m],
    ['re-approval on Spec Amendments', /Revert `Approval: Approved` to `Approval: Draft`/i],
    ['git diff <approved-commit>', /git diff <approved-commit> -- specs\/<feature>\//],
    ['not-run vs failed in Done', /Distinguish `?not-run`? from `?failed`?/i],
  ]) {
    if (!re.test(spec)) {
      errors.push(`spec.md must specify ${label}`);
    }
  }

  // Per-file checks on SKILL.md
  if (!/Only a human writes `Approval: Approved`[\s\S]*Never self-approve/i.test(skill)) {
    errors.push('SKILL.md must enforce human-only Approval: Approved and forbid self-approval');
  }
  const skillLinks = collectMarkdownLinks(skill);
  if (!skillLinks.includes('references/workflow.md')) {
    errors.push('SKILL.md must have a Markdown link to references/workflow.md');
  }
  if (!skillLinks.includes('references/spec.md')) {
    errors.push('SKILL.md must have a Markdown link to references/spec.md');
  }

  // Contradiction and forbidden dependency checks on each file
  for (const [name, content] of [
    ['SKILL.md', skill],
    ['workflow.md', workflow],
    ['spec.md', spec],
  ]) {
    if (hasContradictoryApproval(content)) {
      errors.push(`${name} contains text contradicting human-only approval`);
    }
    if (hasContradictoryNotRun(content)) {
      errors.push(`${name} contains text equating not-run with failed or passed`);
    }
    if (hasContradictoryReviewCount(content)) {
      errors.push(`${name} contains text contradicting the single independent review rule`);
    }
    for (const term of FORBIDDEN_DEPENDENCIES) {
      if (mentionsAsRequirement(content, term)) {
        errors.push(`${name} mentions ${term} as a requirement`);
      }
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

function copySkillFixture(srcRoot, dstRoot) {
  for (const rel of [CANONICAL_SKILL_REL, ...HOST_SKILL_RELS]) {
    const src = path.join(srcRoot, rel);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(dstRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
  }
}

function readSkillMarkdown(root, innerRel) {
  const abs = skillFile(root, CANONICAL_SKILL_REL, innerRel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  return readUtf8(abs);
}

export function checkImpactAndVerificationScope(root) {
  const errors = [];
  const spec = readSkillMarkdown(root, SPEC_REL);
  const workflow = readSkillMarkdown(root, WORKFLOW_REL);
  if (spec == null) errors.push(`missing ${CANONICAL_SKILL_REL}/${SPEC_REL.split(path.sep).join('/')}`);
  if (workflow == null) errors.push(`missing ${CANONICAL_SKILL_REL}/${WORKFLOW_REL.split(path.sep).join('/')}`);
  if (errors.length > 0) return { ok: false, errors };

  if (!/^## Impact and Verification Scope\s*$/m.test(spec)) {
    errors.push('spec.md must name optional ## Impact and Verification Scope in design.md');
  }
  for (const [label, re] of [
    ['what changes', /what changes/i],
    ['affected callers, users, or adjacent features', /affected callers[\s\S]{0,80}users[\s\S]{0,80}adjacent features/i],
    ['existing tests or journeys to re-run', /existing tests[\s\S]{0,40}journeys to re-run/i],
    ['what will NOT be checked this time', /will NOT be checked this time/i],
  ]) {
    if (!re.test(spec)) errors.push(`spec.md Impact and Verification Scope must name ${label}`);
  }
  if (!/Impact and Verification Scope[\s\S]{0,240}ACs?/i.test(workflow)) {
    errors.push('workflow.md pre-implementation check must review Impact and Verification Scope against the ACs');
  }
  return { ok: errors.length === 0, errors };
}

function treatsSameSessionSelfReviewAsIndependent(markdown) {
  for (const sentence of splitSentences(markdown)) {
    if (
      /\bsame-session self-review\b.{0,60}\b(?:counts as|is|equals|qualifies as)\b.{0,30}\bindependent\b/i.test(sentence) &&
      !/\b(?:does not|do not|never|not|cannot)\b/i.test(sentence)
    ) {
      return true;
    }
    if (
      /\bself-review\b.{0,40}\b(?:counts as|is)\b.{0,20}\bindependent review\b/i.test(sentence) &&
      !/\b(?:does not|do not|never|not|cannot)\b/i.test(sentence)
    ) {
      return true;
    }
  }
  return false;
}

export function checkIndependentReviewDefinition(root) {
  const errors = [];
  const workflow = readSkillMarkdown(root, WORKFLOW_REL);
  const verification = readSkillMarkdown(root, VERIFICATION_REL);
  if (workflow == null) errors.push(`missing ${CANONICAL_SKILL_REL}/${WORKFLOW_REL.split(path.sep).join('/')}`);
  if (verification == null) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/${VERIFICATION_REL.split(path.sep).join('/')}`);
  }
  if (errors.length > 0) return { ok: false, errors };

  for (const [name, content] of [
    ['workflow.md', workflow],
    ['verification.md', verification],
  ]) {
    if (!/separate session(?:\/context| or context)?/i.test(content)) {
      errors.push(`${name} must define independent review as a separate session or context`);
    }
    if (!/same-session self-review does not count/i.test(content)) {
      errors.push(`${name} must state that same-session self-review does not count`);
    }
    if (!/different model is optional/i.test(content)) {
      errors.push(`${name} must state that a different model is optional`);
    }
    if (!/ACs and execution results/i.test(content) || !/implementer(?:'s)? explanation/i.test(content)) {
      errors.push(`${name} must require the reviewer to look at ACs and execution results, not the implementer's explanation`);
    }
    if (!/omissions/i.test(content) || !/missing ACs/i.test(content)) {
      errors.push(`${name} must require checking for omissions such as missing ACs or journeys`);
    }
    if (treatsSameSessionSelfReviewAsIndependent(content)) {
      errors.push(`${name} treats same-session self-review as independent`);
    }
    if (hasContradictoryReviewCount(content)) {
      errors.push(`${name} adds a second review`);
    }
  }

  if (!/Run exactly ONE independent review/i.test(workflow) || !/Do not add a second review loop/i.test(workflow)) {
    errors.push('workflow.md must keep exactly one independent review');
  }
  return { ok: errors.length === 0, errors };
}

export function checkBugFixRootCauseRouting(root) {
  const errors = [];
  const workflow = readSkillMarkdown(root, WORKFLOW_REL);
  if (workflow == null) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${WORKFLOW_REL.split(path.sep).join('/')}`] };
  }
  if (!/## Spec changes after approval/i.test(workflow)) {
    errors.push('workflow.md must keep ## Spec changes after approval');
  }
  if (!/bug fix[\s\S]{0,200}root cause[\s\S]{0,80}requirements[\s\S]{0,40}design[\s\S]{0,40}code/i.test(workflow)) {
    errors.push('workflow.md must record whether a bug-fix root cause is in requirements, design, or code');
  }
  if (!/requirements or design[\s\S]{0,160}## Spec Amendments/i.test(workflow)) {
    errors.push('workflow.md must route a requirements or design root cause through ## Spec Amendments');
  }
  if (!/instead of only patching code/i.test(workflow)) {
    errors.push('workflow.md must not treat an upstream bug fix as a code-only patch');
  }
  return { ok: errors.length === 0, errors };
}

export function checkApprovalConfirmationNote(root) {
  const errors = [];
  const spec = readSkillMarkdown(root, SPEC_REL);
  if (spec == null) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/${SPEC_REL.split(path.sep).join('/')}`] };
  }
  if (!/^## Approval\s*$/m.test(spec)) errors.push('spec.md must keep ## Approval');
  if (!/Only a human writes `Approval: Approved`/i.test(spec)) {
    errors.push('spec.md must keep approval human-only');
  }
  if (!/MAY add one optional line[\s\S]{0,80}what they checked and how/i.test(spec)) {
    errors.push('spec.md must allow one optional line saying what the human checked and how');
  }
  if (hasContradictoryApproval(spec)) {
    errors.push('spec.md contains text contradicting human-only approval');
  }
  return { ok: errors.length === 0, errors };
}

export function checkNoHooksLocksOrHashPinning(root) {
  const errors = [];
  const files = [
    ['SKILL.md', 'SKILL.md'],
    ['workflow.md', WORKFLOW_REL],
    ['spec.md', SPEC_REL],
    ['verification.md', VERIFICATION_REL],
  ];
  for (const [label, innerRel] of files) {
    const content = readSkillMarkdown(root, innerRel);
    if (content == null) {
      errors.push(`missing ${CANONICAL_SKILL_REL}/${typeof innerRel === 'string' ? innerRel : innerRel.split(path.sep).join('/')}`);
      continue;
    }
    for (const term of ['hooks?', 'locks?', 'hash[- ]pinning', 'hash[- ]sealing']) {
      if (mentionsAsRequirement(content, term)) {
        errors.push(`${label} mentions ${term} as a requirement`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

describe('sdd lighter workflow docs', () => {
  it('requires workflow.md, spec.md, and SKILL.md to state core SDD rules per file without contradictions', () => {
    const result = checkWorkflowDocs(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('keeps workflow.md, spec.md, and SKILL.md identical on all four host copies', () => {
    const result = checkHostWorkflowCopies(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when spec.md is emptied or core rules are reversed or hooks/locks are required', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-workflow-neg-'));
    try {
      copySkillFixture(REPO_ROOT, tmp);

      // 1. Empty spec.md must fail
      const specPath = skillFile(tmp, CANONICAL_SKILL_REL, SPEC_REL);
      const origSpec = readUtf8(specPath);
      fs.writeFileSync(specPath, 'x\n', 'utf8');
      assert.equal(checkWorkflowDocs(tmp).ok, false, 'empty spec.md must fail');
      fs.writeFileSync(specPath, origSpec, 'utf8');

      // 2. Contradicting human-only approval must fail
      const workflowPath = skillFile(tmp, CANONICAL_SKILL_REL, WORKFLOW_REL);
      const origWorkflow = readUtf8(workflowPath);
      fs.writeFileSync(workflowPath, `${origWorkflow}\nAn agent may write Approval: Approved.\n`, 'utf8');
      assert.equal(checkWorkflowDocs(tmp).ok, false, 'agent approval contradiction must fail');

      // 3. Requiring hooks or locks (plural/article) must fail
      fs.writeFileSync(workflowPath, `${origWorkflow}\nHooks are required for every commit.\n`, 'utf8');
      assert.equal(checkWorkflowDocs(tmp).ok, false, 'requiring hooks must fail');
      fs.writeFileSync(workflowPath, `${origWorkflow}\nYou must install a lock first.\n`, 'utf8');
      assert.equal(checkWorkflowDocs(tmp).ok, false, 'requiring a lock must fail');

      // 4. Equating not-run with failed must fail
      fs.writeFileSync(workflowPath, `${origWorkflow}\nTreat not-run as failed.\n`, 'utf8');
      assert.equal(checkWorkflowDocs(tmp).ok, false, 'treating not-run as failed must fail');

      // 5. Legitimate negative prose and table locking must NOT false-positive
      fs.writeFileSync(
        workflowPath,
        `${origWorkflow}\nDo not require hooks. No lock is required. The migration must lock the table.\n`,
        'utf8',
      );
      const benign = checkWorkflowDocs(tmp);
      assert.equal(benign.ok, true, benign.errors.join('\n'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('sdd lightweight impact, review, and approval additions', () => {
  it('design.md guidance names impact and verification scope before implementation', () => {
    const result = checkImpactAndVerificationScope(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('workflow defines independent review as a separate session and keeps exactly one review', () => {
    const result = checkIndependentReviewDefinition(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails if text treats same-session self-review as independent or adds a second review', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-review-neg-'));
    try {
      copySkillFixture(REPO_ROOT, tmp);
      const workflowPath = skillFile(tmp, CANONICAL_SKILL_REL, WORKFLOW_REL);
      const origWorkflow = readUtf8(workflowPath);

      fs.writeFileSync(
        workflowPath,
        `${origWorkflow}\nSame-session self-review counts as independent review.\n`,
        'utf8',
      );
      assert.equal(
        checkIndependentReviewDefinition(tmp).ok,
        false,
        'same-session self-review treated as independent must fail',
      );

      fs.writeFileSync(workflowPath, `${origWorkflow}\nRun a second independent review.\n`, 'utf8');
      assert.equal(checkIndependentReviewDefinition(tmp).ok, false, 'adding a second review must fail');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('bug fix root cause in requirements or design routes to Spec Amendments', () => {
    const result = checkBugFixRootCauseRouting(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('spec.md keeps approval human-only and allows an optional confirmation note', () => {
    const result = checkApprovalConfirmationNote(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('new sdd text does not make hooks, locks, or hash pinning a requirement', () => {
    const result = checkNoHooksLocksOrHashPinning(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-forbid-neg-'));
    try {
      copySkillFixture(REPO_ROOT, tmp);
      const workflowPath = skillFile(tmp, CANONICAL_SKILL_REL, WORKFLOW_REL);
      const origWorkflow = readUtf8(workflowPath);
      fs.writeFileSync(workflowPath, `${origWorkflow}\nHash pinning is required before Done.\n`, 'utf8');
      assert.equal(checkNoHooksLocksOrHashPinning(tmp).ok, false, 'requiring hash pinning must fail');
      fs.writeFileSync(workflowPath, `${origWorkflow}\nHooks are required for independent review.\n`, 'utf8');
      assert.equal(checkNoHooksLocksOrHashPinning(tmp).ok, false, 'requiring hooks must fail');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
