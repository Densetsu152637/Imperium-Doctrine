import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';
import { LINK_RE, section } from '../../../scripts/check-docs/markdown.mjs';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const sectionText = (text, heading) => section(text, heading)?.lines.join('\n') ?? '';
const guidePath = 'skills/operations/migrations.md';
const leafPath = 'workflows/AGENTS.leaf.md';
const guide = read(guidePath);

function linkTarget(file, text, label) {
  const match = [...text.matchAll(LINK_RE)].find(([markup]) => markup.startsWith('[' + label + ']('));
  if (!match) return {};
  const [relative, fragment] = match[1].split('#');
  return { path: posix.join(posix.dirname(file), relative), fragment };
}

function sharedIndex(entrance) {
  if (entrance === 'leaf') return sectionText(read(leafPath), 'Leaf index');
  const rootPath = 'workflows/AGENTS.root.md';
  const sharedOwners = read(rootPath).split('\n').find((line) => line.startsWith('Shared owners:')) ?? '';
  const target = linkTarget(rootPath, sharedOwners, 'leaf index');
  assert.deepEqual(target, { path: leafPath, fragment: 'leaf-index' });
  return sectionText(read(target.path), 'Leaf index');
}

for (const entrance of ['root', 'leaf']) {
  test(entrance + ' traces a staged rename of a large orders table through the Architecture execution boundary', () => {
    // Several app releases share the table during schema expansion, backfill and cutover.
    const row = sharedIndex(entrance).split('\n').find((line) => line.includes('interface migrations')) ?? '';
    const skill = row.match(/doctrine:(architecture)\b/)?.[1];
    assert.equal(skill, 'architecture');
    const architecture = 'skills/' + skill + '/SKILL.md';
    const contract = sectionText(read(architecture), 'Contracts and persistence');
    const handoff = contract.split('\n').find((line) => line.includes('executing a large migration')) ?? '';
    assert.match(handoff, /Change persisted data with expand, migrate, contract/);
    const target = linkTarget(architecture, handoff, 'migrations');
    assert.equal(target.path, guidePath);
    assert.match(sectionText(read(target.path), 'Persisted data transitions'), /Expand → Backfill → Cut over → Contract/);
  });

  test(entrance + ' traces a file-only codemod through Operations and mechanical migrations', () => {
    const row = sharedIndex(entrance).split('\n').find((line) => line.includes('Upgrades') && line.includes('migrations')) ?? '';
    const skill = row.match(/doctrine:(operations)\b/)?.[1];
    assert.equal(skill, 'operations');
    const operations = 'skills/' + skill + '/SKILL.md';
    const description = read(operations).split('\n').find((line) => line.includes('codemods and mechanical changes')) ?? '';
    const target = linkTarget(operations, description, 'Migrations');
    assert.equal(target.path, guidePath);
    assert.match(read(target.path), /For a mechanical file change, run \x60workflow migrate\x60/);
  });
}

// The Map rehearses ordering and assertions over observations. It never calls a database.
function expand(rows, withinLockBudget) {
  if (!withinLockBudget) return { phase: 'Original', rows, checkpoint: 0 };
  return {
    phase: 'Expand', checkpoint: 0,
    rows: new Map([...rows].map(([id, row]) => [id, { ...row, current: null }])),
  };
}

function backfill(state, { commit, scannedValue }) {
  const batch = [...state.rows.keys()].find((id) => id > state.checkpoint);
  if (!commit || batch === undefined) return state;
  const row = state.rows.get(batch);
  if (row.current === null && scannedValue !== row.legacy) return state;
  return {
    phase: 'Backfill', checkpoint: batch,
    rows: new Map(state.rows).set(batch, { ...row, current: row.current ?? scannedValue }),
  };
}

function reconcile({ rows }) {
  return [...rows].filter(([, row]) => row.legacy !== row.current).map(([id]) => id);
}

function cutover(state, indexReady) {
  return indexReady && reconcile(state).length === 0 ? { ...state, phase: 'Cut over' } : state;
}

function rollbackReaders(state, observedOldRows, expectedRecentWrites) {
  if (state.phase !== 'Cut over') return state;
  const verified = [...expectedRecentWrites].every(([id, value]) => observedOldRows.get(id) === value);
  return verified ? { ...state, phase: 'Backfill' } : state;
}

