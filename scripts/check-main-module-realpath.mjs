#!/usr/bin/env node
/**
 * PIT-TS-003 — refuse main-module detection that skips realpathSync (#869).
 *
 * Node resolves argv[1] through symlinks. Comparing path.resolve(argv[1]) to
 * import.meta.url (or a pathToFileURL of resolve(argv[1])) silently skips
 * main() for linked installs and plugin-cache launches. Catch fallbacks that
 * reintroduce the bare comparison undo the fix when realpath throws.
 *
 * Usage:
 *   node scripts/check-main-module-realpath.mjs [--root <dir>] [--json]
 *   node scripts/check-main-module-realpath.mjs --probe <file>   # fixture mode
 *
 * Exit: 0 clean, 1 violations, 2 usage/IO error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIR = new Set([
  '.git',
  'node_modules',
  'dist',
  'reports',
  'specs',
  'handoffs',
  '.sdd-compile-cache',
]);

// Bare argv[1] ↔ import.meta.url comparisons (including catch fallbacks).
const BAD = [
  {
    id: 'bare-path-resolve-pair',
    re: /path\.resolve\(\s*process\.argv\[1\][^)]*\)\s*===\s*path\.resolve\(\s*fileURLToPath\(\s*import\.meta\.url/,
    fix: 'Compare fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url)), or call isMainModule(); on realpath failure return false (never fall back to path.resolve).',
  },
  {
    id: 'bare-path-resolve-to-file-url',
    re: /path\.resolve\(\s*process\.argv\[1\][^)]*\)\s*===\s*fileURLToPath\(\s*import\.meta\.url/,
    fix: 'Compare real paths on both sides (fs.realpathSync); on failure return false.',
  },
  {
    id: 'path-to-file-url-resolve',
    re: /import\.meta\.url\s*===\s*pathToFileURL\(\s*resolve\(\s*process\.argv\[1\]/,
    fix: 'Resolve both sides with fs.realpathSync before comparing file URLs, or share isMainModule().',
  },
  {
    id: 'path-to-file-url-resolve-reversed',
    re: /pathToFileURL\(\s*resolve\(\s*process\.argv\[1\][^)]*\)\)\.href\s*===\s*import\.meta\.url/,
    fix: 'Resolve both sides with fs.realpathSync before comparing file URLs, or share isMainModule().',
  },
];

function walk(dir, root, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (rel === 'mcp' || rel.startsWith('mcp/')) {
        // Skip packaged dist; still scan src/tests/scripts under each package.
        walk(full, root, out);
      } else {
        walk(full, root, out);
      }
    } else if (
      /\.(?:mjs|cjs|js|ts)$/.test(entry.name) &&
      !rel.includes('/dist/') &&
      // Suite bodies may embed reconstructed bad patterns as fixtures; still scan
      // helper CLIs under tests/ (e.g. verification-catalog-status.mjs).
      !/\.(?:tests?|Tests)\.(?:mjs|cjs|js|ts|py|sh|ps1)$/.test(entry.name) &&
      !/\.test\.(?:mjs|cjs|js|ts)$/.test(entry.name)
    ) {
      out.push(rel);
    }
  }
  return out;
}

export function findMainModuleRealpathViolations(source, label = '<source>') {
  const findings = [];
  // Collapse to one line per statement-ish region is unnecessary; scan full text.
  for (const rule of BAD) {
    if (rule.re.test(source)) {
      findings.push({
        file: label,
        rule: rule.id,
        reason: `Main-module detection compares process.argv[1] without realpathSync (${rule.id})`,
        remediation: rule.fix,
      });
    }
  }
  return findings;
}

export function scanMainModuleRealpath(root) {
  const abs = path.resolve(root);
  const files = walk(abs, abs);
  const violations = [];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(abs, rel), 'utf8');
    if (!text.includes('process.argv[1]') || !text.includes('import.meta.url')) continue;
    if (text.includes('isMainModule(')) continue;
    violations.push(...findMainModuleRealpathViolations(text, rel));
  }
  return { root: abs, filesScanned: files.length, violations };
}

function parseArgs(argv) {
  const opts = { root: process.cwd(), json: false, probe: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root' && argv[i + 1]) opts.root = argv[++i];
    else if (a === '--json') opts.json = true;
    else if (a === '--probe' && argv[i + 1]) opts.probe = argv[++i];
    else if (a === '--help' || a === '-h') opts.help = true;
    else {
      opts.error = `Unknown argument: ${a}`;
    }
  }
  return opts;
}

const thisFile = fileURLToPath(import.meta.url);
const isMain =
  Boolean(process.argv[1]) &&
  (() => {
    try {
      return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(thisFile);
    } catch {
      return false;
    }
  })();

if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || opts.error) {
    if (opts.error) process.stderr.write(`${opts.error}\n`);
    process.stderr.write(
      'Usage: node scripts/check-main-module-realpath.mjs [--root <dir>] [--json] [--probe <file>]\n',
    );
    process.exit(opts.error ? 2 : 0);
  }
  if (opts.probe) {
    const text = fs.readFileSync(opts.probe, 'utf8');
    const violations = findMainModuleRealpathViolations(text, opts.probe);
    if (opts.json) process.stdout.write(`${JSON.stringify({ violations }, null, 2)}\n`);
    else if (violations.length === 0) process.stdout.write('check-main-module-realpath: probe clean\n');
    else {
      for (const v of violations) {
        process.stderr.write(`FAIL [${v.rule}]: ${v.file} — ${v.reason}\n  Fix: ${v.remediation}\n`);
      }
    }
    process.exit(violations.length === 0 ? 0 : 1);
  }
  const result = scanMainModuleRealpath(opts.root);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.violations.length === 0) {
    process.stdout.write(
      `check-main-module-realpath: PASS (${result.filesScanned} file(s); PIT-TS-003)\n`,
    );
  } else {
    for (const v of result.violations) {
      process.stderr.write(`FAIL [${v.rule}]: ${v.file} — ${v.reason}\n  Fix: ${v.remediation}\n`);
    }
    process.stderr.write(
      `Run: node scripts/check-main-module-realpath.mjs --root .\nSSOT: contracts/pitfalls-catalog.json (PIT-TS-003)\n`,
    );
  }
  process.exit(result.violations.length === 0 ? 0 : 1);
}
