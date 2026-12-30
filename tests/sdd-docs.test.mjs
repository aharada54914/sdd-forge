import os from 'node:os';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const LINK_ROOTS = ['README.md', 'AGENTS.md', 'USERGUIDE.md', 'docs', 'skills'];
const CURRENT_DOCS = [
  'README.md',
  'AGENTS.md',
  'USERGUIDE.md',
  'docs/README.md',
  'docs/skill-reference.md',
  'docs/workflow-guide.md',
  'docs/verification.md',
  'docs/troubleshooting.md',
  'docs/sql-development.md',
  'docs/cloud-orchestration.md',
  'docs/hosted-status-views.md',
  'docs/contributor/skill-reference-detail.md',
  'docs/contributor/workflow-detail.md',
  'PLUGIN-CONTRACTS.md',
  'tests/AGENTS.md',
];

const STALE_CURRENT_PATTERNS = [
  [/validate-concept-test\.(?:sh|ps1|py|ts|\{)|concept-test\.(?:approval|decision)\.json/i, 'retired Concept Test procedure'],
  [/9つのプラグイン|9 plugins/i, 'current docs must not describe 9 plugins'],
  [/sdd-lite/, 'current docs must not present sdd-lite as a current plugin'],
  [/sdd-hook-guard/, 'current docs must not present sdd-hook-guard as current procedure'],
  [/spec-review-loop|impl-review-loop|task-review-loop/, 'current docs must not require the old 3 review loops'],
  [/tests\/verification-catalog\.json/, 'current docs must treat CI as the source of truth, not the verification catalog'],
  [/specs\/\*\/human-copy/, 'current procedure must not reference specs/*/human-copy/'],
  [/sdd\/knowledge\//, 'current docs must not point at retired sdd/knowledge/'],
];

function walkMarkdown(root, rel) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) return [];
  const stat = fs.statSync(abs);
  if (stat.isFile()) return rel.endsWith('.md') ? [rel] : [];
  const out = [];
  for (const name of fs.readdirSync(abs)) {
    out.push(...walkMarkdown(root, path.join(rel, name)));
  }
  return out;
}

export function collectBrokenLinks(root = REPO_ROOT) {
  const broken = [];
  const files = LINK_ROOTS.flatMap((rel) => walkMarkdown(root, rel));
  const linkRe = /\[[^\]]*]\(([^)]+)\)/g;
  for (const rel of files) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const match of text.matchAll(linkRe)) {
      let href = match[1].trim();
      if (!href || href.startsWith('#') || /^(https?:|mailto:)/i.test(href)) continue;
      href = href.split(/\s+/)[0].replace(/^<|>$/g, '');
      const [target] = href.split('#');
      if (!target) continue;
      const resolved = path.normalize(path.join(path.dirname(rel), target));
      if (!fs.existsSync(path.join(root, resolved))) {
        broken.push(`${rel} -> ${href}`);
      }
    }
  }
  return { files, broken };
}

export function checkCurrentDocs(root = REPO_ROOT) {
  const errors = [];
  const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  if (/spec-review-loop|impl-review-loop|task-review-loop/.test(agents)) {
    errors.push('AGENTS.md Required Workflow still names the old 3 review loops');
  }
  if (!agents.includes('skills/sdd/references/domain.md') || !agents.includes('skills/sdd/references/sql.md') || !agents.includes('skills/sdd/references/cloud.md')) {
    errors.push('AGENTS.md must link kept domain, SQL, and cloud notes');
  }
  if (fs.existsSync(path.join(root, 'sdd/knowledge'))) {
    errors.push('sdd/knowledge/ is retired; kept knowledge lives under skills/sdd/references/');
  }
  if (fs.existsSync(path.join(root, 'CLAUDE.md'))) {
    errors.push('CLAUDE.md must not exist');
  }

  for (const rel of [...CURRENT_DOCS, ...walkMarkdown(root, 'skills/sdd')]) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`missing current doc ${rel}`);
      continue;
    }
    const text = fs.readFileSync(abs, 'utf8');
    for (const [pattern, message] of STALE_CURRENT_PATTERNS) {
      if (pattern.test(text)) errors.push(`${rel}: ${message}`);
    }
    if (/create `CLAUDE\.md`|CLAUDE\.md` を .*生成|generate CLAUDE\.md/i.test(text) && !/never create|Never create|Do not create|作成しません|作らない/i.test(text)) {
      errors.push(`${rel}: adopt guidance must not create CLAUDE.md`);
    }
  }

  const verification = fs.readFileSync(path.join(root, 'docs/verification.md'), 'utf8');
  if (!/node --test tests\/\*\.test\.mjs/.test(verification)) {
    errors.push('docs/verification.md must name CI node --test tests/*.test.mjs as the source of truth');
  }

  return { ok: errors.length === 0, errors };
}

describe('sdd current docs and relative links', () => {
  it('resolves relative links in README, AGENTS.md, USERGUIDE, docs, and skills', () => {
    const result = collectBrokenLinks(REPO_ROOT);
    assert.equal(result.broken.length, 0, result.broken.join('\n'));
    assert.ok(result.files.includes('README.md'));
    assert.ok(result.files.includes('skills/sdd/SKILL.md'));
  });

  it('removes stale current-procedure docs and keeps CI as the verification source of truth', () => {
    const result = checkCurrentDocs(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('rejects retired Concept Test commands in current docs and skill references', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-help-'));
    try {
      for (const rel of CURRENT_DOCS) {
        fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
        fs.copyFileSync(path.join(REPO_ROOT, rel), path.join(tmp, rel));
      }
      const note = 'skills/sdd/references/domain.md';
      fs.mkdirSync(path.dirname(path.join(tmp, note)), { recursive: true });
      fs.writeFileSync(path.join(tmp, note), 'run validate-concept-test.sh --confirm');
      fs.appendFileSync(path.join(tmp, 'README.md'), '\ndelete concept-test.approval.json');
      const { errors } = checkCurrentDocs(tmp);
      for (const rel of [note, 'README.md']) {
        assert.ok(errors.some(error => error.startsWith(rel + ':') && error.includes('Concept Test')), rel);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails closed when a current doc link is broken', () => {
    const tmp = fs.mkdtempSync(path.join(REPO_ROOT, '.tmp-sdd-docs-'));
    try {
      fs.writeFileSync(path.join(tmp, 'README.md'), '[missing](no-such-file.md)\n', 'utf8');
      const result = collectBrokenLinks(tmp);
      assert.equal(result.broken.length > 0, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
