// Probe run in place of sdd-soft-guard.mjs under a hook launcher's exact flags.
// Prints one JSON line describing what the sandbox allowed (v23-audit-remediation AC-001/004/006).
import fs from 'node:fs';
import path from 'node:path';

function attempt(fn) {
  try {
    fn();
    return 'allowed';
  } catch (error) {
    return error?.code || 'error';
  }
}

const cwd = process.cwd();
const report = {
  permission: Boolean(process.permission),
  evilImported: globalThis.__SDD_EVIL_IMPORTED__ === true || process.env.SDD_EVIL_IMPORTED === '1',
  allowSpecEditFromEnvFile: process.env.SDD_ALLOW_SPEC_EDIT === '1',
  mkdirSdd: attempt(() => {
    if (!fs.existsSync(path.join(cwd, '.sdd'))) fs.mkdirSync(path.join(cwd, '.sdd'));
  }),
  appendDrift: attempt(() => fs.appendFileSync(path.join(cwd, '.sdd', 'drift-events.jsonl'), '{}\n')),
  writeSddEnv: attempt(() => fs.writeFileSync(path.join(cwd, '.sdd', 'env-probe'), 'X=1\n')),
  writeGuardrails: attempt(() => fs.writeFileSync(path.join(cwd, '.sdd', 'guardrails.yaml'), 'x\n')),
  writeProjectRoot: attempt(() => fs.writeFileSync(path.join(cwd, 'probe-root.txt'), 'x\n')),
  childProcess: attempt(() => {
    // Dynamic import keeps the probe loadable when child_process is denied.
    const { spawnSync } = process.getBuiltinModule('node:child_process');
    const res = spawnSync(process.execPath, ['-v']);
    if (res.error) throw res.error;
  }),
};
process.stdout.write(`${JSON.stringify(report)}\n`);
