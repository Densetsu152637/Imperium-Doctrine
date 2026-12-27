// P1 replays: a goal file reports done only when every check passes, otherwise "not done" naming the failing checks.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NODE, cli, fixture, makeTmp, replay, rmTmp } from './helpers.mjs';

const FIX = fixture('goal.json');

/** The fixture goal with per-check overrides applied and {node} filled in. */
function goalWith(overrides = {}) {
  const checks = FIX.goal.checks.map((c) => {
    const merged = { ...c, ...(overrides[c.id] ?? {}) };
    return { ...merged, cmd: merged.cmd.replaceAll('{node}', NODE) };
  });
  return { ...FIX.goal, checks };
}

function writeGoal(dir, goal) {
  const file = path.join(dir, 'goal.md');
  fs.writeFileSync(file, `# Goal\n\n${goal.text}\n\n\`\`\`json\n${JSON.stringify(goal, null, 2)}\n\`\`\`\n`);
  return file;
}

function withGoal(overrides, fn) {
  const dir = makeTmp();
  try {
    return fn(dir, writeGoal(dir, goalWith(overrides)));
  } finally {
    rmTmp(dir);
  }
}

const lastLine = (out) => out.split('\n').at(-1);

export const CASES = [
  replay('goal-partial', () => withGoal(FIX.partial, (dir, file) => {
    const r = cli(['goal', 'check', '--file', file], dir);
    assert.equal(r.code, 1, r.out);
    assert.equal(lastLine(r.out), 'not done: c3-regex');
    assert.match(r.out, /^true  c1-exit/m);
    assert.match(r.out, /^false c3-regex: exit 1 \(expected 0\)/m);
    const close = cli(['goal', 'close', '--file', file], dir);
    assert.equal(close.code, 1);
    assert.match(close.out, /^refused: last check run said "not done: c3-regex"/);
  })),

  replay('goal-done', () => withGoal({}, (dir, file) => {
    const r = cli(['goal', 'check', '--file', file], dir);
    assert.equal(r.code, 0, r.out);
    assert.equal(lastLine(r.out), 'done');
    assert.equal(cli(['goal', 'status', '--file', file], dir).code, 0);
    fs.appendFileSync(file, '\nedited after the check run\n');
    const stale = cli(['goal', 'close', '--file', file], dir);
    assert.equal(stale.code, 1);
    assert.match(stale.out, /goal file changed since the last check run/);
    assert.equal(cli(['goal', 'check', '--file', file], dir).code, 0);
    const close = cli(['goal', 'close', '--file', file], dir);
    assert.equal(close.code, 0, close.out);
    assert.equal(close.out, 'closed replay-goal');
  })),

  replay('goal-timeout', () => withGoal(FIX.timeout, (dir, file) => {
    const start = Date.now();
    const r = cli(['goal', 'check', '--file', file], dir);
    assert.ok(Date.now() - start < 20000, 'the timed-out check was not killed');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /^false c2-stdout: timeout/m);
    assert.equal(lastLine(r.out), 'not done: c2-stdout');
  })),

  replay('goal-invalid', () => {
    const dir = makeTmp();
    try {
      const file = path.join(dir, 'goal.md');
      fs.writeFileSync(file, '# Goal\n\nno json block here\n');
      const r = cli(['goal', 'check', '--file', file], dir);
      assert.equal(r.code, 2);
      assert.match(r.out, /^error: .*exactly one fenced json block/);
      const init = cli(['goal', 'init', '--id', 'g1', '--text', 'Something true'], dir);
      assert.equal(init.code, 0, init.out);
      const empty = cli(['goal', 'check', 'g1'], dir);
      assert.equal(empty.code, 1);
      assert.equal(lastLine(empty.out), 'not done: the goal has no checks');
    } finally {
      rmTmp(dir);
    }
  }),
];
