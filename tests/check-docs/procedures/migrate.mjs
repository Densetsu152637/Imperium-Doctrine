import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { section } from '../../../scripts/check-docs/markdown.mjs';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const guide = read('skills/operations/migrations.md');

function loadProcedure(entrance, task) {
  const leaf = read('workflows/AGENTS.leaf.md');
  const architecture = read('skills/architecture/SKILL.md');
  const operations = read('skills/operations/SKILL.md');
  const index = entrance === 'root' ? read('workflows/AGENTS.root.md') : leaf;
  if (entrance === 'root' && !index.includes('[leaf index](AGENTS.leaf.md#leaf-index)')) return '';
  if (task === 'persisted data') {
    const route = /\| Architecture, interface migrations, design decisions \| .*doctrine:architecture/.test(leaf);
    const owner = section(architecture, 'Contracts and persistence')?.lines.join('\n') ?? '';
    return route && owner.includes('[migrations](../operations/migrations.md)')
      ? section(guide, 'Persisted data transitions')?.lines.join('\n') ?? ''
      : '';
  }
  const route = /\| Upgrades .*migrations .* \| .*doctrine:operations/.test(leaf);
  return route && operations.includes('[Migrations](migrations.md)')
    ? guide.split(/^## Persisted data transitions\r?$/m)[0]
    : '';
}

for (const entrance of ['root', 'leaf']) {
  test(entrance + ' reaches the data procedure through architecture for a stored column change', () => {
    const procedure = loadProcedure(entrance, 'persisted data');
    assert.match(procedure, /Expand → Backfill → Cut over → Contract/);
    assert.match(procedure, /restore drill/);
  });

  test(entrance + ' keeps a file-only codemod on the mechanical migration procedure', () => {
    const procedure = loadProcedure(entrance, 'file-only codemod');
    assert.match(procedure, /workflow migrate/);
    assert.doesNotMatch(procedure, /Backfill → Cut over/);
  });
}

function fixture() {
  return {
    phase: 'Original',
    rows: new Map([[1, { legacy: 'A' }], [2, { legacy: 'B' }]]),
    checkpoint: 0,
  };
}

function advance(state, phase, evidence) {
  const { rows, checkpoint } = state;
  if (phase === 'Expand' && state.phase === 'Original' && evidence.ddlWithinBudget) {
    return { phase, checkpoint, rows: new Map([...rows].map(([id, row]) => [id, { ...row, current: null }])) };
  }
  if (phase === 'Backfill' && ['Expand', 'Backfill'].includes(state.phase)) {
    const batch = [...rows.keys()].find((id) => id > checkpoint);
    if (!evidence.commit || batch === undefined) return state;
    const row = rows.get(batch);
    return {
      phase,
      checkpoint: batch,
      rows: new Map(rows).set(batch, { ...row, current: row.current ?? row.legacy }),
    };
  }
  if (phase === 'Cut over' && state.phase === 'Backfill' && evidence.indexReady
      && [...rows.values()].every(({ legacy, current }) => current === legacy)) {
    return { ...state, phase };
  }
  if (phase === 'Contract' && state.phase === 'Cut over' && evidence.oldConsumers === 0 && evidence.restoreDrill) {
    return { phase, checkpoint, rows: new Map([...rows].map(([id, { current }]) => [id, { current }])) };
  }
  return state;
}

function rollback(state, previous) {
  if (state.phase !== 'Cut over' || !previous || previous.phase !== 'Backfill') return state;
  if (previous.checkpoint !== state.checkpoint || previous.rows.size !== state.rows.size
      || [...state.rows].some(([id, row]) => previous.rows.get(id)?.legacy !== row.legacy)) return state;
  return { ...state, phase: 'Backfill' };
}

test('the documented phases permit a resumed, reconciled transition and reject premature contract', () => {
  const procedure = loadProcedure('leaf', 'persisted data');
  const phases = procedure.match(/Expand → Backfill → Cut over → Contract/)?.[0].split(' → ');
  assert.deepEqual(phases, ['Expand', 'Backfill', 'Cut over', 'Contract']);
  const [expand, backfill, cutOver, contract] = phases;
  const original = fixture();
  assert.equal(advance(original, expand, { ddlWithinBudget: false }), original);
  const expanded = advance(original, expand, { ddlWithinBudget: true });
  assert.deepEqual([...expanded.rows.values()], [{ legacy: 'A', current: null }, { legacy: 'B', current: null }]);

  const first = advance(expanded, backfill, { commit: true });
  assert.equal(first.checkpoint, 1);
  assert.deepEqual(first.rows.get(1), { legacy: 'A', current: 'A' });
  assert.equal(advance(first, backfill, { commit: false }), first);
  const lostAcknowledgement = { ...first, checkpoint: expanded.checkpoint };
  assert.deepEqual(advance(lostAcknowledgement, backfill, { commit: true }), first);
  assert.equal(advance(first, cutOver, { indexReady: true }), first);
  const resumed = advance(first, backfill, { commit: true });
  assert.equal(resumed.checkpoint, 2);
  assert.deepEqual(resumed.rows.get(2), { legacy: 'B', current: 'B' });
  assert.equal(advance(resumed, cutOver, { indexReady: false }), resumed);

  const switched = advance(resumed, cutOver, { indexReady: true });
  assert.equal(switched.phase, cutOver);
  assert.equal(advance(switched, contract, { oldConsumers: 1, restoreDrill: true }), switched);
  assert.equal(advance(switched, contract, { oldConsumers: 0, restoreDrill: false }), switched);
  const contracted = advance(switched, contract, { oldConsumers: 0, restoreDrill: true });
  assert.equal(contracted.phase, contract);
  assert.deepEqual([...contracted.rows], [[1, { current: 'A' }], [2, { current: 'B' }]]);
});

test('the cutover rollback keeps rows and rejects incomplete evidence or a post-contract rollback', () => {
  const expanded = advance(fixture(), 'Expand', { ddlWithinBudget: true });
  const first = advance(expanded, 'Backfill', { commit: true });
  const backfilled = advance(first, 'Backfill', { commit: true });
  const switched = advance(backfilled, 'Cut over', { indexReady: true });
  const recovered = rollback(switched, backfilled);
  assert.equal(recovered.phase, 'Backfill');
  assert.deepEqual(recovered.rows, backfilled.rows);
  assert.equal(rollback(switched, first), switched);
  assert.equal(rollback(switched, { ...first, rows: new Map([[1, first.rows.get(1)]]) }), switched);
  const contracted = advance(switched, 'Contract', { oldConsumers: 0, restoreDrill: true });
  assert.equal(rollback(contracted, backfilled), contracted);
});

test('engine checks retain separate evidence for concurrent and online DDL failure', () => {
  const procedure = loadProcedure('leaf', 'persisted data');
  assert.match(procedure, /PostgreSQL.*\x60CREATE INDEX CONCURRENTLY\x60.*outside.*transaction.*invalid/);
  assert.match(procedure, /MySQL.*algorithm.*lock.*metadata lock.*replica lag/);
});

test('native ORM cases include a concrete failure observation for each adapter', () => {
  const procedure = loadProcedure('leaf', 'persisted data');
  assert.match(procedure, /JPA.*query count.*flush.*fresh transaction/);
  assert.match(procedure, /Exposed.*DSL.*DAO.*second write.*fresh transaction/);
  assert.match(procedure, /MyBatis.*result map.*flushStatements.*fresh session/);
  assert.match(procedure, /Prisma.*\x60\$transaction.*shared client.*equal sort values/);
});
