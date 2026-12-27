import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs, { existsSync, mkdirSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { indexGate } from '../../scripts/hooks/lib/index-gate.mjs';
import { handle } from '../../scripts/hooks/output-trim.mjs';
import { rmTmp } from './helpers.mjs';
import { makeContextTmp } from './context-fixture.mjs';

const TEXT = 'Application output with ordinary searchable evidence.\n'.repeat(310);
const WINDOWS_ONLY = { skip: process.platform !== 'win32' };

function setup(context, outcome, { folder = true } = {}) {
  const dir = makeContextTmp('doctrine-index-gate-');
  context.after(() => rmTmp(dir));
  const index = path.join(dir, 'context-index', 'claude');
  if (folder) mkdirSync(index, { recursive: true });
  const spawn = context.mock.method(childProcess, 'spawnSync', () => outcome());
  syncBuiltinESMExports();
  context.after(() => {
    spawn.mock.restore();
    syncBuiltinESMExports();
  });
  const env = { CLAUDE_PLUGIN_DATA: dir, DOCTRINE_DATA_DIR: dir };
  let use = 0;
  const run = (session = 'index-gate-test', cwd = path.join(dir, 'checkout')) => handle({
    hook_event_name: 'PostToolUse',
    cwd,
    session_id: session,
    tool_use_id: `toolu-${use += 1}`,
    tool_name: 'PowerShell',
    tool_input: {},
    tool_response: { stdout: TEXT, stderr: '' },
  }, env);
  return { dir, index, env, run, checks: () => spawn.mock.callCount() };
}

const stdoutOf = (feedback) => feedback.hookSpecificOutput.updatedToolOutput.stdout;

test('a refused folder is checked and reported once per session, and large output is still trimmed', WINDOWS_ONLY, (context) => {
  const { run, checks } = setup(context, () => ({ status: 16 }));
  const first = run();
  assert.match(first.systemMessage, /another account or group has access.*\(check: untrusted-ace\).*IMPERIUM_CONTEXT=off/);
  assert.match(first.systemMessage, /Tool output is kept; only search and lookup indexing is off/);
  assert.doesNotMatch(first.systemMessage, /[\\]|S-1-5/);
  for (const feedback of [run(), run()]) {
    assert.equal(feedback.systemMessage, undefined);
    assert.ok(stdoutOf(feedback).length < TEXT.length);
    assert.match(stdoutOf(feedback), /\[trimmed \d+ chars; full output: /);
  }
  assert.equal(checks(), 1);
  assert.ok(run('another-session').systemMessage);
  assert.equal(checks(), 2);
});

test('a changed folder is checked again, without repeating the message', WINDOWS_ONLY, (context) => {
  let status = 16;
  const { run, checks, index } = setup(context, () => ({ status }));
  run();
  writeFileSync(path.join(index, 'changed'), '');
  assert.equal(run().systemMessage, undefined);
  assert.equal(checks(), 2);
});

test('a remembered private answer never replaces the check before a write', WINDOWS_ONLY, (context) => {
  let status = 10;
  const { run, checks, index } = setup(context, () => ({ status }));
  assert.match(stdoutOf(run()), /Indexed tool output/);
  assert.match(stdoutOf(run()), /Indexed tool output/);
  assert.equal(checks(), 3);
  const stored = readdirSync(index).sort();

  status = 16;
  const refused = run();
  assert.doesNotMatch(stdoutOf(refused), /Indexed tool output/);
  assert.match(refused.systemMessage, /untrusted-ace/);
  assert.deepEqual(readdirSync(index).sort(), stored);
});

test('a forged private memory does not open a refused folder', WINDOWS_ONLY, (context) => {
  const { run, dir, index } = setup(context, () => ({ status: 16 }));
  mkdirSync(path.join(dir, 'index-gate'));
  writeFileSync(path.join(dir, 'index-gate', 'index-gate-test.json'), JSON.stringify({ [index]: { status: 'private' } }));
  assert.doesNotMatch(stdoutOf(run()), /Indexed tool output/);
  assert.deepEqual(readdirSync(index), []);
});

test('a folder the index creates is judged once it exists', WINDOWS_ONLY, (context) => {
  const { run, checks, index } = setup(context, () => ({ status: 16 }), { folder: false });
  assert.match(run().systemMessage, /untrusted-ace/);
  const first = checks();
  run();
  assert.equal(checks(), first);
  rmdirSync(index);
  run();
  assert.ok(checks() > first);
});

test('a check too slow to repeat skips indexing for that command only', WINDOWS_ONLY, (context) => {
  let clock = 0;
  context.mock.method(performance, 'now', () => clock);
  const { run, checks } = setup(context, () => { clock += 4000; return { status: 10 }; });
  assert.doesNotMatch(stdoutOf(run()), /Indexed tool output/);
  assert.equal(checks(), 1);
  assert.match(stdoutOf(run()), /Indexed tool output/);
  assert.equal(checks(), 2);
});

test('a slow refusal by the index is not followed by a second check', WINDOWS_ONLY, (context) => {
  let clock = 0;
  context.mock.method(performance, 'now', () => clock);
  let status = 16;
  const { run, checks } = setup(context, () => { clock += 5500; return { status }; }, { folder: false });
  assert.match(run().systemMessage, /could not verify private index permissions/);
  assert.equal(checks(), 1);
});

test('a status a passing failure can produce is checked again after ten minutes', WINDOWS_ONLY, (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  let status = 12;
  const { run, checks } = setup(context, () => ({ status }));
  assert.match(run().systemMessage, /descriptor/);
  run();
  assert.equal(checks(), 1);
  now += 11 * 60 * 1000;
  status = 10;
  assert.match(stdoutOf(run()), /Indexed tool output/);
});

test('a lasting refusal is not checked again', WINDOWS_ONLY, (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const { run, checks } = setup(context, () => ({ status: 16 }));
  run();
  now += 24 * 60 * 60 * 1000;
  run();
  assert.equal(checks(), 1);
});

test('a Codex hook without a data folder remembers under the Doctrine home', WINDOWS_ONLY, (context) => {
  const { dir } = setup(context, () => ({ status: 16 }));
  context.mock.method(os, 'homedir', () => dir);
  const input = { cwd: path.join(dir, 'checkout'), session_id: 'codex-gate', tool_use_id: 'toolu-1', tool_name: 'Bash' };
  assert.equal(indexGate(input, TEXT, { CODEX_HOME: dir }, 'codex').open, true);
  mkdirSync(path.join(dir, 'imperium-tools', 'context-index', 'codex'), { recursive: true });
  assert.equal(indexGate(input, TEXT, { CODEX_HOME: dir }, 'codex').open, false);
  assert.equal(existsSync(path.join(dir, '.doctrine', 'index-gate', 'codex-gate.json')), true);
});

test('nothing is checked or reported where the index would refuse without a check', WINDOWS_ONLY, (context) => {
  const { run, checks, dir } = setup(context, () => ({ status: 16 }));
  assert.equal(run('index-gate-test', dir).systemMessage, undefined);
  assert.equal(run('index-gate-test', 'relative').systemMessage, undefined);
  assert.equal(checks(), 0);
});

test('a lasting refusal is still reported after a passing failure was', WINDOWS_ONLY, (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  let outcome = { error: { code: 'ETIMEDOUT' } };
  const { run } = setup(context, () => outcome);
  assert.match(run().systemMessage, /timed out/);
  now += 11 * 60 * 1000;
  outcome = { status: 16 };
  assert.match(run().systemMessage, /\(check: untrusted-ace\)/);
  assert.equal(run().systemMessage, undefined);
});

test('the index\'s own warning is shown once when its check fails only in passing', WINDOWS_ONLY, (context) => {
  let calls = 0;
  // The first check passes; then each command's index check fails and the recheck passes.
  const { run, checks } = setup(context, () => ({ status: (calls += 1) % 2 ? 10 : 12 }));
  assert.match(run().systemMessage, /could not verify private index permissions/);
  assert.equal(run().systemMessage, undefined);
  assert.equal(run().systemMessage, undefined);
  assert.equal(checks(), 7);
});

test('without a writable memory only the index checks the folder', WINDOWS_ONLY, (context) => {
  const { run, checks, dir } = setup(context, () => ({ status: 10 }));
  writeFileSync(path.join(dir, 'index-gate'), '');
  assert.match(stdoutOf(run()), /Indexed tool output/);
  assert.match(stdoutOf(run()), /Indexed tool output/);
  assert.equal(checks(), 2);
});

// A parallel hook can read the shared memory before another has written it; the message has its own atomic marker.
test('the message is not repeated when the shared memory was lost', WINDOWS_ONLY, (context) => {
  const { run, checks, dir } = setup(context, () => ({ status: 16 }));
  assert.ok(run().systemMessage);
  rmSync(path.join(dir, 'index-gate', 'index-gate-test.json'));
  assert.equal(run().systemMessage, undefined);
  assert.equal(checks(), 2);
});

function busyRename(context, failures) {
  const real = fs.renameSync;
  let left = failures;
  const mock = context.mock.method(fs, 'renameSync', (from, to) => {
    if (String(to).includes('index-gate') && (left -= 1) >= 0) throw Object.assign(new Error('busy'), { code: 'EPERM' });
    return real(from, to);
  });
  context.after(() => mock.mock.restore());
}

test('a memory another hook holds open is written on a later try', WINDOWS_ONLY, (context) => {
  const { run, checks } = setup(context, () => ({ status: 16 }));
  busyRename(context, 2);
  assert.match(run().systemMessage, /\(check: untrusted-ace\)/);
  run();
  assert.equal(checks(), 1);
});

test('the index\'s own warning is shown once when the memory stays busy', WINDOWS_ONLY, (context) => {
  const { run } = setup(context, () => ({ status: 16 }));
  busyRename(context, Infinity);
  assert.match(run().systemMessage, /could not verify private index permissions/);
  assert.equal(run().systemMessage, undefined);
});
