import '../../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { buildPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const HOSTS = ['codex', 'antigravity'];
const GUARD_WORKER = 'scripts/hooks/lib/guard-worker.mjs';
const HARD_LIMIT_MS = 16_000;
const GUARDED = 'git push --force origin main';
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
  "  process.once('exit', code => appendFileSync(order, 'wrapper exited ' + code + '\\n'));",
  '}',
].join('\n');

const invokerSource = [
  'process.stdout.write(process.env.DOCTRINE_TEST_EVENT);',
  "process.stdin.once('data', () => process.exit(23));",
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
  const start = performance.now();
  const child = spawn(process.execPath, [...preload, ...pack.args], { cwd: pack.dir, env: pack.env });
  let stdout = '';
  let stderr = '';
  let error;
  let stdinError;
  let sentSignal = false;
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  const started = new Promise(resolve => child.stderr.setEncoding('utf8').on('data', chunk => {
    stderr += chunk;
    if (stderr.includes(STARTED)) resolve(stderr);
  }));
  child.on('error', err => { error = err; });
  child.stdin.on('error', err => { stdinError = err; });
  const deadline = setTimeout(() => { sentSignal = child.kill('SIGKILL'); }, HARD_LIMIT_MS);
  const closed = new Promise(resolve => child.once('close', (status, signal) => {
    clearTimeout(deadline);
    pack.stops.delete(stop);
    resolve({ status, signal, stdout, stderr, error, stdinError, sentSignal, elapsedMs: performance.now() - start });
  }));
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    return closed;
  };
  pack.stops.add(stop);
  if (input !== null) {
    if (holdOpen) child.stdin.write(input);
    else child.stdin.end(input);
  }
  return { child, closed, stop, started: Promise.race([started, closed.then(() => '')]) };
}

function deny(host, out, reason) {
  assert.equal(out.error, undefined);
  assert.equal(out.status, 0, out.stderr);
  denyDecision(host, out.stdout, reason);
}

function denyDecision(host, stdout, reason) {
  // JSON.parse rejects extra decisions even if that second decision is on another line.
  const decision = JSON.parse(stdout);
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
  assert.equal(out.stdinError, undefined);
  assert.equal(out.status, 0, out.stderr);
  if (host === 'codex') assert.equal(out.stdout, '');
  else assert.deepEqual(JSON.parse(out.stdout), { decision: 'allow' });
}

function observe(pack, source = workerSource) {
  const preload = join(pack.out, 'observe-worker.mjs');
  const order = join(pack.out, 'worker-order');
  writeFileSync(preload, observer);
  writeFileSync(join(pack.dir, GUARD_WORKER), source);
  return { fixture: { ...pack, env: { ...pack.env, DOCTRINE_TEST_WORKER_ORDER: order } },
    preload: ['--import', pathToFileURL(preload).href], order };
}

function assertRetired(order) {
  assert.equal(readFileSync(order, 'utf8'), 'worker exited\nreply written\nwrapper exited 0\n');
}

