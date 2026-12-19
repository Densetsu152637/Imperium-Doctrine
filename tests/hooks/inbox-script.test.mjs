// scripts/inbox.mjs: the root-side rollup of the report inbox.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, SCHEMA_FIXTURE, makeTmp, reportWith, rmTmp, validResult } from './helpers.mjs';
import { parseArgs, rollup } from '../../scripts/inbox.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'inbox.mjs');

describe('inbox rollup script', () => {
  let tmp;
  let env;
  let dir;
  beforeEach(() => {
    tmp = makeTmp('doctrine-rollup-');
    env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE };
    dir = path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', 'sess-1');
    fs.mkdirSync(dir, { recursive: true });
  });
  afterEach(() => rmTmp(tmp));

  const put = (name, result, mtimeSec) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof result === 'string' ? result : reportWith(result));
    if (mtimeSec) fs.utimesSync(file, mtimeSec, mtimeSec);
  };
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

  test('one line per task (latest round), with open items and counts', () => {
    put('A_1.r1.md', validResult({ task_id: 'A/1', verdicts: [{ goal: 'old', pass: false, evidence: 'e' }] }));
    put('A_1.r2.md', validResult({ task_id: 'A/1' }));
    put('B.r1.md', validResult({
      task_id: 'B',
      verdicts: [{ goal: 'tests', pass: true, evidence: 'e' }, { goal: 'links resolve', pass: null, evidence: 'not run' }, { goal: 'lint', pass: false, evidence: 'x' }],
    }));
    put('C.r1.md', validResult({ task_id: 'C', status: 'blocked', next_action: { action: 'needs the API key decision', owner: 'user' } }));
    const r = run('--session', 'sess-1');
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout;
    assert.match(out, /3 task\(s\), 3 changed since last look \(\*\), 2 with open items/);
    assert.match(out, /\* A\/1 r2 \| ready for review \| 1\/1 pass \| next: root: review \|/);
    assert.doesNotMatch(out, /A\/1 r1/);
    assert.match(out, /B r1 \| ready for review \| 1\/3 pass, 1 false, 1 null/);
    assert.match(out, /open: links resolve \(null\)/);
    assert.match(out, /open: lint \(false\)/);
    assert.match(out, /open: blocked: needs the API key decision/);
  });

  test('--open lists only tasks with open items', () => {
    put('A.r1.md', validResult({ task_id: 'A' }));
    put('B.r1.md', validResult({ task_id: 'B', verdicts: [{ goal: 'g', pass: null, evidence: '' }] }));
    const out = run('--session', 'sess-1', '--open').stdout;
    assert.doesNotMatch(out, /\bA r1/);
    assert.match(out, /\bB r1/);
  });

  test('--since shows only changes after the last look, and --peek keeps the mark', () => {
    const t0 = Math.floor(Date.now() / 1000) - 100;
    put('A.r1.md', validResult({ task_id: 'A' }), t0);
    const opts = parseArgs(['--session', 'sess-1', '--since'], env);
    assert.ok(opts.ok);
    assert.equal(rollup(opts.value, env, (t0 + 10) * 1000).tasks.length, 1);
    assert.equal(rollup(opts.value, env, (t0 + 20) * 1000).tasks.length, 0);
    put('B.r1.md', validResult({ task_id: 'B' }), t0 + 30);
    const peek = { ...opts.value, peek: true };
    assert.deepEqual(rollup(peek, env, (t0 + 40) * 1000).tasks.map((t) => t.task), ['B']);
    assert.deepEqual(rollup(peek, env, (t0 + 40) * 1000).tasks.map((t) => t.task), ['B']);
  });

  test('an invalid file is reported as an open item, not skipped', () => {
    put('X.r1.md', 'no block here\n');
    const out = run('--session', 'sess-1', '--json').stdout;
    const j = JSON.parse(out);
    assert.equal(j.tasks.length, 1);
    assert.match(j.tasks[0].invalid, /no fenced json block/);
    assert.equal(j.openCount, 1);
  });

  test('a missing inbox is empty, and a usage error exits 2', () => {
    assert.match(run('--session', 'never').stdout, /0 task\(s\)/);
    const bad = run();
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /give --session <id> or --dir <path>/);
  });
});
