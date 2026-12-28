import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export const MANIFEST_RELS = [
  'plugin.json',
  '.cursor-plugin/plugin.json',
  '.claude-plugin/plugin.json',
  '.codex-plugin/plugin.json',
  '.antigravity-plugin/plugin.json',
];

export const CANONICAL_SKILL_REL = 'skills/sdd';

export const HOST_SKILL_RELS = [
  '.cursor/skills/sdd',
  '.claude/skills/sdd',
  '.agents/skills/sdd',
  '.github/skills/sdd',
];

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function readJson(absPath) {
  const text = fs.readFileSync(absPath, 'utf8');
  return JSON.parse(text);
}

function walkFiles(absDir, relBase = '') {
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(abs, rel));
    else if (entry.isFile()) out.push(rel);
    else out.push(rel);
  }
  return out.sort();
}

export function parseSkillFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) {
    throw new Error('SKILL.md is missing YAML frontmatter delimited by ---');
  }
  const fields = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sep = line.indexOf(':');
    if (sep <= 0) continue;
    const key = line.slice(0, sep).trim();
    let value = line.slice(sep + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return fields;
}

export function collectMarkdownLinks(markdown) {
  const links = [];
  for (const match of markdown.matchAll(/\[[^\]]*]\(([^)]+)\)/g)) {
    links.push(match[1].trim());
  }
  return links;
}

