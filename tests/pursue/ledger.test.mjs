// P2 replays: a queued question is surfaced once, again only on a blocked event naming it, and the owner's answer is
// appended to the ledger verbatim with its date.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli, makeTmp, replay, rmTmp } from './helpers.mjs';

const QUESTION = 'PQ-1: deny new Claude implementers when usage is unknown?';
const NONE = 'no questions to surface';

function withData(fn) {
  const dir = makeTmp();
  try {
    return fn(dir);
  } finally {
    rmTmp(dir);
  }
}

/** Queue Q at "turn 1" and run `n` check-ins; returns the output of each. */
function checkIns(dir, n, blockedAt = {}) {
  return Array.from({ length: n }, (_, i) => cli(['question', 'checkin', ...(blockedAt[i + 1] ? ['--blocked', blockedAt[i + 1]] : [])], dir));
}

const queue = (dir) => assert.equal(cli(['question', 'add', '--id', 'PQ-1', '--text', QUESTION, '--blocks', 'DCT-P7'], dir).code, 0);

export const CASES = [
  replay('question-once', () => withData((dir) => {
    queue(dir);
    const runs = checkIns(dir, 10);
    assert.equal(runs.filter((r) => r.out.startsWith('question PQ-1')).length, 1);
    assert.match(runs[0].out, /^question PQ-1 \[surfaced, surfaced 1x\] PQ-1: deny/);
    assert.ok(runs.slice(1).every((r) => r.code === 0 && r.out === NONE));
  })),

  replay('question-blocked', () => withData((dir) => {
    queue(dir);
    const runs = checkIns(dir, 10, { 4: 'PQ-1' });
    const shownAt = runs.flatMap((r, i) => (r.out.startsWith('question PQ-1') ? [i + 1] : []));
    assert.deepEqual(shownAt, [1, 4]);
    assert.match(runs[3].out, /\[blocking, surfaced 2x\]/);
    // A repeated blocked event does not raise it a third time.
    assert.equal(cli(['question', 'checkin', '--blocked', 'PQ-1'], dir).out, NONE);
    // A blocked event naming no known question is an error, not a silent no-op.
    assert.equal(cli(['question', 'checkin', '--blocked', 'PQ-9'], dir).code, 2);
  })),

  replay('answer-verbatim', () => withData((dir) => {
    queue(dir);
    checkIns(dir, 2);
    const verbatim = '  Deny -- "fail closed"; $HOME  and\ttabs stay.  ';
    const r = cli(['answer', 'PQ-1', '--text', verbatim], dir);
    assert.equal(r.code, 0, r.out);
    const lines = fs.readFileSync(path.join(dir, 'pursue', 'ledger.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    const entry = JSON.parse(lines[0]);
    assert.equal(entry.quote, verbatim);
    assert.equal(entry.quoteVerbatim, true);
    assert.equal(entry.kind, 'owner');
    assert.equal(entry.date, new Date().toISOString().slice(0, 10));
    assert.match(cli(['question', 'list'], dir).out, /PQ-1 \[answered/);
    assert.equal(cli(['question', 'checkin', '--blocked', 'PQ-1'], dir).out, NONE);
    assert.equal(cli(['answer', 'PQ-1', '--text', 'again'], dir).code, 2);
    assert.equal(JSON.parse(cli(['ledger', 'list', '--brief', 'PQ-1'], dir).out).quote, verbatim);
    assert.equal(cli(['ledger', 'list', '--brief', 'other'], dir).out, 'no ledger entries');
  })),

  replay('question-invalid', () => withData((dir) => {
    queue(dir);
    assert.equal(cli(['question', 'add', '--id', 'PQ-1', '--text', 'dup'], dir).code, 2);
    assert.equal(cli(['answer', 'NOPE', '--text', 'x'], dir).code, 2);
    fs.writeFileSync(path.join(dir, 'pursue', 'questions.json'), '{not json');
    assert.equal(cli(['question', 'checkin'], dir).code, 2);
  })),
];