for (const host of HOSTS) {
  test(host + ' generated wrapper defers benign input, bounds stdin, and diagnoses missing worker', async t => {
    const fixture = pack(t, host);
    allow(host, runSync(fixture, event(host)));
    const idle = await runLive(fixture, { holdOpen: true }).closed;
    allow(host, idle);
    const eof = await runLive(fixture, { input: event(host).slice(0, -1) }).closed;
    deny(host, eof, /guard-error/);
    const oversized = await runLive(fixture, { input: Buffer.alloc(8 * 1024 * 1024 + 1, 0x20), holdOpen: true }).closed;
    deny(host, oversized, /input exceeded the byte limit/);
    assert.ok(!oversized.stdinError || ['EPIPE', 'ECONNRESET'].includes(oversized.stdinError.code));

    rmSync(join(fixture.dir, GUARD_WORKER));
    for (const command of [GUARDED, 'git status', '']) {
      const missing = runSync(fixture, event(host, command));
      deny(host, missing, /guard-missing: .*Reinstall the Doctrine pack/);
      assert.equal(missing.stderr.trim(), 'DOCTRINE-HOOK:missing-worker: Packaged shell guard worker is missing.');
    }
    deny(host, runSync(fixture, '{}'), /guard-error/);

    // A directory in the worker's place is a file that exists and cannot be read, on every platform.
    mkdirSync(join(fixture.dir, GUARD_WORKER));
    deny(host, runSync(fixture, event(host, GUARDED)), /guard-error: .*reinstall the Doctrine pack/);
    rmSync(join(fixture.dir, GUARD_WORKER), { recursive: true });

    for (const source of [
      "import './absent-fixture-dependency.mjs';\n",
      'this is not JavaScript',
      "throw Error('fixture crash at start');",
      'process.exit(0);',
    ]) {
      writeFileSync(join(fixture.dir, GUARD_WORKER), source);
      const broken = runSync(fixture, event(host, GUARDED));
      deny(host, broken, /guard-error: .*reinstall the Doctrine pack/);
      assert.doesNotMatch(broken.stderr, /missing-worker/);
    }

    rmSync(join(fixture.dir, 'scripts/hooks/hosts', host + '.mjs'));
    deny(host, runSync(fixture, event(host)), /guard-error/);
    const unavailable = runSync(fixture, event(host), join(fixture.out, 'missing-node'));
    assert.equal(unavailable.error.code, 'ENOENT');
    assert.equal(unavailable.stdout ?? '', '');

    if (host === 'codex') {
      const io = join(fixture.dir, 'scripts/hooks/lib/hook-io.mjs');
      const original = readFileSync(io);
      rmSync(io);
      const dependencyMissing = runSync(fixture, event(host));
      deny(host, dependencyMissing, /guard-startup: .*Reinstall the Doctrine pack/);
      assert.equal(dependencyMissing.stderr, '');
      for (const command of ['g"i"t push --force', 'gi\\\nt push', 'gh pr merge 1', 'pwsh -enc AAAA', 'ls\ngit push', '']) {
        deny(host, runSync(fixture, event(host, command)), /guard-startup/);
      }
      deny(host, runSync(fixture, '{'), /guard-startup/);
      // Without the guard's modules only commands that may reach Git are refused.
      for (const command of ['ls -la | head', 'npm test -- --grep "highlight"']) allow(host, runSync(fixture, event(host, command)));
      writeFileSync(io, original);
    }

    rmSync(join(fixture.dir, 'scripts/hooks/git-guard.mjs'));
    const entryMissing = runSync(fixture, event(host));
    if (host === 'codex') {
      deny(host, entryMissing, /guard-startup: Packaged shell guard could not start/);
      assert.equal(entryMissing.stderr, '');
      assert.ok(!entryMissing.stdout.includes(fixture.dir));
    } else {
      assert.equal(entryMissing.error, undefined);
      assert.notEqual(entryMissing.status, 0);
      assert.equal(entryMissing.stdout, '');
      assert.match(entryMissing.stderr, /MODULE_NOT_FOUND/);
    }
  });

  test(host + ' generated wrapper times out a started worker and retires it within the host budget', async t => {
    const { fixture, preload, order } = observe(pack(t, host));
    const completed = await runLive(fixture, { preload, holdOpen: host === 'codex' }).closed;
    assert.match(completed.stderr, new RegExp(STARTED));
    assert.equal(completed.sentSignal, false);
    assert.equal(completed.stdinError, undefined);
    assert.ok(completed.elapsedMs < HARD_LIMIT_MS, completed.elapsedMs);
    deny(host, completed, /guard-timeout/);
    assertRetired(order);
  });

  test(host + ' denies when the worker thread cannot be created', async t => {
    const fixture = pack(t, host);
    const preload = join(fixture.out, 'no-threads.mjs');
    writeFileSync(preload, [
      "import { syncBuiltinESMExports } from 'node:module';",
      "import threads from 'node:worker_threads';",
      "threads.Worker = class { constructor() { throw Error('fixture: no thread'); } };",
      'syncBuiltinESMExports();',
    ].join('\n'));
    const preloads = ['--import', pathToFileURL(preload).href];
    deny(host, await runLive(fixture, { input: event(host, GUARDED), preload: preloads }).closed, /guard-error/);
  });

  test(host + ' stray worker output cannot corrupt the decision', async t => {
    const fixture = pack(t, host);
    const worker = join(fixture.dir, GUARD_WORKER);
    writeFileSync(worker, "console.log('stray output');\n" + readFileSync(worker, 'utf8'));
    deny(host, runSync(fixture, event(host, GUARDED)), /force-push/);
  });

  test(host + ' slow input and a stalled Git query share one deadline below the host limit', async t => {
    const fixture = pack(t, host);
    // A copy of Node named git, whose preload stalls it far past every limit under test.
    const bin = join(fixture.out, 'bin');
    mkdirSync(bin);
    copyFileSync(process.execPath, join(bin, process.platform === 'win32' ? 'git.exe' : 'git'));
    const stall = join(fixture.out, 'stall.cjs');
    // The guard records each query it starts, with the time it allows it. A marker written by the git copy would
    // depend on the machine starting that copy within what is left of the deadline.
    const queries = join(fixture.out, 'queries');
    writeFileSync(stall, [
      "if (/^git(\\.exe)?$/i.test(require('node:path').basename(process.execPath))) {",
      '  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);',
      '} else {',
      "  const childProcess = require('node:child_process');",
      '  const { spawnSync } = childProcess;',
      '  childProcess.spawnSync = (command, args, options) => {',
      "    if (command === 'git') require('node:fs').appendFileSync(" + JSON.stringify(queries) + ", options.timeout + '\\n');",
      '    return spawnSync(command, args, options);',
      '  };',
      "  require('node:module').syncBuiltinESMExports();",
      '}',
    ].join('\n'));
    const pathKey = Object.keys(fixture.env).find(name => name.toLowerCase() === 'path') ?? 'PATH';
    const env = { ...fixture.env, [pathKey]: bin + delimiter + fixture.env[pathKey],
      NODE_OPTIONS: '--require ' + JSON.stringify(stall) };
    const payload = event(host, 'git reset --hard origin/main');
    const live = runLive({ ...fixture, env }, { input: payload.slice(0, -1), holdOpen: true });
    await delay(9000);
    live.child.stdin.end(payload.slice(-1));
    const completed = await live.closed;
    assert.equal(existsSync(queries), true, 'the stalled query ran');
    // The late input leaves about 3 s of the shared deadline. An analysis deadline of its own would allow about 5 s.
    const allowed = Number(readFileSync(queries, 'utf8').split('\n')[0]);
    assert.ok(allowed > 0 && allowed < 4500, 'the query got only what the input left: ' + allowed);
    deny(host, completed, /guard-timeout: .*Retry/);
    assert.equal(completed.sentSignal, false);
    assert.ok(completed.elapsedMs < 15_000, completed.elapsedMs);
  });

  test(host + ' invalid worker response denies only after worker retirement', async t => {
    const source = "import { parentPort } from 'node:worker_threads'; parentPort.postMessage({ decision: 'unexpected' });";
    const { fixture, preload, order } = observe(pack(t, host), source);
    deny(host, await runLive(fixture, { preload }).closed, /guard-error/);
    assertRetired(order);
  });
}

