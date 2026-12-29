import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const LINK_ROOTS = ['README.md', 'AGENTS.md', 'USERGUIDE.md', 'docs', 'skills'];
const ROOT_CURRENT_DOCS = [
  'README.md',
  'AGENTS.md',
  'USERGUIDE.md',
  'docs/README.md',
  'PLUGIN-CONTRACTS.md',
  'tests/AGENTS.md',
];

const HISTORY_DOC_RELS = new Set(['CHANGELOG.md']);

const STALE_CURRENT_PATTERNS = [
  [/9つのプラグイン|9 プラグイン|9 plugins/i, 'current docs must not describe 9 plugins'],
  [/sdd-lite/, 'current docs must not present sdd-lite as a current plugin'],
  [/sdd-hook-guard/, 'current docs must not present sdd-hook-guard as current procedure'],
  [/spec-review-loop|impl-review-loop|task-review-loop/, 'current docs must not require the old 3 review loops'],
  [/tests\/verification-catalog\.json/, 'current docs must treat CI as the source of truth, not the verification catalog'],
  [/specs\/\*\/human-copy/, 'current procedure must not reference specs/*/human-copy/'],
  [/sdd\/knowledge\//, 'current docs must not point at retired sdd/knowledge/'],
  [/sdd-azure-cloud|sdd-aws-cloud/, 'current docs must not present retired cloud plugins as current'],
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

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function isHistoryDoc(rel) {
  const posix = toPosix(rel);
  return HISTORY_DOC_RELS.has(posix) || posix.startsWith('docs/adr/') || posix.startsWith('specs/') || posix.startsWith('reports/');
}

function resolveRepoMarkdownLink(fromRel, href) {
  let target = href.trim().split(/\s+/)[0].replace(/^<|>$/g, '');
  if (!target || target.startsWith('#') || /^(https?:|mailto:)/i.test(target)) return null;
  target = target.split('#')[0];
  if (!target.endsWith('.md')) return null;
  return toPosix(path.normalize(path.join(path.dirname(fromRel), target)));
}

function markdownLinksInFile(root, rel) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) return [];
  const text = fs.readFileSync(abs, 'utf8');
  const links = [];
  for (const match of text.matchAll(/\[[^\]]*]\(([^)]+)\)/g)) {
    const resolved = resolveRepoMarkdownLink(rel, match[1]);
    if (resolved) links.push(resolved);
  }
  return links;
}

export function currentDocsFromIndex(root = REPO_ROOT) {
  const docs = new Set(ROOT_CURRENT_DOCS);
  for (const linked of markdownLinksInFile(root, 'docs/README.md')) {
    if (!isHistoryDoc(linked)) docs.add(linked);
  }
  const queue = [...docs];
  while (queue.length > 0) {
    const rel = queue.pop();
    for (const linked of markdownLinksInFile(root, rel)) {
      if (isHistoryDoc(linked) || docs.has(linked)) continue;
      if (linked.startsWith('docs/architecture/') || linked.startsWith('docs/cloud/')) {
        docs.add(linked);
        queue.push(linked);
      }
    }
  }
  return [...docs].sort();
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

  const currentDocs = currentDocsFromIndex(root);
  for (const rel of currentDocs) {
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

  it('treats docs/README.md index targets as current docs', () => {
    const current = currentDocsFromIndex(REPO_ROOT);
    assert.ok(current.includes('docs/architecture/overview.md'));
    assert.ok(current.includes('docs/cloud/README.md'));
    assert.equal(current.includes('CHANGELOG.md'), false);
  });
});
