import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const HOSTS = ['codex', 'antigravity'];
const GUARD_WORKER = 'scripts/hooks/lib/guard-worker.mjs';
const HARD_LIMIT_MS = 16_000;
const STARTED = 'fixture:worker-started';
const workerSource = [
  "import { writeSync } from 'node:fs';",
  "import { parentPort } from 'node:worker_threads';",
  "writeSync(2, 'fixture:worker-started\\n');",
  "setTimeout(() => parentPort.postMessage({ decision: 'allow' }), 20_000);",
].join('\n');

const observer = [
  "import { appendFileSync } from 'node:fs';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "import threads from 'node:worker_threads';",
  'if (threads.isMainThread) {',
  '  const Worker = threads.Worker;',
  '  const order = process.env.DOCTRINE_TEST_WORKER_ORDER;',
  '  threads.Worker = class extends Worker {',
  '    constructor(url, options) {',
  '      super(url, options);',
  "      this.once('exit', () => appendFileSync(order, 'worker exited\\n'));",
  '    }',
  '  };',
  '  syncBuiltinESMExports();',
  '  const write = process.stdout.write;',
  '  process.stdout.write = function (chunk, ...args) {',
  "    appendFileSync(order, 'reply written\\n');",
  '    return write.call(this, chunk, ...args);',
  '  };',
  '}',
].join('\n');

function event(host, command = 'git status') {
  return JSON.stringify(host === 'antigravity'
    ? { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: command } } }
    : { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
}

function launcherArgs(host, dir) {
  if (host === 'codex') {
    const manifest = JSON.parse(readFileSync(join(dir, 'hooks/hooks.json'), 'utf8'));
    const { command, timeout } = manifest.hooks.PreToolUse[0].hooks[0];
    assert.equal(timeout, 20);
    const nodeArguments = /^node -e "([^"]+)"$/.exec(command);
    assert.ok(nodeArguments, command);
    return ['-e', nodeArguments[1]];
  }

  // Use the generated opt-in template as the would-be host, without installing it.
  assert.equal(existsSync(join(dir, 'hooks.json')), false);
  const manifest = JSON.parse(readFileSync(join(dir, 'hooks.example.json'), 'utf8'));
  const { command } = manifest['doctrine-git'].PreToolUse[0].hooks[0];
  const nodeArguments = /^node "<absolute-pack-path>\/([^"]+)" --host antigravity$/.exec(command);
  assert.ok(nodeArguments, command);
  return [join(dir, nodeArguments[1]), '--host', 'antigravity'];
}

function pack(t, host) {
  const out = mkdtempSync(join(tmpdir(), 'doctrine guard lifecycle '));
  const stops = new Set();
  t.after(async () => {
    await Promise.all([...stops].map(stop => stop()));
    rmSync(out, { recursive: true, force: true });
  });
  const spec = loadRegistry().hosts.find(spec => spec.id === host);
  const { dir } = buildPackage(spec, { root: process.cwd(), out });
  const env = { ...process.env, PLUGIN_ROOT: dir, NODE_OPTIONS: '', DOCTRINE_HOOK_TRACE: '0' };
  return { host, out, dir, env, stops, args: launcherArgs(host, dir) };
}

function runSync(pack, input, executable = process.execPath) {
  return spawnSync(executable, pack.args, {
    cwd: pack.dir, env: pack.env, encoding: 'utf8', input, timeout: HARD_LIMIT_MS,
  });
}

function runLive(pack, { input = event(pack.host), holdOpen = false, preload = [] } = {}) {
  const child = spawn(process.execPath, [...preload, ...pack.args], { cwd: pack.dir, env: pack.env });
  let stdout = '';
  let stderr = '';
  let error;
  let sentSignal = false;
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  child.on('error', err => { error = err; });
  // The reader may close the pipe while the test still holds it open.
  child.stdin.on('error', err => { if (err.code !== 'EPIPE') error = err; });
  const deadline = setTimeout(() => { sentSignal = child.kill('SIGKILL'); }, HARD_LIMIT_MS);
  const closed = new Promise(resolve => child.once('close', (status, signal) => {
    clearTimeout(deadline);
    pack.stops.delete(stop);
    resolve({ status, signal, stdout, stderr, error, sentSignal });
  }));
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    return closed;
  };
  pack.stops.add(stop);
  if (holdOpen) child.stdin.write(input);
  else child.stdin.end(input);
  return { child, closed };
}

