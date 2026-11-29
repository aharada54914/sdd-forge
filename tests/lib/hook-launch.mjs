// Discovery and invocation of every host hook launcher that runs sdd-soft-guard.mjs
// (v23-audit-remediation REQ-001 / REQ-018). Launchers are discovered from the
// repository rather than listed by hand, so a new host that forgets the sandbox
// flags fails the parity test instead of silently escaping it (audit H1 addendum).
import fs from 'node:fs';
import path from 'node:path';

export const GUARD_SCRIPT = 'scripts/v2/sdd-soft-guard.mjs';

/** Node permission flags every hook launcher must pass, in this order (design.md 2.2). */
export const HOOK_PERMISSION_FLAGS = Object.freeze([
  '--permission',
  '--allow-fs-read=*',
  '--allow-fs-write=.sdd/drift-events.jsonl',
  '--disable-proto=throw',
  '--disallow-code-generation-from-strings',
]);

/** Read-only profile for sdd-doctor in CI: the hook flags without any write grant. */
export const READONLY_PERMISSION_FLAGS = Object.freeze(
  HOOK_PERMISSION_FLAGS.filter((flag) => !flag.startsWith('--allow-fs-write=')),
);

/** Launcher arguments that would let repository files feed the launcher (REQ-018 static check). */
export const FORBIDDEN_LAUNCH_ARGS = Object.freeze([
  '--env-file',
  '--env-file-if-exists',
  '--config-file',
  '--experimental-config-file',
  '--import',
  '--require',
  '-r',
  '--loader',
  '--experimental-loader',
]);

function walkJsonFiles(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsonFiles(abs, out);
    else if (entry.isFile() && entry.name.endsWith('.json') && /hooks/i.test(path.relative(dir, abs) + abs)) out.push(abs);
  }
}

function collectStrings(node, trail, out) {
  if (typeof node === 'string') {
    out.push({ trail, value: node });
  } else if (Array.isArray(node)) {
    node.forEach((child, index) => collectStrings(child, [...trail, index], out));
  } else if (node && typeof node === 'object') {
    for (const [key, child] of Object.entries(node)) collectStrings(child, [...trail, key], out);
  }
}

function getAt(root, trail) {
  return trail.reduce((node, key) => (node == null ? undefined : node[key]), root);
}

function classify(file, json, hit) {
  const parentTrail = hit.trail.slice(0, -1);
  const key = hit.trail.at(-1);
  // Exec form: { command: "node", args: [..., ".../sdd-soft-guard.mjs", ...] }
  if (typeof key === 'number' && parentTrail.at(-1) === 'args') {
    const owner = getAt(json, parentTrail.slice(0, -1));
    if (owner?.command !== 'node') throw new Error(`${file}: exec hook args must launch "node"`);
    return { kind: 'exec', trail: parentTrail.slice(0, -1), spec: owner };
  }
  if (key === 'command_windows') return { kind: 'node-e', trail: hit.trail, spec: hit.value };
  if (key === 'powershell') return { kind: 'powershell', trail: hit.trail, spec: hit.value };
  if (key === 'bash' || key === 'command') return { kind: 'bash', trail: hit.trail, spec: hit.value };
  throw new Error(`${file}: unrecognized hook launcher shape at ${hit.trail.join('.')}`);
}

/**
 * Returns every launcher of sdd-soft-guard.mjs under plugins/. Throws on a shape
 * it cannot parse, so new host formats cannot pass unchecked.
 */
export function discoverHookLaunchers(repoRoot) {
  const files = [];
  walkJsonFiles(path.join(repoRoot, 'plugins'), files);
  const launchers = [];
  for (const abs of files.sort()) {
    const text = fs.readFileSync(abs, 'utf8');
    if (!text.includes('sdd-soft-guard.mjs')) continue;
    const json = JSON.parse(text);
    const strings = [];
    collectStrings(json, [], strings);
    const seen = new Set();
    for (const hit of strings) {
      if (!hit.value.includes('sdd-soft-guard.mjs') && !(hit.trail.at(-1) === 'command_windows' && hit.value.includes("'sdd-soft-guard.mjs'"))) continue;
      if (hit.trail.includes('description')) continue;
      const launcher = classify(path.relative(repoRoot, abs), json, hit);
      const id = `${path.relative(repoRoot, abs)}#${launcher.trail.join('.')}`;
      if (seen.has(id)) continue;
      seen.add(id);
      launchers.push({ id, file: path.relative(repoRoot, abs), ...launcher });
    }
  }
  return launchers;
}