function contract(state, { oldConsumers, restoreDrill }) {
  if (state.phase !== 'Cut over' || oldConsumers !== 0 || !restoreDrill) return state;
  return {
    ...state, phase: 'Contract',
    rows: new Map([...state.rows].map(([id, { current }]) => [id, { current }])),
  };
}

function projectRows(state, form) {
  return new Map([...state.rows].map(([id, row]) => [id, row[form]]));
}

function rehearseBackfill() {
  const initial = new Map([[1, { legacy: 'A' }], [2, { legacy: 'B' }]]);
  assert.deepEqual(expand(initial, false).rows, initial);
  const expanded = expand(initial, true);
  assert.deepEqual([...projectRows(expanded, 'current').values()], [null, null]);
  const first = backfill(expanded, { commit: true, scannedValue: 'A' });
  const interrupted = backfill(first, { commit: false, scannedValue: 'B' });
  assert.equal(interrupted, first);
  assert.equal(interrupted.checkpoint, 1);
  assert.equal(interrupted.rows.get(2).current, null);
  const updated = new Map(first.rows).set(1, { legacy: 'A2', current: 'A2' });
  const replayed = backfill({ ...first, rows: updated, checkpoint: 0 }, { commit: true, scannedValue: 'A' });
  assert.equal(replayed.checkpoint, 1);
  assert.deepEqual(replayed.rows, updated);
  // A stale scan also cannot initialize a row whose source changed before the update.
  assert.equal(backfill(interrupted, { commit: true, scannedValue: 'stale B' }), interrupted);

  const missing = reconcile(replayed);
  assert.deepEqual(missing, [2]);
  assert.equal(cutover(replayed, true), replayed);
  const resumed = backfill(replayed, { commit: true, scannedValue: 'B' });
  assert.equal(resumed.checkpoint, 2);
  assert.equal(cutover(resumed, false), resumed);
  const switched = cutover(resumed, true);
  assert.equal(switched.phase, 'Cut over');
  assert.deepEqual([...projectRows(switched, 'current').values()], ['A2', 'B']);
  return { switched, interrupted, replayed, missing };
}

function rehearseRecovery(switched) {
  const rows = new Map(switched.rows).set(2, { legacy: 'B2', current: 'B2' }).set(3, { legacy: 'C', current: 'C' });
  const live = { ...switched, rows };
  const recent = new Map([[2, 'B2'], [3, 'C']]);
  const oldRows = projectRows(live, 'legacy');
  const recovered = rollbackReaders(live, oldRows, recent);
  assert.equal(recovered.phase, 'Backfill');
  assert.deepEqual(recovered.rows, live.rows);
  assert.deepEqual([...projectRows(recovered, 'legacy')], [[1, 'A2'], [2, 'B2'], [3, 'C']]);

  const incompleteOldRead = new Map([...oldRows].filter(([id]) => id !== 3));
  assert.equal(rollbackReaders(live, incompleteOldRead, recent), live);
  assert.equal(contract(live, { oldConsumers: 1, restoreDrill: true }), live);
  assert.equal(contract(live, { oldConsumers: 0, restoreDrill: false }), live);
  const contracted = contract(live, { oldConsumers: 0, restoreDrill: true });
  assert.equal(contracted.phase, 'Contract');
  assert.deepEqual([...contracted.rows], [[1, { current: 'A2' }], [2, { current: 'B2' }], [3, { current: 'C' }]]);
  assert.equal(rollbackReaders(contracted, oldRows, recent), contracted);
  return { recovered, contracted };
}

function procedureDecisions(source) {
  const phases = sectionText(source, 'Deployment and recovery order');
  const backfillStep = phases.split('\n').find((line) => line.startsWith('2. **Backfill.**')) ?? '';
  // These are instruction checks. Guide changes that permit an overwrite or an early checkpoint
  // must not pass just because the standalone rehearsal still runs.
  assert.match(backfillStep, /only if the new value still needs initialization/);
  assert.match(backfillStep, /protect the update from concurrent changes/);
  assert.match(backfillStep, /advance it only after commit/);
  assert.match(backfillStep, /durable checkpoint/);
  assert.match(phases, /missing or differs, halt the rollback/);
  const observed = sectionText(source, 'Column rename rehearsal');
  return observed.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| Observation') && !line.startsWith('| ---'))
    .map((line) => line.split('|').slice(1, 4).map((cell) => cell.trim()));
}

