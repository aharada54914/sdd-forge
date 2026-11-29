#!/usr/bin/env node
// Check every shipped TLA+ model with TLC (v23-audit-remediation T-006 / AC-015).
//
// For each model in specs/self-verification/formal/mapping.json and each of its
// `negative_cfgs`, runs run-formal-gate.mjs in strict mode: the baseline CFG
// must pass (exit 0, every action enabled, state floor reached) and the
// negative CFG must violate exactly the named invariant (exit 12) or property
// (exit 13). Every .cfg in the directory must be referenced, so a new CFG can
// never sit unchecked. A missing jar or Java fails the run (no skip).
//
// Usage: node scripts/run-formal-models.mjs --jar <tla2tools.jar>
//          [--expected-tlc-version "<TLC2 Version ...>"] [--out reports/verification/formal-models.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFormalGate } from '../plugins/sdd-quality-loop/scripts/v2/run-formal-gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FORMAL_DIR = 'specs/self-verification/formal';

/** Builds the list of runs from mapping.json; throws on an unreferenced or missing CFG. */
export function planFormalRuns(root = ROOT, dir = FORMAL_DIR) {
  const abs = path.join(root, dir);
  const mapping = JSON.parse(fs.readFileSync(path.join(abs, 'mapping.json'), 'utf8'));
  const runs = [];
  const referenced = new Set();
  for (const [model, contract] of Object.entries(mapping.models)) {
    const baseline = `${model}.cfg`;
    referenced.add(baseline);
    const negatives = contract.negative_cfgs;
    if (!negatives || typeof negatives !== 'object' || Object.keys(negatives).length === 0)
      throw new Error(`${model}: mapping.json must list negative_cfgs`);
    if (!Number.isSafeInteger(contract.min_distinct_states))
      throw new Error(`${model}: mapping.json must set min_distinct_states`);
    for (const [cfg, expected] of Object.entries(negatives)) {
      const spec = typeof expected === 'string' ? { invariant: expected, exitCode: 12 } : expected;
      referenced.add(cfg);
      runs.push({ model, tla: `${dir}/${model}.tla`, cfg: `${dir}/${baseline}`, negativeCfg: `${dir}/${cfg}`, expected: spec.invariant ?? spec.property, exitCode: spec.exitCode ?? 12 });
    }
  }
  for (const file of fs.readdirSync(abs)) {
    if (!file.endsWith('.cfg')) continue;
    if (/\.scale\.cfg$/.test(file)) continue; // weekly scale configs (T-023), checked by full-regression
    if (!referenced.has(file)) throw new Error(`${dir}/${file} is not referenced by mapping.json (unchecked CFG)`);
  }
  for (const file of referenced) if (!fs.existsSync(path.join(abs, file))) throw new Error(`${dir}/${file} is missing`);
  return { runs, configCount: referenced.size };
}

function parseArgs(argv) {
  const args = { out: 'reports/verification/formal-models.json' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--jar') args.jar = argv[++i];
    else if (a === '--expected-tlc-version') args.expectedTlcVersion = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!args.jar) throw new Error('--jar is required');
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.resolve(args.jar))) throw new Error(`TLC jar not found: ${args.jar}`);
  const { runs, configCount } = planFormalRuns();
  const results = [];
  for (const run of runs) {
    const runId = `formal-models-${run.model}-${path.basename(run.negativeCfg, '.cfg').replace(/\./g, '-')}`;
    const report = runFormalGate({
      projectRoot: ROOT,
      tlaPath: run.tla,
      cfgPath: run.cfg,
      negativeCfgPath: run.negativeCfg,
      expectedViolatedInvariant: run.expected,
      expectedExitCode: run.exitCode,
      adapter: 'tlc',
      mode: 'strict',
      jarPath: path.resolve(args.jar),
      ci: true,
      runId,
      expectedTlcVersion: args.expectedTlcVersion ?? null,
    });
    const line = `${report.status.padEnd(16)} ${run.model} baseline=${run.cfg.split('/').pop()} negative=${run.negativeCfg.split('/').pop()} -> ${run.expected}`;
    process.stdout.write(`${line}${report.errors ? `  (${report.errors.join('; ')})` : ''}\n`);
    results.push({
      ...run,
      status: report.status,
      exitCode: report.exitCode,
      errors: report.errors ?? [],
      tlcVersion: report.tlcVersion ?? null,
      evidence: report.evidence ?? null,
      baseline: report.checker?.baseline ? { status: report.checker.baseline.status, distinctStates: report.checker.baseline.distinctStates, coverage: report.checker.baseline.coverage ?? null } : null,
      negative: report.checker?.negative ? { status: report.checker.negative.status, violatedInvariant: report.checker.negative.violatedInvariant, counterexample: report.checker.negative.counterexample ?? null } : null,
    });
  }
  const summary = { schema: 'sdd-formal-models/v1', configCount, runs: results, generatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(path.resolve(ROOT, args.out)), { recursive: true });
  fs.writeFileSync(path.resolve(ROOT, args.out), `${JSON.stringify(summary, null, 2)}\n`);
  const failed = results.filter((r) => r.status !== 'PASS');
  process.stdout.write(`formal-models: ${results.length - failed.length}/${results.length} PASS over ${configCount} CFGs\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### formal-models\n\n${results.length - failed.length}/${results.length} PASS over ${configCount} CFGs\n\n${failed.map((f) => `- ${f.model} ${f.negativeCfg}: ${f.status} ${f.errors.join('; ')}`).join('\n')}\n`);
  }
  return failed.length === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exit(main());
  } catch (error) {
    process.stderr.write(`run-formal-models: ${error.message}\n`);
    process.exit(2);
  }
}
