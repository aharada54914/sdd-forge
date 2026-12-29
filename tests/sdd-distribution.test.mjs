import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export const EXPECTED_PLUGIN_NAME = 'sdd-forge';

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

const IGNORED_ENTRIES = new Set(['.DS_Store']);

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function readJson(absPath) {
  const text = fs.readFileSync(absPath, 'utf8');
  return JSON.parse(text);
}

function assertRegularFileOrDir(absPath, relLabel, errors) {
  const stat = fs.lstatSync(absPath);
  if (stat.isSymbolicLink()) {
    errors.push(`${relLabel} must be a regular file or directory, not a symlink`);
    return null;
  }
  return stat;
}

function walkFiles(absDir, relBase = '', errors = []) {
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  const dirStat = assertRegularFileOrDir(absDir, relBase || absDir, errors);
  if (!dirStat || !dirStat.isDirectory()) return out;

  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (IGNORED_ENTRIES.has(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    const stat = assertRegularFileOrDir(abs, rel, errors);
    if (!stat) continue;
    if (stat.isDirectory()) {
      out.push(...walkFiles(abs, rel, errors));
    } else if (stat.isFile()) {
      out.push(rel);
    } else {
      errors.push(`${rel} must be a regular file`);
    }
  }
  return out.sort();
}

function stripInlineComment(value) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trim();
    }
  }
  return value.trim();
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
    if (sep <= 0) {
      throw new Error(`SKILL.md frontmatter has malformed line: ${line}`);
    }
    const key = line.slice(0, sep).trim();
    if (!/^[A-Za-z0-9_-]+$/.test(key)) {
      throw new Error(`SKILL.md frontmatter has invalid key: ${key}`);
    }
    let value = stripInlineComment(line.slice(sep + 1).trim());
    if (!value) {
      throw new Error(`SKILL.md frontmatter key "${key}" must have a non-empty scalar value`);
    }
    if ((value.startsWith('[') && !value.endsWith(']')) || (value.startsWith('{') && !value.endsWith('}'))) {
      throw new Error(`SKILL.md frontmatter key "${key}" has unclosed YAML flow collection`);
    }
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else if (value.startsWith('"') || value.startsWith("'")) {
      throw new Error(`SKILL.md frontmatter key "${key}" has unclosed quote`);
    }
    fields[key] = value;
  }
  return fields;
}

export function stripFencedCodeBlocks(markdown) {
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

export function collectMarkdownLinks(markdown) {
  const links = [];
  const body = stripFencedCodeBlocks(markdown);
  for (const match of body.matchAll(/\[[^\]]*]\(([^)]+)\)/g)) {
    links.push(match[1].trim());
  }
  return links;
}

