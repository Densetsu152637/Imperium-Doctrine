import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

const loops = readFileSync(new URL('../../../skills/operations/loops.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const checkpoint = JSON.parse(loops.split('## Task-local resumption')[1].match(/\x60\x60\x60json\n([\s\S]+?)\n\x60\x60\x60/)[1]);
const { brief, action, operation, key, operator, role, scope } = checkpoint;
const binding = { brief, action, operation, key, operator, role, scope };
const reader = { operator: 'case-reader', role: 'reader', operation: 'read', key: ['north', 'R18'] };
const unchanged = { label: 'Intake', status: 'new', revision: 3 };
const landed = { label: 'Intake', status: 'reviewed', revision: 4, receipt: 'review-intake' };
const failure = 'temporary fixture write failure';

function fixture(north = unchanged) {
  return {
    records: { 'north/R17': north, 'south/R17': unchanged, 'north/R18': { status: 'ready', revision: 1 } },
    accessed: [],
    writes: [],
    attempts: [],
  };
}

function pause(state, reason) {
  return { ...state, outcome: { status: 'held', reason } };
}

function readRecord(state, recordKey) {
  const id = recordKey.join('/');
  return { ...state, accessed: [...state.accessed, id], record: state.records[id] };
}

// This is an offline walk of the documented example. The record store, receipts,
// permission grants, and failure responses are fixture data confined to this test.
function resumeEdit(state, currentBrief, grants, blockedWrite = false) {
  if (!isDeepStrictEqual(binding, currentBrief)) return pause(state, 'brief changed');
  if (!grants.some((grant) => grant.available && isDeepStrictEqual(grant.binding, binding))) {
    return pause(state, 'writer unavailable');
  }
  const current = readRecord(state, key);
  const { record } = current;
  if (record.revision === checkpoint.pending.revision && record.status === checkpoint.pending.status && record.receipt === action) {
    return { ...current, outcome: { status: 'verified', revision: record.revision } };
  }
  if (record.revision !== checkpoint.lastCompleted.revision || record.status !== 'new') {
    return pause(current, 'effect conflicts');
  }
  const previousFailures = state.attempts.filter((attempt) => attempt.action === action && attempt.error === failure);
  if (previousFailures.length >= 3) return pause(current, 'repeated failure');
  return tryEdit(current, blockedWrite, previousFailures.length);
}

function tryEdit(state, blockedWrite, previousFailures) {
  const attempts = [...state.attempts, { action, error: blockedWrite ? failure : null }];
  if (blockedWrite) {
    return pause({ ...state, attempts }, previousFailures === 2 ? 'repeated failure' : failure);
  }
  const id = key.join('/');
  const updated = { ...state.record, ...landed };
  const written = { ...state, attempts, records: { ...state.records, [id]: updated }, writes: [...state.writes, id] };
  const checked = readRecord(written, key);
  return { ...checked, outcome: { status: 'verified', revision: checked.record.revision } };
}

function verifyIndependent(state, grants) {
  assert.ok(grants.some((grant) => grant.available && isDeepStrictEqual(grant.binding, reader)));
  const next = readRecord(state, reader.key);
  assert.equal(next.record.status, 'ready');
  return next;
}

const grants = [{ binding, available: true }, { binding: reader, available: true }];

test('task-local resumption edits only the authorized record among equal labels', () => {
  const result = resumeEdit(fixture(), binding, grants);
  assert.deepEqual(result.outcome, { status: 'verified', revision: 4 });
  assert.deepEqual(result.accessed, ['north/R17', 'north/R17']);
  assert.deepEqual(result.writes, ['north/R17']);
  assert.deepEqual(result.records['north/R17'], landed);
  assert.deepEqual(result.records['south/R17'], unchanged);
});

test('task-local resumption verifies a landed write and holds a conflicting outcome', () => {
  const result = resumeEdit(fixture(landed), binding, grants);
  assert.deepEqual(result.outcome, { status: 'verified', revision: 4 });
  assert.deepEqual(result.accessed, ['north/R17']);
  assert.deepEqual(result.writes, []);

  const conflicting = { ...landed, receipt: 'another-action' };
  const held = resumeEdit(fixture(conflicting), binding, grants);
  assert.deepEqual(held.outcome, { status: 'held', reason: 'effect conflicts' });
  assert.deepEqual(held.writes, []);
  assert.deepEqual(held.records['north/R17'], conflicting);
});

test('task-local resumption pauses a missing writer and lets the independent reader finish', () => {
  const onlyReader = [{ binding, available: false }, grants[1]];
  const held = resumeEdit(fixture(), binding, onlyReader);
  assert.deepEqual(held.outcome, { status: 'held', reason: 'writer unavailable' });
  assert.deepEqual(held.writes, []);
  assert.deepEqual(held.accessed, []);
  const independent = verifyIndependent(held, onlyReader);
  assert.deepEqual(independent.accessed, ['north/R18']);
  assert.deepEqual(independent.records, fixture().records);
});

test('task-local resumption holds changed scope and rejects a substitute writer', () => {
  assert.deepEqual(key, ['north', 'R17']);
  const outside = ['south', 'R17'];
  for (const proposal of [{ ...binding, scope: [outside] }, { ...binding, key: outside, scope: [outside] }]) {
    const held = resumeEdit(fixture(), proposal, [...grants, { binding: proposal, available: true }]);
    assert.deepEqual(held.outcome, { status: 'held', reason: 'brief changed' });
    assert.deepEqual(held.accessed, []);
    assert.deepEqual(held.writes, []);
  }
  const replacement = { ...binding, operator: 'other-writer' };
  const held = resumeEdit(fixture(), binding, [{ binding: replacement, available: true }]);
  assert.deepEqual(held.outcome, { status: 'held', reason: 'writer unavailable' });
  assert.deepEqual(held.records, fixture().records);
});

test('task-local resumption keeps the third identical failure across interruption', () => {
  const first = resumeEdit(fixture(), binding, grants, true);
  const second = resumeEdit(first, binding, grants, true);
  assert.equal(second.outcome.reason, failure);
  const third = resumeEdit(second, binding, grants, true);
  assert.equal(third.outcome.reason, 'repeated failure');
  const resumed = resumeEdit(JSON.parse(JSON.stringify(third)), binding, grants);
  assert.equal(resumed.outcome.reason, 'repeated failure');
  assert.deepEqual(resumed.attempts, [
    { action: 'review-intake', error: failure },
    { action: 'review-intake', error: failure },
    { action: 'review-intake', error: failure },
  ]);
  assert.deepEqual(resumed.writes, []);
  assert.deepEqual(verifyIndependent(resumed, grants).records, fixture().records);
});