function unquote(token) {
  return token.replace(/^'(.*)'$/s, '$1').replace(/^"(.*)"$/s, '$1');
}

/** Extracts the Node flags a launcher passes before the guard script. */
export function extractLaunchFlags(launcher) {
  if (launcher.kind === 'exec') {
    const args = launcher.spec.args;
    const idx = args.findIndex((a) => a.endsWith('sdd-soft-guard.mjs'));
    return args.slice(0, idx);
  }
  if (launcher.kind === 'node-e') {
    const m = /spawnSync\(process\.execPath,\[(.*?)p\.join\(r,'scripts','v2','sdd-soft-guard\.mjs'\)/s.exec(launcher.spec);
    if (!m) throw new Error(`${launcher.id}: cannot parse command_windows spawnSync argv`);
    return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
  }
  // bash / powershell: the tokens between the final "node" invocation and the guard script.
  const m = /(?:^|[\s;&])(?:&\s+)?node\s+(.*?)\s+(?:"[^"]*sdd-soft-guard\.mjs"|\S*sdd-soft-guard\.mjs|\$guard)(?=\s)/s.exec(launcher.spec);
  if (!m) throw new Error(`${launcher.id}: cannot locate the node invocation of the guard`);
  return m[1].trim().split(/\s+/).map(unquote);
}

/**
 * Builds a spawnable invocation of a launcher. When `scriptOverride` is given, the
 * guard script path is replaced with it (used to run a sandbox probe under the
 * launcher's exact flags).
 */
export function buildInvocation(launcher, { pluginRoot, projectDir, scriptOverride, env = {} }) {
  const hostEnv = {
    ...process.env,
    ...env,
    CLAUDE_PLUGIN_ROOT: pluginRoot,
    CODEX_PLUGIN_ROOT: pluginRoot,
    PLUGIN_ROOT: pluginRoot,
    COPILOT_PLUGIN_ROOT: pluginRoot,
    extensionPath: path.join(pluginRoot, 'gemini'),
  };
  const script = scriptOverride || path.join(pluginRoot, GUARD_SCRIPT);
  if (launcher.kind === 'exec') {
    const args = launcher.spec.args.map((a) =>
      a.endsWith('sdd-soft-guard.mjs') ? script : a.replaceAll('${CLAUDE_PLUGIN_ROOT}', pluginRoot),
    );
    return { cmd: process.execPath, args, env: hostEnv, cwd: projectDir };
  }
  if (launcher.kind === 'node-e') {
    // `node -e "<js>"`: run the embedded program directly so the check is
    // platform-neutral (cmd.exe quoting is not exercised; the argv it builds is).
    const m = /^node -e "(.*)"$/s.exec(launcher.spec);
    if (!m) throw new Error(`${launcher.id}: command_windows must be node -e "<program>"`);
    let code = m[1].replaceAll('\\"', '"');
    if (scriptOverride) code = code.replace("p.join(r,'scripts','v2','sdd-soft-guard.mjs')", JSON.stringify(scriptOverride));
    return { cmd: process.execPath, args: ['-e', code], env: hostEnv, cwd: projectDir };
  }
  if (launcher.kind === 'powershell') {
    let code = launcher.spec;
    if (scriptOverride) code = code.replace('$guard --emit', `'${scriptOverride}' --emit`);
    code = code.replace('& node ', `& '${process.execPath}' `);
    return { cmd: 'pwsh', args: ['-NoProfile', '-NonInteractive', '-Command', code], env: hostEnv, cwd: projectDir };
  }
  let code = launcher.spec;
  // Replace only the launched script (the last occurrence); earlier occurrences
  // are existence checks such as Copilot's `[ -f ".../sdd-soft-guard.mjs" ]`.
  const occurrences = [...code.matchAll(/"[^"]*sdd-soft-guard\.mjs"|\.\/scripts\/v2\/sdd-soft-guard\.mjs/g)];
  const last = occurrences.at(-1);
  if (!last) throw new Error(`${launcher.id}: no guard script token to launch`);
  code = code.slice(0, last.index) + JSON.stringify(script) + code.slice(last.index + last[0].length);
  code = code.replace(/(^|[\s;])node /, `$1${JSON.stringify(process.execPath)} `);
  return { cmd: 'bash', args: ['-c', code], env: hostEnv, cwd: projectDir };
}