test('the column rename walkthrough matches an interrupted batch, replay and recent-write rollback on the record map', () => {
  const { switched, interrupted, replayed, missing } = rehearseBackfill();
  const { recovered, contracted } = rehearseRecovery(switched);
  const ids = (state, form) => [...projectRows(state, form).values()];
  const recoveryValues = ids(recovered, 'legacy');
  const contractValues = ids(contracted, 'current');
  assert.deepEqual(procedureDecisions(guide), [
    ['Key 2 interrupted before commit', 'Resume from committed key', 'Checkpoint ' + interrupted.checkpoint + '. Key 2 is still empty.'],
    ['Key 1 committed before the worker acknowledged it', 'Replay from stale checkpoint', 'A newer value ' + replayed.rows.get(1).current + ' survives a retry of the stale value A.'],
    ['Key 2 still empty', 'Hold cutover', 'Reconciliation reports key ' + missing[0] + '.'],
    ['Both keys match and the new index is usable', 'Cut over', 'The new reader returns ' + ids(switched, 'current').join(' and ') + '.'],
    ['After cutover, key 2 changes to B2 and key 3 is inserted with C', 'Roll back readers', 'The old reader returns ' + recoveryValues[0] + ', ' + recoveryValues[1] + ' and ' + recoveryValues[2] + '.'],
    ['The old read path omits the new key 3', 'Hold rollback', 'Use the recorded recovery plan.'],
    ['An old job still reads the old column', 'Hold contract', 'The old column remains usable.'],
    ['The restore drill is missing', 'Hold contract', 'The old column remains usable.'],
    ['No old consumer and the restore drill passed', 'Contract', 'The new reader still returns ' + contractValues[0] + ', ' + contractValues[1] + ' and ' + contractValues[2] + '.'],
  ]);
});

test('the instruction check rejects a guide that permits an early checkpoint or omits the backfill safeguards', () => {
  const earlyCheckpoint = guide.replace('advance it only after commit', 'advance it before commit');
  const omittedBackfill = guide.replace(/^2\. \*\*Backfill\.\*\*.*$/m, '');
  assert.throws(() => procedureDecisions(earlyCheckpoint), { code: 'ERR_ASSERTION' });
  assert.throws(() => procedureDecisions(omittedBackfill), { code: 'ERR_ASSERTION' });
});

// These are text checks for instructions used by external fixtures. Database results require target CI.
test('the DDL text specifies a forced PostgreSQL lock-budget breach and a safe retry', () => {
  const instructions = sectionText(guide, 'Engine evidence for DDL');
  assert.match(instructions, /PostgreSQL.*\x60CREATE INDEX CONCURRENTLY\x60.*outside.*transaction.*blocking transaction.*lock-budget breach/);
  assert.match(instructions, /Hold promotion and keep the old access path.*valid retry within budget/);
  assert.match(instructions, /MySQL.*algorithm.*lock.*metadata lock.*replica lag.*hold the change/);
});

test('the adapter text requires observations that separate rollback and connection reuse from false passes', () => {
  const instructions = sectionText(guide, 'Persistence adapter fixtures');
  assert.match(instructions, /JPA.*query count.*flush.*fresh transaction/);
  assert.match(instructions, /Exposed.*DSL.*DAO.*second write.*fresh transaction/);
  assert.match(instructions, /MyBatis.*result map.*flush a valid write.*second flush to fail.*fresh session.*first write is absent/);
  assertPrismaTransactionInstructions(instructions);
  assert.match(instructions, /Prisma.*page size one.*10, 20, 30/);
});

function assertPrismaTransactionInstructions(instructions) {
  assert.match(instructions, /Prisma.*\x60\$transaction.*shared client.*failed transaction's own lease.*occupy every slot except one.*before starting the transaction/);
  assert.match(instructions, /Await an insert of the marker through the transaction client and confirm it succeeds before forcing the callback to fail/);
  assert.match(instructions, /forcing the callback to fail.*outside the failed transaction that the marker is absent.*within the fixture deadline while the other slots remain occupied.*last slot was reacquired/);
}

test('the Prisma instruction check rejects a forced failure without a successful transaction write', () => {
  const instructions = sectionText(guide, 'Persistence adapter fixtures');
  const skippedWrite = instructions.replace(
    'Await an insert of the marker through the transaction client and confirm it succeeds before forcing the callback to fail.',
    'Force the callback to fail.',
  );
  assert.notEqual(skippedWrite, instructions);
  assert.throws(() => assertPrismaTransactionInstructions(skippedWrite), { code: 'ERR_ASSERTION' });
});