export function checkManifests(root) {
  const errors = [];
  const parsed = [];
  for (const rel of MANIFEST_RELS) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`missing manifest: ${rel}`);
      continue;
    }
    try {
      const data = readJson(abs);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        errors.push(`${rel} must be a JSON object`);
        continue;
      }
      if (typeof data.name !== 'string' || data.name.length === 0) {
        errors.push(`${rel} is missing a non-empty name`);
      }
      if (typeof data.version !== 'string' || data.version.length === 0) {
        errors.push(`${rel} is missing a non-empty version`);
      }
      parsed.push({ rel, name: data.name, version: data.version });
    } catch (err) {
      errors.push(`${rel} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (parsed.length === MANIFEST_RELS.length) {
    const names = new Set(parsed.map((item) => item.name));
    const versions = new Set(parsed.map((item) => item.version));
    if (names.size !== 1) {
      errors.push(`manifest name mismatch: ${parsed.map((item) => `${item.rel}=${item.name}`).join(', ')}`);
    }
    if (versions.size !== 1) {
      errors.push(`manifest version mismatch: ${parsed.map((item) => `${item.rel}=${item.version}`).join(', ')}`);
    }
  }
  return { ok: errors.length === 0, errors, parsed };
}

export function checkCanonicalSkill(root) {
  const errors = [];
  const skillRel = `${CANONICAL_SKILL_REL}/SKILL.md`;
  const skillAbs = path.join(root, skillRel);
  if (!fs.existsSync(skillAbs)) {
    return { ok: false, errors: [`missing ${skillRel}`] };
  }
  const markdown = fs.readFileSync(skillAbs, 'utf8');
  let fields;
  try {
    fields = parseSkillFrontmatter(markdown);
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }
  if (!fields.name) errors.push(`${skillRel} frontmatter is missing name`);
  if (!fields.description) errors.push(`${skillRel} frontmatter is missing description`);
  if (fields.name && fields.name !== 'sdd') {
    errors.push(`${skillRel} frontmatter name must be "sdd"`);
  }

  const refsDir = path.join(root, CANONICAL_SKILL_REL, 'references');
  for (const link of collectMarkdownLinks(markdown)) {
    const target = link.split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    const normalized = toPosix(path.posix.normalize(target));
    if (!normalized.startsWith('references/') || !normalized.endsWith('.md') || normalized.includes('..')) {
      errors.push(`${skillRel} links to ${link}, which is not an existing references/*.md file`);
      continue;
    }
    const linkedAbs = path.join(root, CANONICAL_SKILL_REL, normalized);
    if (!fs.existsSync(linkedAbs) || !fs.statSync(linkedAbs).isFile()) {
      errors.push(`${skillRel} links to missing file ${normalized}`);
    }
  }

  if (!fs.existsSync(refsDir) || !fs.statSync(refsDir).isDirectory()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/references/`);
  }
  return { ok: errors.length === 0, errors };
}

export function checkHostCopies(root) {
  const errors = [];
  const canonicalAbs = path.join(root, CANONICAL_SKILL_REL);
  if (!fs.existsSync(canonicalAbs)) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/`] };
  }
  const canonicalFiles = walkFiles(canonicalAbs);
  if (canonicalFiles.length === 0) {
    errors.push(`${CANONICAL_SKILL_REL}/ contains no files`);
  }
  for (const hostRel of HOST_SKILL_RELS) {
    const hostAbs = path.join(root, hostRel);
    if (!fs.existsSync(hostAbs)) {
      errors.push(`missing host skill directory: ${hostRel}`);
      continue;
    }
    const hostFiles = walkFiles(hostAbs);
    if (canonicalFiles.join('\n') !== hostFiles.join('\n')) {
      errors.push(
        `${hostRel} file set differs from ${CANONICAL_SKILL_REL}/ (canonical: ${canonicalFiles.join(', ') || '(none)'}; host: ${hostFiles.join(', ') || '(none)'})`,
      );
      continue;
    }
    for (const rel of canonicalFiles) {
      const left = fs.readFileSync(path.join(canonicalAbs, rel));
      const right = fs.readFileSync(path.join(hostAbs, rel));
      if (!left.equals(right)) {
        errors.push(`${hostRel}/${rel} is not byte-for-byte identical to ${CANONICAL_SKILL_REL}/${rel}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function checkDistribution(root) {
  const manifests = checkManifests(root);
  const skill = checkCanonicalSkill(root);
  const copies = checkHostCopies(root);
  const errors = [...manifests.errors, ...skill.errors, ...copies.errors];
  return { ok: errors.length === 0, errors, manifests, skill, copies };
}

function copyDistributionFixture(srcRoot, dstRoot) {
  for (const rel of [...MANIFEST_RELS, CANONICAL_SKILL_REL, ...HOST_SKILL_RELS]) {
    const src = path.join(srcRoot, rel);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(dstRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
  }
}

describe('sdd Markdown plugin distribution', () => {
  it('parses all five host manifests and requires one shared name and version', () => {
    const result = checkManifests(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
    assert.equal(result.parsed.length, MANIFEST_RELS.length);
  });

  it('requires skills/sdd/SKILL.md frontmatter and links only to existing references/*.md', () => {
    const result = checkCanonicalSkill(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('requires the four host skill copies to be byte-for-byte identical to skills/sdd/', () => {
    const result = checkHostCopies(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when a manifest version drifts', () => {
    const live = checkDistribution(REPO_ROOT);
    assert.equal(live.ok, true, live.errors.join('\n'));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-dist-version-'));
    try {
      copyDistributionFixture(REPO_ROOT, tmp);
      const target = path.join(tmp, '.cursor-plugin/plugin.json');
      const manifest = JSON.parse(fs.readFileSync(target, 'utf8'));
      manifest.version = `${manifest.version}-drift`;
      fs.writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      const drifted = checkManifests(tmp);
      assert.equal(drifted.ok, false, 'version drift must fail the manifest check');
      assert.match(drifted.errors.join('\n'), /version mismatch/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails closed when a host skill copy drifts from skills/sdd/', () => {
    const live = checkDistribution(REPO_ROOT);
    assert.equal(live.ok, true, live.errors.join('\n'));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-dist-copy-'));
    try {
      copyDistributionFixture(REPO_ROOT, tmp);
      const driftedFile = path.join(tmp, '.github/skills/sdd/SKILL.md');
      fs.appendFileSync(driftedFile, '\n<!-- drift -->\n', 'utf8');
      const drifted = checkHostCopies(tmp);
      assert.equal(drifted.ok, false, 'host copy drift must fail the identity check');
      assert.match(drifted.errors.join('\n'), /not byte-for-byte identical/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
