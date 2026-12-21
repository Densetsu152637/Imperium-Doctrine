import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../../scripts/pursue.mjs';
import { activePoolLedger, poolPolicy } from '../../scripts/pursue/check-in/pool-policy.mjs';
import { makeTmp, replay, rmTmp } from './helpers.mjs';

const OVERRIDE = { 2: 'implementers_per_repo', 13: 'builds_use_hardware_lock', 14: 'root_edits_code' };
const POLICY = {
  1: { 'merge.gate': 'fixture-gate' },
  3: { 'pool.keepAtCap': true, 'pool.ciWaitHoldsSlot': true },
  4: { 'usage.claudeImplementerMaxPct': 17 },
  5: { 'local.requireLocks': ['fixture-lock'], 'local.environment': 'fixture-environment' },
  6: { 'ci.securityOs': ['fixture-security'] },
  7: { 'ci.experimentalOs': 9, 'ci.macosOnlyOnPromotion': false },
  8: { 'release.allow': 'fixture-release' },
  10: { 'pool.prsBeforeFeatures': false },
  12: { 'guards.failClosed': false },
  15: { 'pool.featuresAfter': 'FIXTURE-GATE' },
};
const PRIVATE = 'SYNTHETIC-FIXTURE-NOT-FOR-DIAGNOSTICS';

function fixtureBatch() {
  const entries = Array.from({ length: 16 }, (_, i) => {
    const n = i + 1;
    return {
      id: 'D-OWN-' + String(n).padStart(3, '0'),
      date: '2001-02-03', kind: 'owner', topic: 'fixture-topic', rule: 'Synthetic rule ' + n,
      quote: '  ' + PRIVATE + '\t\n', quoteVerbatim: n % 2 === 0, source: 'synthetic fixture',
      supersedes: null, active: false,
      ...(OVERRIDE[n] ? { override: OVERRIDE[n] } : {}),
      ...(POLICY[n] ? { policy: POLICY[n] } : {}),
      ...(n === 6 ? { scope: 'security-boundary', overrides: 'D-OWN-007' } : {}),
    };
  });
  return { schema: 'doctrine-ledger-seed/1', mode: 'historical', entries };
}

function setup(t) {
  const dir = makeTmp();
  t.after(() => rmTmp(dir));
  const state = path.join(dir, 'pursue');
  const input = path.join(dir, PRIVATE + '.json');
  const env = { DOCTRINE_DATA_DIR: dir };
  const run = (...args) => main(args, env);
  const seedArgs = ['ledger', 'seed', '--file', input];
  const ledger = path.join(state, 'ledger.jsonl');
  fs.mkdirSync(state);
  return {
    env, state, input, ledger, run, seedArgs,
    seed: () => run(...seedArgs),
    write: (batch) => fs.writeFileSync(input, JSON.stringify(batch)),
    read: () => fs.readFileSync(ledger, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line)),
  };
}

function syntheticActive(id, extra = {}) {
  return { id, kind: 'owner', topic: 'fixture-topic', ...extra };
}

async function queue(fixture, id) {
  assert.equal((await fixture.run('question', 'add', '--id', id, '--text', 'Synthetic question ' + id)).code, 0);
}

const WRITER = `
  import fs from 'node:fs';
  import path from 'node:path';
  const [module, ...args] = process.argv.slice(1);
  const { main } = await import(module);
  const mkdir = fs.mkdirSync;
  let signaled = false;
  fs.mkdirSync = (file, ...opts) => {
    if (!signaled && path.basename(file) === '.ledger.lock') {
      signaled = true;
      process.send('at lock');
    }
    return mkdir(file, ...opts);
  };
  process.send(await main(args));
`;

function startWriter(env, args) {
  const module = new URL('../../scripts/pursue.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', WRITER, '--', module, ...args], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    signal: AbortSignal.timeout(15000),
  });
  let result;
  const atLock = new Promise((resolve) => child.on('message', (message) => {
    if (message === 'at lock') resolve(true);
    else result = message;
  }));
  const done = new Promise((resolve) => {
    child.on('error', (error) => { result = { error: error.code }; });
    child.on('close', (code) => resolve({ code, result }));
  });
  return { ready: Promise.race([atLock, done.then(() => false)]), done };
}