test('portable and unrelated hook readers allow a split event completed after the portable idle interval', async t => {
  const fixture = pack(t, 'codex');
  const url = pathToFileURL(join(fixture.dir, 'scripts/hooks/lib/hook-io.mjs')).href;
  const code = 'import { runHook } from ' + JSON.stringify(url)
    + "; await runHook('inert-fixture', input => ({ input }));";
  const legacy = { ...fixture, args: ['--input-type=module', '-e', code] };
  const payload = event('codex');
  const readers = [fixture, legacy].map(spec => runLive(spec, { input: payload.slice(0, -1), holdOpen: true }));
  await delay(3500);
  for (const { child } of readers) child.stdin.end('}');
  const [portableResult, legacyResult] = await Promise.all(readers.map(reader => reader.closed));
  allow('codex', portableResult);
  assert.equal(legacyResult.stdinError, undefined);
  assert.equal(legacyResult.status, 0, legacyResult.stderr);
  assert.deepEqual(JSON.parse(legacyResult.stdout), { input: JSON.parse(payload) });
});

test('the required-input hook applies its missing-event outcome at the one-second deadline', async t => {
  const fixture = pack(t, 'codex');
  const url = pathToFileURL(join(fixture.dir, 'scripts/hooks/lib/hook-io.mjs')).href;
  const code = 'import { runHook } from ' + JSON.stringify(url) + '; const start = performance.now();'
    + " await runHook('inert-fixture', input => ({ input, elapsedMs: performance.now() - start }), process.env, 'claude', { requireInput: true });";
  const required = { ...fixture, args: ['--input-type=module', '-e', code] };
  const out = await runLive(required, { input: '{', holdOpen: true }).closed;
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.equal(result.input, null);
  assert.ok(result.elapsedMs >= 900 && result.elapsedMs < 2700, result.elapsedMs);
});

