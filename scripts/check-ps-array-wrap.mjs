#!/usr/bin/env node
/**
 * PIT-PS-002 — refuse `$x = @( ... ) | Where-Object` without wrapping the pipeline.
 *
 * PowerShell unrolls a single-element (or empty) pipeline result. Assigning an
 * `@(...)` array subexpression piped through Where-Object, then reading
 * `.Count` under Set-StrictMode, fails when zero or one items remain
 * (install.ps1 V-01 / 8358a6c11). Wrap the whole pipeline: `$x = @( @(...) | Where-Object ... )`.
 *
 * Usage:
 *   node scripts/check-ps-array-wrap.mjs [--root <dir>] [--json]
 *   node scripts/check-ps-array-wrap.mjs --probe <file>
 *
 * Exit: 0 clean, 1 violations, 2 usage/IO error.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIR = new Set(['.git', 'node_modules', 'dist', 'reports', 'specs', 'handoffs']);

// `$name = @( ...balanced... ) | Where-Object` — the V-01 / StrictMode weed.
// Nested `@(` inside the outer array is allowed; the violation is piping the
// outer `@(...)` directly into Where-Object as the assignment RHS.
const ASSIGN_AT = /\$[A-Za-z_][\w]*\s*=\s*@\(/g;

function findMatchingParen(text, openIdx) {
  // openIdx points at '(' of '@('
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function findPsArrayWrapViolations(source, label = '<source>') {
  const findings = [];
  for (const m of source.matchAll(ASSIGN_AT)) {
    const atOpen = m.index + m[0].lastIndexOf('(');
    const close = findMatchingParen(source, atOpen);
    if (close < 0) continue;
    const after = source.slice(close + 1).match(/^\s*\|\s*Where-Object\b/);
    if (!after) continue;
    const line = source.slice(0, m.index).split(/\r?\n/).length;
    findings.push({
      file: label,
      line,
      rule: 'array-subexpression-piped-whereobject',
      reason:
        'Assignment pipes an @(...) array subexpression through Where-Object; empty/single results unroll and break .Count under StrictMode (PIT-PS-002)',
      remediation:
        'Wrap the pipeline: $x = @( @(...) | Where-Object { ... } ). SSOT: contracts/pitfalls-catalog.json (PIT-PS-002)',
    });
  }
  return findings;
}

function walk(dir, root, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (entry.isDirectory()) walk(full, root, out);
    else if (
      entry.name.endsWith('.ps1') &&
      !/\.(?:tests?|Tests)\.ps1$/i.test(entry.name)
    ) {
      out.push(rel);
    }
  }
  return out;
}

export function scanPsArrayWrap(root) {
  const abs = path.resolve(root);
  const files = walk(abs, abs);
  const violations = [];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(abs, rel), 'utf8');
    violations.push(...findPsArrayWrapViolations(text, rel));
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
      'Usage: node scripts/check-ps-array-wrap.mjs [--root <dir>] [--json] [--probe <file>]\n',
    );
    process.exit(opts.error ? 2 : 0);
  }
  if (opts.probe) {
    const text = fs.readFileSync(opts.probe, 'utf8');
    const violations = findPsArrayWrapViolations(text, opts.probe);
    if (opts.json) process.stdout.write(`${JSON.stringify({ violations }, null, 2)}\n`);
    else if (violations.length === 0) process.stdout.write('check-ps-array-wrap: probe clean\n');
    else {
      for (const v of violations) {
        process.stderr.write(`FAIL [${v.rule}]: ${v.file}:${v.line} — ${v.reason}\n  Fix: ${v.remediation}\n`);
      }
    }
    process.exit(violations.length === 0 ? 0 : 1);
  }
  const result = scanPsArrayWrap(opts.root);
  if (opts.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else if (result.violations.length === 0) {
    process.stdout.write(`check-ps-array-wrap: PASS (${result.filesScanned} file(s); PIT-PS-002)\n`);
  } else {
    for (const v of result.violations) {
      process.stderr.write(`FAIL [${v.rule}]: ${v.file}:${v.line} — ${v.reason}\n  Fix: ${v.remediation}\n`);
    }
    process.stderr.write(
      'Run: node scripts/check-ps-array-wrap.mjs --root .\nSSOT: contracts/pitfalls-catalog.json (PIT-PS-002)\n',
    );
  }
  process.exit(result.violations.length === 0 ? 0 : 1);
}
