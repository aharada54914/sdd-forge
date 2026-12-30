import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspect } from 'node:util';

export default async function* report(events) {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (revision !== process.env.GITHUB_SHA || process.env.RUNNER_OS !== 'Linux') {
    throw new Error('expected the current Linux CI candidate');
  }
  const pending = new Set(readdirSync('tests')
    .filter(name => name.endsWith('.test.mjs'))
    .map(name => resolve('tests', name)));
  if (!pending.size) throw new Error('no test suites');
  let success = false;
  for await (const { type, data } of events) {
    if (type === 'test:fail') yield inspect(data, { depth: 5 }) + '\n';
    if (type !== 'test:summary') continue;
    if (!data.file) {
      success = data.success;
      continue;
    }
    const { passed, tests } = data.counts;
    if (data.success && passed > 0 && passed === tests) pending.delete(resolve(data.file));
    yield JSON.stringify({ revision, file: data.file, counts: data.counts }) + '\n';
  }
  if (!success || pending.size) throw new Error('missing, failed or skipped tests: ' + [...pending].join(', '));
}
