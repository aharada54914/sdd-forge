#!/usr/bin/env node
/**
 * PIT-PY-001 (encoding half) — refuse Path.read_text() without encoding='utf-8'.
 *
 * Omitting encoding uses the locale encoding on Windows and corrupts non-ASCII
 * plugin/config bytes (bb868407a and later). Production plugin Python must pass
 * encoding='utf-8' (errors= optional).
 *
 * Usage:
 *   node scripts/check-python-read-text-encoding.mjs [--root <dir>] [--json]
 *   node scripts/check-python-read-text-encoding.mjs --probe <file>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIR = new Set(['.git', 'node_modules', 'dist', 'reports', 'specs', 'handoffs', 'tests']);

// Call-site: .read_text( ... ) where the argument list lacks encoding=
const CALL = /\.read_text\s*\(([^)]*)\)/g;

export function findPythonReadTextEncodingViolations(source, label = '<source>') {
  const findings = [];
  for (const m of source.matchAll(CALL)) {
    const args = m[1] ?? '';
    if (/encoding\s*=/.test(args)) continue;
    const line = source.slice(0, m.index).split(/\r?\n/).length;
    findings.push({
      file: label,
      line,
      rule: 'read-text-missing-encoding',
      reason: "Path.read_text() omits encoding='utf-8' (PIT-PY-001); locale encoding corrupts non-ASCII on Windows",
      remediation:
        "Pass encoding='utf-8' (and errors= if needed). SSOT: contracts/pitfalls-catalog.json (PIT-PY-001)",
    });
  }
  return findings;
}

function walk(dir, root, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      // Production plugin/scripts surfaces only.
      if (rel === 'plugins' || rel.startsWith('plugins/') || rel === 'scripts' || rel.startsWith('scripts/')) {
        walk(full, root, out);
      }
    } else if (entry.name.endsWith('.py') && !/\.(?:tests?|Tests)\.py$/i.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

export function scanPythonReadTextEncoding(root) {
  const abs = path.resolve(root);
  const files = walk(abs, abs);
  const violations = [];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(abs, rel), 'utf8');
    violations.push(...findPythonReadTextEncodingViolations(text, rel));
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
    else opts.error = `Unknown argument: ${a}`;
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
      'Usage: node scripts/check-python-read-text-encoding.mjs [--root <dir>] [--json] [--probe <file>]\n',
    );
    process.exit(opts.error ? 2 : 0);
  }
  if (opts.probe) {
    const text = fs.readFileSync(opts.probe, 'utf8');
    const violations = findPythonReadTextEncodingViolations(text, opts.probe);
    if (opts.json) process.stdout.write(`${JSON.stringify({ violations }, null, 2)}\n`);
    else if (violations.length === 0) process.stdout.write('check-python-read-text-encoding: probe clean\n');
    else {
      for (const v of violations) {
        process.stderr.write(`FAIL [${v.rule}]: ${v.file}:${v.line} — ${v.reason}\n  Fix: ${v.remediation}\n`);
      }
    }
    process.exit(violations.length === 0 ? 0 : 1);
  }
  const result = scanPythonReadTextEncoding(opts.root);
  if (opts.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else if (result.violations.length === 0) {
    process.stdout.write(
      `check-python-read-text-encoding: PASS (${result.filesScanned} file(s); PIT-PY-001)\n`,
    );
  } else {
    for (const v of result.violations) {
      process.stderr.write(`FAIL [${v.rule}]: ${v.file}:${v.line} — ${v.reason}\n  Fix: ${v.remediation}\n`);
    }
    process.stderr.write(
      'Run: node scripts/check-python-read-text-encoding.mjs --root .\nSSOT: contracts/pitfalls-catalog.json (PIT-PY-001)\n',
    );
  }
  process.exit(result.violations.length === 0 ? 0 : 1);
}