function validateDeclaredSkillsPath(root, rel, skillsField, errors) {
  if (skillsField === undefined) return;
  const items = Array.isArray(skillsField)
    ? skillsField
    : typeof skillsField === 'string'
      ? [skillsField]
      : null;
  if (!items || items.length === 0) {
    errors.push(`${rel} skills field must be a non-empty string or string array`);
    return;
  }
  const manifestDir = path.dirname(path.join(root, rel));
  for (const entry of items) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      errors.push(`${rel} skills entry must be a non-empty string`);
      continue;
    }
    const candidateFromRoot = path.resolve(root, entry);
    const candidateFromManifest = path.resolve(manifestDir, entry);
    const resolved = fs.existsSync(candidateFromRoot)
      ? candidateFromRoot
      : fs.existsSync(candidateFromManifest)
        ? candidateFromManifest
        : null;
    if (!resolved || !fs.statSync(resolved).isDirectory()) {
      errors.push(`${rel} skills path "${entry}" does not resolve to an existing directory`);
    }
  }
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
    const stat = assertRegularFileOrDir(abs, rel, errors);
    if (!stat || !stat.isFile()) continue;
    try {
      const data = readJson(abs);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        errors.push(`${rel} must be a JSON object`);
        continue;
      }
      if (typeof data.name !== 'string' || data.name.length === 0) {
        errors.push(`${rel} is missing a non-empty name`);
      } else if (data.name !== EXPECTED_PLUGIN_NAME) {
        errors.push(`${rel} name must be "${EXPECTED_PLUGIN_NAME}", got "${data.name}"`);
      }
      if (typeof data.version !== 'string' || data.version.length === 0) {
        errors.push(`${rel} is missing a non-empty version`);
      }
      if (rel === '.claude-plugin/plugin.json') {
        if (!Array.isArray(data.skills) || data.skills.length !== 1 || data.skills[0] !== './skills/sdd') {
          errors.push(`${rel} skills must declare ["./skills/sdd"]`);
        }
      }
      if (rel === '.cursor-plugin/plugin.json' || rel === '.codex-plugin/plugin.json') {
        if (data.skills !== './skills/sdd') {
          errors.push(`${rel} skills must declare "./skills/sdd"`);
        }
      }
      if (rel === '.codex-plugin/plugin.json') {
        const shortDesc = data.interface?.shortDescription;
        if (typeof shortDesc !== 'string' || shortDesc.length === 0) {
          errors.push(`${rel} interface.shortDescription must be a non-empty string`);
        } else if (shortDesc.length > 30) {
          errors.push(`${rel} interface.shortDescription must be <= 30 chars, got ${shortDesc.length}`);
        }
      }
      validateDeclaredSkillsPath(root, rel, data.skills, errors);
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
  const skillRootAbs = path.join(root, CANONICAL_SKILL_REL);
  const skillRel = `${CANONICAL_SKILL_REL}/SKILL.md`;
  const skillAbs = path.join(root, skillRel);
  if (!fs.existsSync(skillAbs)) {
    return { ok: false, errors: [`missing ${skillRel}`] };
  }
  const skillStat = assertRegularFileOrDir(skillAbs, skillRel, errors);
  if (!skillStat || !skillStat.isFile()) {
    return { ok: false, errors };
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
  if (fields['disable-model-invocation'] !== 'true') {
    errors.push(`${skillRel} frontmatter must set disable-model-invocation: true`);
  }

  const openaiYamlRel = `${CANONICAL_SKILL_REL}/agents/openai.yaml`;
  const openaiYamlAbs = path.join(root, openaiYamlRel);
  if (!fs.existsSync(openaiYamlAbs) || !fs.statSync(openaiYamlAbs).isFile()) {
    errors.push(`missing ${openaiYamlRel}`);
  } else {
    const yaml = fs.readFileSync(openaiYamlAbs, 'utf8');
    if (!hasOpenAiImplicitInvocationDisabled(yaml)) {
      errors.push(`${openaiYamlRel} must set policy.allow_implicit_invocation: false`);
    }
  }

  const skillLinks = collectMarkdownLinks(markdown);
  if (skillLinks.length === 0) {
    errors.push(`${skillRel} must link to at least one references/*.md file`);
  }
  for (const link of skillLinks) {
    const target = link.split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    const normalized = toPosix(path.posix.normalize(target));
    if (!normalized.startsWith('references/') || !normalized.endsWith('.md') || normalized.includes('..')) {
      errors.push(`${skillRel} links to ${link}, which is not an existing references/*.md file`);
      continue;
    }
    const linkedAbs = path.join(skillRootAbs, normalized);
    if (!fs.existsSync(linkedAbs) || !fs.statSync(linkedAbs).isFile()) {
      errors.push(`${skillRel} links to missing file ${normalized}`);
    }
  }

  const refsDir = path.join(skillRootAbs, 'references');
  if (!fs.existsSync(refsDir) || !fs.statSync(refsDir).isDirectory()) {
    errors.push(`missing ${CANONICAL_SKILL_REL}/references/`);
  } else {
    const refFiles = walkFiles(refsDir, 'references', errors).filter((rel) => rel.endsWith('.md'));
    for (const rel of refFiles) {
      const refAbs = path.join(skillRootAbs, rel);
      const refBody = fs.readFileSync(refAbs, 'utf8');
      for (const link of collectMarkdownLinks(refBody)) {
        const target = link.split('#')[0];
        if (!target || /^[a-z]+:/i.test(target)) continue;
        const resolved = path.resolve(path.dirname(refAbs), target);
        const relToSkill = toPosix(path.relative(skillRootAbs, resolved));
        if (relToSkill.startsWith('..') || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          errors.push(`${CANONICAL_SKILL_REL}/${rel} links to missing or out-of-skill file ${link}`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function checkHostCopies(root) {
  const errors = [];
  const canonicalAbs = path.join(root, CANONICAL_SKILL_REL);
  if (!fs.existsSync(canonicalAbs)) {
    return { ok: false, errors: [`missing ${CANONICAL_SKILL_REL}/`] };
  }
  const canonicalFiles = walkFiles(canonicalAbs, CANONICAL_SKILL_REL, errors).map((rel) =>
    rel.slice(`${CANONICAL_SKILL_REL}/`.length),
  );
  if (canonicalFiles.length === 0) {
    errors.push(`${CANONICAL_SKILL_REL}/ contains no files`);
  }
  for (const hostRel of HOST_SKILL_RELS) {
    const hostAbs = path.join(root, hostRel);
    if (!fs.existsSync(hostAbs)) {
      errors.push(`missing host skill directory: ${hostRel}`);
      continue;
    }
    const hostWalkErrors = [];
    const hostFiles = walkFiles(hostAbs, hostRel, hostWalkErrors).map((rel) =>
      rel.slice(`${hostRel}/`.length),
    );
    errors.push(...hostWalkErrors);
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

const STAGING_LEGACY_SKILLS = new Set(['adversarial-review']);

function hasOpenAiImplicitInvocationDisabled(yamlText) {
  let inPolicy = false;
  for (const rawLine of yamlText.split(/\r?\n/)) {
    const stripped = rawLine.replace(/#.*$/, '');
    if (!stripped.trim()) continue;
    if (/^policy:\s*$/.test(stripped)) {
      inPolicy = true;
      continue;
    }
    if (/^\S/.test(stripped)) {
      inPolicy = false;
      continue;
    }
    if (inPolicy && /^\s+allow_implicit_invocation:\s*false\s*$/.test(stripped)) {
      return true;
    }
  }
  return false;
}

export function checkRootSkillsBoundary(root) {
  const errors = [];
  const skillsDir = path.join(root, 'skills');
  if (!fs.existsSync(skillsDir) || !fs.statSync(skillsDir).isDirectory()) {
    return { ok: false, errors: ['missing skills/ directory'] };
  }
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'sdd') continue;
    if (!STAGING_LEGACY_SKILLS.has(entry.name)) {
      errors.push(`unexpected root skill directory skills/${entry.name}/ (only sdd and pre-PR-6 staged legacy skills allowed)`);
      continue;
    }
    const skillMd = path.join(skillsDir, entry.name, 'SKILL.md');
    if (fs.existsSync(skillMd)) {
      const fields = parseSkillFrontmatter(fs.readFileSync(skillMd, 'utf8'));
      if (fields['disable-model-invocation'] !== 'true') {
        errors.push(`staged legacy skill skills/${entry.name}/SKILL.md must set disable-model-invocation: true until PR 6 deletes it`);
      }
    }
    const openaiYaml = path.join(skillsDir, entry.name, 'agents', 'openai.yaml');
    if (!fs.existsSync(openaiYaml) || !hasOpenAiImplicitInvocationDisabled(fs.readFileSync(openaiYaml, 'utf8'))) {
      errors.push(`staged legacy skill skills/${entry.name}/agents/openai.yaml must set policy.allow_implicit_invocation: false until PR 6 deletes it`);
    }
  }
  return { ok: errors.length === 0, errors };
}

const RETIRED_RUNTIME_PATHS = [
  'install.sh',
  'install.ps1',
  'uninstall.sh',
  'uninstall.ps1',
  'install-payload.txt',
  'mcp/sdd-forge-mcp',
  'mcp/ci-mcp',
  'mcp/local-env-mcp',
  'plugins/sdd-bootstrap',
  'plugins/sdd-ship',
  'plugins/sdd-implementation',
  'plugins/sdd-quality-loop',
  'plugins/sdd-review-loop',
  'plugins/sdd-domain',
  'plugins/sdd-azure-cloud',
  'plugins/sdd-aws-cloud',
  'skills/adversarial-review',
  'plugins/sdd-quality-loop/scripts/v2/sdd-soft-guard.mjs',
  'plugins/sdd-implementation/scripts/session-model-start.py',
  'plugins/sdd-quality-loop/hooks.json',
  'plugins/sdd-implementation/hooks.json',
];

const HOOK_CONFIG_GLOBS = [
  'hooks.json',
  'claude-hooks.json',
  'codex-hooks.json',
  'copilot-hooks.json',
];

const PLUGIN_RUNTIME_EXTENSIONS = new Set(['.mjs', '.js', '.cjs', '.ts', '.py', '.sh', '.ps1', '.psm1']);

function walkExistingFiles(absDir, relBase = '') {
  const out = [];
  if (!fs.existsSync(absDir)) return out;
  const stat = fs.lstatSync(absDir);
  if (!stat.isDirectory()) return out;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) out.push(...walkExistingFiles(abs, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

export function checkRetiredRuntime(root) {
  const errors = [];
  for (const rel of RETIRED_RUNTIME_PATHS) {
    if (fs.existsSync(path.join(root, rel))) {
      errors.push(`retired runtime path still present: ${rel}`);
    }
  }

  const searchRoots = [
    '',
    'plugins',
    'mcp',
    '.claude',
    '.cursor',
    '.agents',
    '.github',
    '.codex',
  ];
  for (const searchRoot of searchRoots) {
    const abs = searchRoot ? path.join(root, searchRoot) : root;
    if (!fs.existsSync(abs)) continue;
    const files = searchRoot ? walkExistingFiles(abs, searchRoot) : fs.readdirSync(abs);
    for (const rel of files) {
      const base = path.basename(rel);
      if (HOOK_CONFIG_GLOBS.includes(base) || /(^|\/)hooks\/.+\.json$/.test(rel.replaceAll('\\', '/'))) {
        errors.push(`hooks config still present: ${rel}`);
      }
    }
  }

  for (const skillRel of [CANONICAL_SKILL_REL, ...HOST_SKILL_RELS]) {
    const abs = path.join(root, skillRel);
    if (!fs.existsSync(abs)) {
      errors.push(`missing shipped skill directory: ${skillRel}`);
      continue;
    }
    for (const rel of walkExistingFiles(abs, skillRel)) {
      const ext = path.extname(rel).toLowerCase();
      if (PLUGIN_RUNTIME_EXTENSIONS.has(ext)) {
        errors.push(`shipped plugin is not Markdown-only: ${rel}`);
      }
    }
  }

  const skillMd = path.join(root, CANONICAL_SKILL_REL, 'SKILL.md');
  if (fs.existsSync(skillMd)) {
    const body = fs.readFileSync(skillMd, 'utf8');
    for (const ref of ['references/domain.md', 'references/sql.md', 'references/cloud.md']) {
      if (!body.includes(ref)) {
        errors.push(`skills/sdd/SKILL.md must link ${ref}`);
      }
      if (!fs.existsSync(path.join(root, CANONICAL_SKILL_REL, ref))) {
        errors.push(`missing kept knowledge file skills/sdd/${ref}`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export function checkDistribution(root) {
  const manifests = checkManifests(root);
  const skill = checkCanonicalSkill(root);
  const copies = checkHostCopies(root);
  const boundary = checkRootSkillsBoundary(root);
  const retired = checkRetiredRuntime(root);
  const errors = [...manifests.errors, ...skill.errors, ...copies.errors, ...boundary.errors, ...retired.errors];
  return { ok: errors.length === 0, errors, manifests, skill, copies, boundary, retired };
}

function copyDistributionFixture(srcRoot, dstRoot) {
  for (const rel of [...MANIFEST_RELS, 'skills', ...HOST_SKILL_RELS]) {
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

  it('requires skills/sdd/SKILL.md frontmatter, Codex implicit-invocation opt-out, and valid links', () => {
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

  it('fails closed on broken reference links, removed disable-model-invocation, and symlinks', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-dist-neg-'));
    try {
      copyDistributionFixture(REPO_ROOT, tmp);
      const workflowFile = path.join(tmp, 'skills/sdd/references/workflow.md');
      fs.appendFileSync(workflowFile, '\nSee [broken](missing.md).\n', 'utf8');
      const brokenLink = checkCanonicalSkill(tmp);
      assert.equal(brokenLink.ok, false);
      assert.match(brokenLink.errors.join('\n'), /missing or out-of-skill file/);

      const skillFile = path.join(tmp, 'skills/sdd/SKILL.md');
      const rawSkill = fs.readFileSync(skillFile, 'utf8').replace(/disable-model-invocation:\s*true\r?\n/, '');
      fs.writeFileSync(skillFile, rawSkill, 'utf8');
      const missingFlag = checkCanonicalSkill(tmp);
      assert.equal(missingFlag.ok, false);
      assert.match(missingFlag.errors.join('\n'), /disable-model-invocation/);

      const hostSkill = path.join(tmp, '.github/skills/sdd/SKILL.md');
      fs.unlinkSync(hostSkill);
      fs.symlinkSync(skillFile, hostSkill);
      const symlinked = checkHostCopies(tmp);
      assert.equal(symlinked.ok, false);
      assert.match(symlinked.errors.join('\n'), /not a symlink/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('retires hooks, installers, MCP servers, and old plugins; ships a Markdown-only /sdd plugin', () => {
    const result = checkRetiredRuntime(REPO_ROOT);
    assert.equal(result.ok, true, result.errors.join('\n'));
  });

  it('fails closed when a retired runtime path or non-Markdown plugin file reappears', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-dist-retired-'));
    try {
      copyDistributionFixture(REPO_ROOT, tmp);
      fs.mkdirSync(path.join(tmp, 'skills/sdd/references'), { recursive: true });
      for (const ref of ['domain.md', 'sql.md', 'cloud.md']) {
        const dest = path.join(tmp, 'skills/sdd/references', ref);
        if (!fs.existsSync(dest)) fs.writeFileSync(dest, `# ${ref}\n`, 'utf8');
      }
      const skillFile = path.join(tmp, 'skills/sdd/SKILL.md');
      if (fs.existsSync(skillFile)) {
        let body = fs.readFileSync(skillFile, 'utf8');
        for (const ref of ['references/domain.md', 'references/sql.md', 'references/cloud.md']) {
          if (!body.includes(ref)) body += `\n[${ref}](${ref})\n`;
        }
        fs.writeFileSync(skillFile, body, 'utf8');
      }
      fs.writeFileSync(path.join(tmp, 'install.sh'), '#!/bin/sh\n', 'utf8');
      const withInstaller = checkRetiredRuntime(tmp);
      assert.equal(withInstaller.ok, false, 'install.sh must fail the retired-runtime check');
      assert.match(withInstaller.errors.join('\n'), /install\.sh/);

      fs.unlinkSync(path.join(tmp, 'install.sh'));
      fs.mkdirSync(path.join(tmp, 'mcp/sdd-forge-mcp'), { recursive: true });
      const withMcp = checkRetiredRuntime(tmp);
      assert.equal(withMcp.ok, false, 'MCP server directory must fail the retired-runtime check');
      assert.match(withMcp.errors.join('\n'), /mcp\/sdd-forge-mcp/);

      fs.rmSync(path.join(tmp, 'mcp'), { recursive: true, force: true });
      fs.writeFileSync(path.join(tmp, 'skills/sdd/runtime.mjs'), 'export {}\n', 'utf8');
      const withRuntime = checkRetiredRuntime(tmp);
      assert.equal(withRuntime.ok, false, 'non-Markdown plugin file must fail');
      assert.match(withRuntime.errors.join('\n'), /Markdown-only/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('guards root skills/ boundary so staged legacy skills cannot implicitly invoke', () => {
    const live = checkRootSkillsBoundary(REPO_ROOT);
    assert.equal(live.ok, true, live.errors.join('\n'));

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-dist-boundary-'));
    try {
      copyDistributionFixture(REPO_ROOT, tmp);
      const legacyDir = path.join(tmp, 'skills/adversarial-review');
      fs.mkdirSync(path.join(legacyDir, 'agents'), { recursive: true });
      fs.writeFileSync(
        path.join(legacyDir, 'SKILL.md'),
        '---\nname: adversarial-review\ndescription: legacy\n---\n# Legacy\n',
        'utf8',
      );
      fs.writeFileSync(
        path.join(legacyDir, 'agents/openai.yaml'),
        'policy:\n  allow_implicit_invocation: true # allow_implicit_invocation: false\n',
        'utf8',
      );
      const broken = checkRootSkillsBoundary(tmp);
      assert.equal(broken.ok, false, 'legacy skill without disable-model-invocation and false YAML must fail');
      assert.match(broken.errors.join('\n'), /disable-model-invocation/);
      assert.match(broken.errors.join('\n'), /allow_implicit_invocation/);

      fs.mkdirSync(path.join(tmp, 'skills/unexpected-skill'), { recursive: true });
      const extra = checkRootSkillsBoundary(tmp);
      assert.equal(extra.ok, false, 'unexpected root skill directory must fail');
      assert.match(extra.errors.join('\n'), /unexpected root skill directory/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