test('a forced exit after worker start ends the process that owns the worker', async t => {
  const { fixture, preload } = observe(pack(t, 'codex'));
  const { child, closed, started } = runLive(fixture, { preload });
  assert.match(await started, new RegExp(STARTED));
  assert.equal(child.kill('SIGKILL'), true);
  const complete = await closed;
  assert.equal(complete.signal, 'SIGKILL');
  assert.equal(complete.stdout, '');
});

async function withInvoker({ fixture, preload }, source, check) {
  // Both subprocesses are direct children of the test harness. Only the driver owns the request.
  const wrapper = runLive(fixture, { preload, input: null });
  let invoker;
  try {
    const driver = { ...fixture, args: ['-e', source], env: { ...fixture.env, DOCTRINE_TEST_EVENT: event('codex') } };
    invoker = runLive(driver, { input: '', holdOpen: true });
    invoker.child.stdout.pipe(wrapper.child.stdin, { end: false });
    await check(invoker, wrapper);
  } finally {
    invoker?.child.stdout.unpipe(wrapper.child.stdin);
    await Promise.all([invoker?.stop(), wrapper.stop()]);
  }
}

test('the synthetic invoker and generated wrapper are separately observed and reaped', async t => {
  const observed = observe(pack(t, 'codex'));
  await withInvoker(observed, invokerSource, async (invoker, wrapper) => {
    assert.match(await wrapper.started, new RegExp(STARTED));
    invoker.child.stdin.end('finish fixture invoker');
    assert.equal((await invoker.closed).status, 23);
    assert.equal(wrapper.child.exitCode, null);
    assert.equal(wrapper.child.signalCode, null);

    const result = await wrapper.closed;
    assert.equal(result.sentSignal, false);
    assert.ok(result.elapsedMs < HARD_LIMIT_MS, result.elapsedMs);
    deny('codex', result, /guard-timeout/);
    assertRetired(observed.order);
  });
});

test('the invoker fixture reaps its direct wrapper when the driver fails before sending input', async t => {
  const observed = observe(pack(t, 'codex'));
  let owned;
  const replay = withInvoker(observed, 'process.exit(24);', async (invoker, wrapper) => {
    owned = { invoker, wrapper };
    assert.equal((await invoker.closed).status, 24);
    assert.equal(wrapper.child.exitCode, null);
    assert.equal(wrapper.child.signalCode, null);
    throw Error('Expected fixture driver startup failure');
  });
  await assert.rejects(replay, /Expected fixture driver startup failure/);
  assert.equal((await owned.wrapper.closed).signal, 'SIGKILL');
  assert.equal(owned.wrapper.child.signalCode, 'SIGKILL');
  assert.equal((await owned.invoker.closed).status, 24);
  assert.equal(existsSync(observed.order), false);
});

test('a bounded synchronous query has its own observable exit before the wrapper reply', async t => {
  const query = [
    "const { appendFileSync } = require('node:fs');",
    'const order = process.env.DOCTRINE_TEST_WORKER_ORDER;',
    "appendFileSync(order, 'query started\\n');",
    "process.once('exit', () => appendFileSync(order, 'query exited\\n'));",
    'setTimeout(() => {}, 5400);',
  ].join('\n');
  const source = [
    "import { spawnSync } from 'node:child_process';",
    "import { parentPort } from 'node:worker_threads';",
    "spawnSync(process.execPath, ['-e', " + JSON.stringify(query) + "], { timeout: 7500, stdio: 'ignore' });",
    "parentPort.postMessage({ decision: 'allow' });",
  ].join('\n');
  const { fixture, preload, order } = observe(pack(t, 'codex'), source);
  const completed = await runLive(fixture, { preload }).closed;
  assert.ok(completed.elapsedMs < HARD_LIMIT_MS, completed.elapsedMs);
  deny('codex', completed, /guard-timeout/);
  assert.equal(readFileSync(order, 'utf8'), 'query started\nquery exited\nworker exited\nreply written\nwrapper exited 0\n');
});
