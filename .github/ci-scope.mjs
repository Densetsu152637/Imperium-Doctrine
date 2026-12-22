#!/usr/bin/env node
// The one place the Docs workflow decides what to run, and whether what ran is enough.
// `scope`: a pull request into a release train (`release/**`) is `cheap`; everything else, including a
// missing or unexpected input, is `full`. Writes `scope=<cheap|full>` and `os=<JSON list>` to GITHUB_OUTPUT.
// `gate`: reads NEEDS (`toJSON(needs)`) and SCOPE; succeeds only when every job that should run succeeded.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SYSTEMS = Object.freeze({
  cheap: Object.freeze(['ubuntu-latest']),
  full: Object.freeze(['ubuntu-latest', 'windows-latest', 'macos-latest']),
});
/** Jobs the gate waits for; the workflow's `gate` job must list exactly these in `needs`. */
export const JOBS = Object.freeze(['scope', 'docs', 'freeze', 'plan-windows', 'xhost']);
const CHEAP_SKIPS = Object.freeze(['plan-windows']);
const TRAIN_BASE = /^release\/.+/;

export const decideScope = ({ eventName, baseRef } = {}) =>
  eventName === 'pull_request' && typeof baseRef === 'string' && TRAIN_BASE.test(baseRef) ? 'cheap' : 'full';

/** An unknown or empty scope is judged as `full`. */
export const checkGate = ({ needs, scope }) => {
  if (typeof needs !== 'object' || needs === null) return { ok: false, error: ['needs is not an object'] };
  const maySkip = scope === 'cheap' ? CHEAP_SKIPS : [];
  const names = [...new Set([...JOBS, ...Object.keys(needs)])];
  const failures = names
    .map((name) => ({ name, result: needs[name]?.result ?? 'missing' }))
    .filter(({ name, result }) => result !== 'success' && !(result === 'skipped' && maySkip.includes(name)))
    .map(({ name, result }) => `${name}: ${result}`);
  return failures.length ? { ok: false, error: failures } : { ok: true, value: names };
};

const parseJson = (text) => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error: [`NEEDS is not JSON: ${error.message}`] };
  }
};

const runScope = (env) => {
  const scope = decideScope({ eventName: env.EVENT_NAME, baseRef: env.BASE_REF });
  const lines = `scope=${scope}\nos=${JSON.stringify(SYSTEMS[scope])}\n`;
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines);
  process.stdout.write(lines);
  return 0;
};

const runGate = (env) => {
  const parsed = parseJson(env.NEEDS ?? '');
  const verdict = parsed.ok ? checkGate({ needs: parsed.value, scope: env.SCOPE }) : parsed;
  process.stdout.write(verdict.ok ? `gate passed: ${verdict.value.join(', ')}\n` : `gate failed: ${verdict.error.join('; ')}\n`);
  return verdict.ok ? 0 : 1;
};

const COMMANDS = { scope: runScope, gate: runGate };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = Object.hasOwn(COMMANDS, process.argv[2]) ? COMMANDS[process.argv[2]] : undefined;
  if (!command) process.stderr.write('usage: node .github/ci-scope.mjs <scope|gate>\n');
  process.exitCode = command ? command(process.env) : 2;
}