export const CASES = [
  replay('seed', async (t) => {
    const f = setup(t);
    const batch = fixtureBatch();
    batch.entries.reverse();
    f.write(batch);
    const active = syntheticActive('FIXTURE-ACTIVE');
    const prefix = '\uFEFF\r\n' + JSON.stringify(active);
    fs.writeFileSync(f.ledger, prefix);
    assert.deepEqual(await f.seed(), { code: 0, out: 'historical entries added: 16' });
    const bytes = fs.readFileSync(f.ledger);
    assert.ok(bytes.subarray(0, Buffer.byteLength(prefix)).equals(Buffer.from(prefix)));
    assert.deepEqual(f.read(), [active, ...batch.entries]);
    fs.utimesSync(f.ledger, 100, 100);
    const oldMtime = fs.statSync(f.ledger).mtimeMs;
    f.write({ ...batch, entries: batch.entries.map(({ id, ...rest }) => ({ ...rest, id })).reverse() });
    assert.deepEqual(await f.seed(), { code: 0, out: 'historical entries added: 0' });
    assert.equal(fs.statSync(f.ledger).mtimeMs, oldMtime);
    assert.ok(fs.readFileSync(f.ledger).equals(bytes));
    assert.deepEqual((await f.run('ledger', 'list', '--brief', 'fixture-topic')).out, JSON.stringify(active));
  }),

  replay('seed-overrides', async (t) => {
    const f = setup(t);
    const batch = fixtureBatch();
    const workflow = path.join(f.env.DOCTRINE_DATA_DIR, 'fixture-workflow');
    const overridesFile = path.join(workflow, 'local-paths', 'overrides.md');
    const localOverrides = 'implementers_per_repo: 4\nroot_edits_code: true\n';
    f.env.CLAUDE_PLUGIN_OPTION_WORKFLOWDIR = workflow;
    fs.mkdirSync(path.dirname(overridesFile), { recursive: true });
    fs.writeFileSync(overridesFile, localOverrides);
    const before = [
      syntheticActive('FIXTURE-BASE', { policy: { 'pool.ciWaitHoldsSlot': true } }),
      syntheticActive('FIXTURE-GENERAL', { supersedes: 'FIXTURE-BASE', policy: { 'pool.ciWaitHoldsSlot': false } }),
      syntheticActive('FIXTURE-SECURITY', {
        scope: 'security-boundary', overrides: ['FIXTURE-GENERAL'], policy: { 'pool.ciWaitHoldsSlot': true },
      }),
    ];
    // The active entry limit stays independent of historical rows.
    before.push(...Array.from({ length: 509 }, (_, i) => syntheticActive('FIXTURE-' + i)));
    fs.writeFileSync(f.ledger, before.map((row) => JSON.stringify(row)).join('\n') + '\n');
    f.write(batch);
    assert.equal((await f.seed()).code, 0);
    const rows = f.read();
    assert.deepEqual(rows.filter((row) => row.override), [batch.entries[1], batch.entries[12], batch.entries[13]]);
    for (const row of rows.filter((entry) => entry.override)) assert.equal(Object.hasOwn(row, 'policy'), false);
    assert.equal(fs.readFileSync(overridesFile, 'utf8'), localOverrides);
    const actions = activePoolLedger(rows);
    assert.ok(actions.ok, actions.error);
    assert.deepEqual(actions.value, before.slice(1));
    assert.deepEqual(poolPolicy(actions.value).value, new Map([['pool.ciWaitHoldsSlot', false]]));
    assert.deepEqual(poolPolicy(actions.value, { security: true }).value, new Map([['pool.ciWaitHoldsSlot', true]]));
    assert.doesNotMatch((await f.run('ledger', 'list', '--brief', 'fixture-topic')).out, /D-OWN-|FIXTURE-BASE/);
  }),

  replay('seed-rejects-invalid', async (t) => {
    const f = setup(t);
    const cases = [
      (b) => { b.entries.pop(); },
      (b) => { b.entries[15] = b.entries[0]; },
      (b) => { b.entries[0].active = true; },
      (b) => { b.entries[0].date = '2001-02-29'; },
      (b) => { b.entries[1].override = 'root_edits_code'; },
      (b) => { b.entries[12].policy = { 'pool.keepAtCap': true }; },
      (b) => { b.entries[5].supersedes = 'D-OWN-007'; },
      (b) => { b.entries[8].policy = {}; },
      (b) => { b.entries[0].source = PRIVATE.repeat(6000); },
    ];
    for (const change of cases) {
      const batch = fixtureBatch();
      change(batch);
      f.write(batch);
      const result = await f.seed();
      assert.equal(result.code, 2);
      assert.doesNotMatch(result.out, new RegExp(PRIVATE));
      assert.ok(result.out.length < 100);
    }
    fs.writeFileSync(f.input, '{' + PRIVATE);
    assert.equal((await f.seed()).out, 'error: invalid historical seed JSON');
    fs.writeFileSync(f.input, Buffer.from([0xff]));
    assert.equal((await f.seed()).out, 'error: cannot read historical seed as bounded UTF-8');
    assert.equal((await f.run('ledger', 'seed', '--file', PRIVATE)).code, 2);
    assert.doesNotMatch((await f.run('ledger', 'seed', '--' + PRIVATE)).out, new RegExp(PRIVATE));
    assert.equal(fs.existsSync(f.ledger), false);
    assert.deepEqual(fs.readdirSync(f.state), []);
  }),

  replay('seed-atomic-collision', async (t) => {
    const f = setup(t);
    const batch = fixtureBatch();
    f.write(batch);
    const collision = JSON.stringify({ ...batch.entries[15], rule: 'Different fixture rule' });
    fs.writeFileSync(f.ledger, collision);
    assert.deepEqual(await f.seed(), { code: 2, out: 'error: historical seed conflicts with ledger ID D-OWN-016' });
    assert.equal(fs.readFileSync(f.ledger, 'utf8'), collision);
    const partial = JSON.stringify(batch.entries[15]);
    fs.writeFileSync(f.ledger, partial);
    assert.deepEqual(await f.seed(), { code: 0, out: 'historical entries added: 15' });
    assert.deepEqual(f.read(), [batch.entries[15], ...batch.entries.slice(0, -1)]);
    fs.writeFileSync(f.ledger, partial + '\n' + partial);
    assert.match((await f.seed()).out, /^error: ledger line 2: duplicate entry ID$/);
    assert.equal(fs.readFileSync(f.ledger, 'utf8'), partial + '\n' + partial);
  }),

  replay('answer-recover-queue', async (t) => {
    const f = setup(t);
    await queue(f, 'FIXTURE-Q');
    const queueFile = path.join(f.state, 'questions.json');
    const rename = fs.renameSync;
    let first;
    fs.renameSync = (from, to) => {
      if (to === queueFile) throw new Error('Synthetic queue replacement failure');
      return rename(from, to);
    };
    try {
      first = await f.run('answer', 'FIXTURE-Q', '--text', '  Synthetic answer  ');
    } finally {
      fs.renameSync = rename;
    }
    assert.equal(first.code, 2);
    const pending = fs.readFileSync(f.ledger);
    assert.equal(f.read()[0].quote, '  Synthetic answer  ');
    assert.match((await f.run('question', 'list')).out, /\[queued,/);
    assert.equal((await f.run('answer', 'FIXTURE-Q', 'different')).code, 2);
    assert.equal((await f.run('answer', 'FIXTURE-Q', '  Synthetic answer  ')).code, 0);
    assert.ok(fs.readFileSync(f.ledger).equals(pending));
    assert.match((await f.run('question', 'list')).out, /\[answered,/);
    assert.deepEqual(fs.readdirSync(f.state).sort(), ['ledger.jsonl', 'questions.json']);
  }),

  replay('answer-validates-state', async (t) => {
    const f = setup(t);
    await queue(f, 'FIXTURE-Q');
    const queueFile = path.join(f.state, 'questions.json');
    const queueText = fs.readFileSync(queueFile, 'utf8');
    fs.writeFileSync(queueFile, queueText.replace('doctrine-ledger/1', 'invalid'));
    assert.equal((await f.run('answer', 'FIXTURE-Q', 'Synthetic answer')).code, 2);
    assert.equal(fs.existsSync(f.ledger), false);
    fs.writeFileSync(queueFile, queueText);
    fs.writeFileSync(f.ledger, PRIVATE);
    const result = await f.run('answer', 'FIXTURE-Q', 'Synthetic answer');
    assert.equal(result.code, 2);
    assert.doesNotMatch(result.out, new RegExp(PRIVATE));
    assert.equal(fs.readFileSync(queueFile, 'utf8'), queueText);
    assert.equal(fs.readFileSync(f.ledger, 'utf8'), PRIVATE);
  }),

  replay('ledger-concurrent-writers', async (t) => {
    const f = setup(t);
    await queue(f, 'FIXTURE-A');
    await queue(f, 'FIXTURE-B');
    f.write(fixtureBatch());
    const lock = path.join(f.state, '.ledger.lock');
    fs.mkdirSync(lock);
    const writers = [
      startWriter(f.env, f.seedArgs),
      startWriter(f.env, ['answer', 'FIXTURE-A', 'Synthetic A']),
      startWriter(f.env, ['answer', 'FIXTURE-B', 'Synthetic B']),
      startWriter(f.env, ['answer', 'FIXTURE-A', 'Synthetic A']),
    ];
    const atLock = await Promise.all(writers.map((writer) => writer.ready));
    const ledgerWasUntouched = !fs.existsSync(f.ledger);
    fs.rmdirSync(lock);
    const outcomes = await Promise.all(writers.map((writer) => writer.done));
    assert.deepEqual(atLock, [true, true, true, true]);
    assert.equal(ledgerWasUntouched, true);
    assert.ok(outcomes.every(({ code }) => code === 0), JSON.stringify(outcomes));
    assert.deepEqual(outcomes[0].result, { code: 0, out: 'historical entries added: 16' });
    assert.equal(outcomes[2].result?.code, 0);
    assert.deepEqual([outcomes[1].result.code, outcomes[3].result.code].sort(), [0, 2]);
    const rows = f.read();
    assert.equal(rows.length, 18);
    assert.equal(new Set(rows.map((row) => row.id)).size, 18);
    assert.deepEqual(rows.filter((row) => row.id.startsWith('A-')).map((row) => row.quote).sort(), ['Synthetic A', 'Synthetic B']);
    assert.equal((await f.run('question', 'list')).out.match(/\[answered,/g)?.length, 2);
  }),
];