function deny(host, out, reason) {
  assert.equal(out.error, undefined);
  assert.equal(out.status, 0, out.stderr);
  // JSON.parse rejects extra decisions even if that second decision is on another line.
  const decision = JSON.parse(out.stdout);
  if (host === 'codex') {
    assert.deepEqual(Object.keys(decision), ['hookSpecificOutput']);
    assert.equal(decision.hookSpecificOutput.hookEventName, 'PreToolUse');
    assert.equal(decision.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(decision.hookSpecificOutput.permissionDecisionReason, reason);
  } else {
    assert.equal(decision.decision, 'deny');
    assert.match(decision.reason, reason);
  }
}

function allow(host, out) {
  assert.equal(out.error, undefined);
  assert.equal(out.status, 0, out.stderr);
  if (host === 'codex') assert.equal(out.stdout, '');
  else assert.deepEqual(JSON.parse(out.stdout), { decision: 'allow' });
}

function stall(pack) {
  const preload = join(pack.out, 'observe-worker.mjs');
  const order = join(pack.out, 'worker-order');
  writeFileSync(preload, observer);
  writeFileSync(join(pack.dir, GUARD_WORKER), workerSource);
  return { fixture: { ...pack, env: { ...pack.env, DOCTRINE_TEST_WORKER_ORDER: order } },
    preload: ['--import', pathToFileURL(preload).href], order };
}

for (const host of HOSTS) {
  test(host + ' generated wrapper defers benign input, bounds stdin, and diagnoses missing worker', async t => {
    const fixture = pack(t, host);
    allow(host, runSync(fixture, event(host)));
    const idle = await runLive(fixture, { holdOpen: true }).closed;
    allow(host, idle);
    const incomplete = await runLive(fixture, { input: event(host).slice(0, -1), holdOpen: true }).closed;
    deny(host, incomplete, /input stalled before a complete event/);
    const oversized = await runLive(fixture, { input: Buffer.alloc(8 * 1024 * 1024 + 1, 0x20), holdOpen: true }).closed;
    deny(host, oversized, /input exceeded the byte limit/);

    rmSync(join(fixture.dir, GUARD_WORKER));
    const missing = runSync(fixture, event(host));
    allow(host, missing);
    assert.equal(missing.stderr.trim(), 'DOCTRINE-HOOK:missing-worker: Packaged shell guard worker is missing.');
    deny(host, runSync(fixture, event(host, '')), /guard-error/);
    deny(host, runSync(fixture, '{}'), /guard-error/);

    writeFileSync(join(fixture.dir, GUARD_WORKER), "import './absent-fixture-dependency.mjs';\n");
    const broken = runSync(fixture, event(host));
    deny(host, broken, /guard-error/);
    assert.doesNotMatch(broken.stderr, /missing-worker/);

    rmSync(join(fixture.dir, 'scripts/hooks/hosts', host + '.mjs'));
    deny(host, runSync(fixture, event(host)), /guard-error/);
    const unavailable = runSync(fixture, event(host), join(fixture.out, 'missing-node'));
    assert.equal(unavailable.error.code, 'ENOENT');
    assert.equal(unavailable.stdout ?? '', '');

    rmSync(join(fixture.dir, 'scripts/hooks/git-guard.mjs'));
    const entryMissing = runSync(fixture, event(host));
    assert.equal(entryMissing.error, undefined);
    assert.notEqual(entryMissing.status, 0);
    assert.equal(entryMissing.stdout, '');
    assert.match(entryMissing.stderr, /MODULE_NOT_FOUND/);
  });

  test(host + ' generated wrapper times out a started worker and reaps it before its sole denial', async t => {
    const { fixture, preload, order } = stall(pack(t, host));
    const completed = await runLive(fixture, { preload }).closed;
    assert.match(completed.stderr, new RegExp(STARTED));
    assert.equal(completed.sentSignal, false);
    deny(host, completed, /guard-error/);
    assert.equal(readFileSync(order, 'utf8'), 'worker exited\nreply written\n');
  });
}

test('a forced exit after worker start ends the process that owns the worker', async t => {
  const { fixture, preload } = stall(pack(t, 'codex'));
  const { child, closed } = runLive(fixture, { preload });
  const started = new Promise(resolve => {
    let stderr = '';
    child.stderr.on('data', chunk => {
      stderr += chunk;
      if (stderr.includes(STARTED)) resolve(true);
    });
  });
  assert.equal(await Promise.race([started, closed.then(() => false)]), true);
  assert.equal(child.kill('SIGKILL'), true);
  const complete = await closed;
  assert.equal(complete.signal, 'SIGKILL');
  assert.equal(complete.stdout, '');
});
