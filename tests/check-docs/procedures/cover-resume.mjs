import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

const loops = readFileSync(new URL('../../../skills/operations/loops.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const example = JSON.parse(loops.split('## Task-local resumption')[1].match(/\x60\x60\x60json\n([\s\S]+?)\n\x60\x60\x60/)[1]);

// The current brief, permissions and stored receipts are separate from the saved checkpoint.
const currentBrief = {
  brief: 'fixture-review@1',
  run: 'fixture-run-02',
  action: 'review-intake',
  operation: 'set-status',
  key: ['north', 'R17'],
  operator: 'case-writer',
  role: 'writer',
  scope: [['north', 'R17']],
  limits: { resumeBefore: '2030-01-15T10:15:00Z', identicalFailures: 3 },
};
const reader = { operator: 'case-reader', role: 'reader', operation: 'read', key: ['north', 'R18'] };
const grants = [{ binding: currentBrief, available: true }, { binding: reader, available: true }];
const unchanged = { label: 'Intake', status: 'new', revision: 3 };
const landed = {
  label: 'Intake', status: 'reviewed', revision: 4,
  receipt: { run: 'fixture-run-02', action: 'review-intake', write: 'status-01' },
};
const failure = 'temporary fixture write failure';

function fixture(north = unchanged) {
  return {
    records: { 'north/R17': north, 'south/R17': unchanged, 'north/R18': { status: 'ready', revision: 1 } },
    accessed: [],
    writes: [],
  };
}

function restore(checkpoint) {
  return JSON.parse(JSON.stringify(checkpoint));
}

function pause(state, reason) {
  return { ...state, outcome: { status: 'held', reason } };
}

function readRecord(state, recordKey) {
  const id = recordKey.join('/');
  return { ...state, accessed: [...state.accessed, id], record: state.records[id] };
}

function receiptFor({ run, action, pending }) {
  return { run, action, write: pending.write };
}

// This is an offline walk of the documented example. All records, limits, grants,
// receipts and failure responses come from synthetic data confined to this module.
function resumeEdit(state, checkpoint, offer = {}) {
  const { brief = currentBrief, operators = grants, now = '2030-01-15T10:00:00Z', blockedWrite = false } = offer;
  const { limits, lastCompleted, pending, ledger, ...binding } = checkpoint;
  const savedBrief = { ...binding, limits };
  if (!isDeepStrictEqual(savedBrief, brief)) return pause(state, 'brief changed');
  if (!operators.some((grant) => grant.available && isDeepStrictEqual(grant.binding, brief))) {
    return pause(state, 'writer unavailable');
  }
  if (Date.parse(now) >= Date.parse(limits.resumeBefore)) return pause(state, 'execution limit');

  const current = readRecord(state, binding.key);
  const { record } = current;
  if (record.revision === pending.revision && record.status === pending.status
      && isDeepStrictEqual(record.receipt, receiptFor(checkpoint))) {
    return { ...current, outcome: { status: 'verified', revision: record.revision } };
  }
  if (record.revision !== lastCompleted.revision || record.status !== 'new') {
    return pause(current, 'effect conflicts');
  }
  const failures = ledger.filter((attempt) => attempt.write === pending.write && attempt.signature === failure).length;
  if (failures >= limits.identicalFailures) return pause(current, 'repeated failure');
  return tryEdit(current, checkpoint, blockedWrite, failures);
}

function tryEdit(state, checkpoint, blockedWrite, failures) {
  const { key, operation, pending, ledger } = checkpoint;
  const attempt = {
    iteration: ledger.length + 1,
    operation,
    write: pending.write,
    outcome: blockedWrite ? 'failed' : 'verified',
    ...(blockedWrite ? { signature: failure } : {}),
  };
  const updated = { ...state, checkpoint: { ...checkpoint, ledger: [...ledger, attempt] } };
  if (blockedWrite) {
    return pause(updated, failures + 1 === checkpoint.limits.identicalFailures ? 'repeated failure' : failure);
  }

  const id = key.join('/');
  const record = { ...state.record, status: pending.status, revision: pending.revision, receipt: receiptFor(checkpoint) };
  const written = { ...updated, records: { ...state.records, [id]: record }, writes: [...state.writes, id] };
  const checked = readRecord(written, key);
  return { ...checked, outcome: { status: 'verified', revision: checked.record.revision } };
}

function verifyIndependent(state, operators) {
  assert.ok(operators.some((grant) => grant.available && isDeepStrictEqual(grant.binding, reader)));
  const next = readRecord(state, reader.key);
  assert.equal(next.record.status, 'ready');
  return next;
}

test('task-local resumption edits only the authorized record among equal labels', () => {
  const result = resumeEdit(fixture(), restore(example));
  assert.deepEqual(result.outcome, { status: 'verified', revision: 4 });
  assert.deepEqual(result.accessed, ['north/R17', 'north/R17']);
  assert.deepEqual(result.writes, ['north/R17']);
  assert.deepEqual(result.records['north/R17'], landed);
  assert.deepEqual(result.records['south/R17'], unchanged);
});

test('task-local resumption verifies only the saved run and pending write receipt', () => {
  const result = resumeEdit(fixture(landed), restore(example));
  assert.deepEqual(result.outcome, { status: 'verified', revision: 4 });
  assert.deepEqual(result.accessed, ['north/R17']);
  assert.deepEqual(result.writes, []);

  for (const mismatch of [{ run: 'fixture-run-01' }, { write: 'status-00' }]) {
    const conflicting = { ...landed, receipt: { ...landed.receipt, ...mismatch } };
    const held = resumeEdit(fixture(conflicting), restore(example));
    assert.deepEqual(held.outcome, { status: 'held', reason: 'effect conflicts' });
    assert.deepEqual(held.writes, []);
    assert.deepEqual(held.records['north/R17'], conflicting);
  }
});

test('task-local resumption pauses a missing writer and lets the independent reader finish', () => {
  const onlyReader = [{ binding: currentBrief, available: false }, grants[1]];
  const held = resumeEdit(fixture(), restore(example), { operators: onlyReader });
  assert.deepEqual(held.outcome, { status: 'held', reason: 'writer unavailable' });
  assert.deepEqual(held.writes, []);
  assert.deepEqual(held.accessed, []);
  const independent = verifyIndependent(held, onlyReader);
  assert.deepEqual(independent.accessed, ['north/R18']);
  assert.deepEqual(independent.records, fixture().records);
});

test('task-local resumption compares restored scope and limits against the current brief', () => {
  const checkpoint = restore(example);
  assert.deepEqual(checkpoint.scope, [['north', 'R17']]);
  assert.deepEqual(checkpoint.limits, { resumeBefore: '2030-01-15T10:15:00Z', identicalFailures: 3 });
  const outside = ['south', 'R17'];
  const changes = [
    { scope: [outside] },
    { key: outside, scope: [outside] },
    { limits: { ...currentBrief.limits, resumeBefore: '2030-01-15T10:16:00Z' } },
  ];
  for (const change of changes) {
    const brief = { ...currentBrief, ...change };
    const held = resumeEdit(fixture(), checkpoint, { brief, operators: [{ binding: brief, available: true }] });
    assert.deepEqual(held.outcome, { status: 'held', reason: 'brief changed' });
    assert.deepEqual(held.accessed, []);
    assert.deepEqual(held.writes, []);
  }
  const replacement = { ...currentBrief, operator: 'other-writer' };
  const held = resumeEdit(fixture(), checkpoint, { operators: [{ binding: replacement, available: true }] });
  assert.deepEqual(held.outcome, { status: 'held', reason: 'writer unavailable' });
  assert.deepEqual(held.records, fixture().records);
});

function afterTwoFailures() {
  const first = resumeEdit(fixture(), restore(example), { blockedWrite: true });
  const second = resumeEdit(fixture(), first.checkpoint, { blockedWrite: true });
  assert.equal(second.outcome.reason, failure);
  return restore(second.checkpoint);
}

test('task-local resumption restores two failures and pauses on the third', () => {
  const checkpoint = afterTwoFailures();
  assert.deepEqual(checkpoint.ledger, [
    { iteration: 1, operation: 'set-status', write: 'status-01', outcome: 'unknown' },
    { iteration: 2, operation: 'set-status', write: 'status-01', outcome: 'failed', signature: failure },
    { iteration: 3, operation: 'set-status', write: 'status-01', outcome: 'failed', signature: failure },
  ]);
  const third = resumeEdit(fixture(), checkpoint, { blockedWrite: true });
  assert.equal(third.outcome.reason, 'repeated failure');
  assert.deepEqual(third.checkpoint.ledger.at(-1), {
    iteration: 4, operation: 'set-status', write: 'status-01', outcome: 'failed', signature: failure,
  });
  const resumed = resumeEdit(fixture(), restore(third.checkpoint));
  assert.equal(resumed.outcome.reason, 'repeated failure');
  assert.deepEqual(resumed.writes, []);
  assert.deepEqual(verifyIndependent(resumed, grants).records, fixture().records);
});

test('task-local resumption stops at an earlier execution limit before reading or writing', () => {
  const checkpoint = afterTwoFailures();
  const result = resumeEdit(fixture(), checkpoint, { now: '2030-01-15T10:15:00Z' });
  assert.equal(result.outcome.reason, 'execution limit');
  assert.deepEqual(result.accessed, []);
  assert.deepEqual(result.writes, []);
  assert.deepEqual(verifyIndependent(result, grants).accessed, ['north/R18']);
});
