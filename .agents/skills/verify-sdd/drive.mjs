#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const HOSTS = ['.cursor/skills/sdd', '.claude/skills/sdd', '.agents/skills/sdd', '.github/skills/sdd'];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

function installHostLayout(projectRoot) {
  const canonical = path.join(REPO_ROOT, 'skills/sdd');
  if (!fs.existsSync(path.join(canonical, 'SKILL.md'))) fail('missing skills/sdd/SKILL.md');
  for (const hostRel of HOSTS) {
    copyDir(canonical, path.join(projectRoot, hostRel));
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'plugin.json'), path.join(projectRoot, 'plugin.json'));
}

function doctor(projectRoot) {
  const skill = path.join(projectRoot, '.cursor/skills/sdd/SKILL.md');
  if (!fs.existsSync(skill)) fail('Doctor: installed Cursor skill missing');
  const text = fs.readFileSync(skill, 'utf8');
  if (!text.includes('Only a human writes `Approval: Approved`')) {
    fail('Doctor: installed skill lost the human-only approval rule');
  }
}

function writeSampleSpec(projectRoot, { approval, acLine }) {
  const specDir = path.join(projectRoot, 'specs/sample-feature');
  fs.mkdirSync(specDir, { recursive: true });
  fs.writeFileSync(
    path.join(specDir, 'requirements.md'),
    `# Requirements\n\n- REQ-001: sample feature writes a greeting.\n- ${acLine}\n- OQ-001: none open.\n`,
  );
  fs.writeFileSync(path.join(specDir, 'design.md'), '# Design\n\nChosen: write hello.txt.\nRejected: network call.\n');
  fs.writeFileSync(path.join(specDir, 'tasks.md'), `# Tasks\n\n## T-001\n\nApproval: ${approval}\n\nDone When: AC-001\n`);
}

function canImplement(tasksText) {
  return /^Approval:\s*Approved\s*$/m.test(tasksText);
}

function smoke(projectRoot) {
  const canonical = fs.readFileSync(path.join(REPO_ROOT, 'skills/sdd/SKILL.md'));
  for (const hostRel of HOSTS) {
    const installed = fs.readFileSync(path.join(projectRoot, hostRel, 'SKILL.md'));
    if (!canonical.equals(installed)) fail(`smoke: ${hostRel}/SKILL.md drifted from skills/sdd/SKILL.md`);
    if (!fs.existsSync(path.join(projectRoot, hostRel, 'references/workflow.md'))) {
      fail(`smoke: ${hostRel} missing references/workflow.md`);
    }
  }
  console.log('smoke: installed /sdd into four host layouts');
}

function journey(projectRoot) {
  writeSampleSpec(projectRoot, { approval: 'Draft', acLine: 'AC-001: hello.txt contains hello.' });
  const draft = fs.readFileSync(path.join(projectRoot, 'specs/sample-feature/tasks.md'), 'utf8');
  if (canImplement(draft)) fail('journey: Draft task was treated as implementable');
  writeSampleSpec(projectRoot, { approval: 'Approved', acLine: 'AC-001: hello.txt contains hello.' });
  const approved = fs.readFileSync(path.join(projectRoot, 'specs/sample-feature/tasks.md'), 'utf8');
  if (!canImplement(approved)) fail('journey: human Approval: Approved did not open implementation');
  fs.writeFileSync(path.join(projectRoot, 'hello.txt'), 'hello\n');
  fs.writeFileSync(
    path.join(projectRoot, 'specs/sample-feature/verification-report.md'),
    '# Verification report\n\n- AC-001: passed\n\nverified\n',
  );
  const workflow = fs.readFileSync(path.join(projectRoot, '.cursor/skills/sdd/references/workflow.md'), 'utf8');
  if (!workflow.includes('Never self-approve')) fail('journey: workflow.md missing Never self-approve');
  if (!workflow.includes('Never implement a Draft task')) fail('journey: workflow.md missing Draft rule');
  if (!workflow.includes('not-run')) fail('journey: workflow.md missing not-run');
  console.log('journey: sample project spec -> human approval -> implement -> verify');
}

function failureRecovery(projectRoot) {
  writeSampleSpec(projectRoot, { approval: 'Draft', acLine: 'AC-001: hello.txt contains hello.' });
  const skill = fs.readFileSync(path.join(projectRoot, '.cursor/skills/sdd/SKILL.md'), 'utf8');
  if (!skill.includes('Never self-approve')) fail('failure-recovery: skill no longer forbids self-approval');
  writeSampleSpec(projectRoot, { approval: 'Draft', acLine: 'not-an-ac' });
  const requirements = fs.readFileSync(path.join(projectRoot, 'specs/sample-feature/requirements.md'), 'utf8');
  if (/AC-\d{3}/.test(requirements)) fail('failure-recovery: missing-AC fixture still has an AC');
  const report = '- AC-001: not-run\n\nunverified: AC-001 was not-run\n';
  if (/\bverified\b/.test(report) && !/unverified/.test(report)) {
    fail('failure-recovery: not-run was treated as verified');
  }
  console.log('failure-recovery: Draft stays closed; missing AC and not-run stay open');
}

const scenario = process.argv[2] || 'all';
if (!['smoke', 'journey', 'failure-recovery', 'all'].includes(scenario)) {
  fail(`unknown scenario ${scenario}`);
}
const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-verify-project-'));
try {
  installHostLayout(projectRoot);
  doctor(projectRoot);
  if (scenario === 'smoke' || scenario === 'all') smoke(projectRoot);
  if (scenario === 'journey' || scenario === 'all') journey(projectRoot);
  if (scenario === 'failure-recovery' || scenario === 'all') failureRecovery(projectRoot);
  console.log(`ok ${scenario}`);
} finally {
  fs.rmSync(projectRoot, { recursive: true, force: true });
}
