import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { section } from '../../../scripts/check-docs/markdown.mjs';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const operations = read('skills/operations/migrations.md');
const architecture = read('skills/architecture/SKILL.md');

function exampleRows(guide, heading) {
  const table = section(guide, heading)?.lines.filter((line) => line.startsWith('| ')) ?? [];
  assert.ok(table.length > 2, heading + ' needs a fixture table');
  return table.slice(2).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
}

const events = exampleRows(operations, 'Stock import rehearsal').map(([offset, item, revision, units]) => ({
  offset: Number(offset), item, revision: Number(revision), units: Number(units),
}));
const source = { stream: 'depot-scan', revision: 'feed-18' };
const publicationId = ({ stream, revision }, through) => [stream, revision, through].join('/');
const empty = { source, through: 0, id: publicationId(source, 0), rows: {} };

function publish(previous, event) {
  if (event.offset <= previous.through) return previous;
  const { item, revision, units } = event;
  const current = previous.rows[item];
  const rows = current?.revision >= revision ? previous.rows : { ...previous.rows, [item]: { revision, units } };
  return { ...previous, through: event.offset, id: publicationId(previous.source, event.offset), rows };
}

function resumeCheckpoint(saved, receipt) {
  if (!receipt || saved.source.stream !== receipt.source.stream
      || saved.source.revision !== receipt.source.revision || saved.through > receipt.through
      || receipt.id !== publicationId(saved.source, receipt.through)) return null;
  return { source: receipt.source, through: receipt.through };
}

const totalUnits = (publication) => Object.values(publication.rows).reduce((total, row) => total + row.units, 0);

test('recurring stock import resumes a staged failure and an unacknowledged publication without inflating totals', () => {
  const [first, second, duplicate, correction] = events;
  const firstPublication = publish(empty, first);
  const checkpoint = { source, through: firstPublication.through };
  assert.equal(checkpoint.through, 1);
  assert.deepEqual(firstPublication.rows, { 'K-04': { revision: 1, units: 8 } });

  // Discard the staged second offset. Only the previous publication and checkpoint survive.
  const staged = publish(firstPublication, second);
  assert.equal(totalUnits(staged), 13);
  assert.equal(totalUnits(firstPublication), 8);
  assert.deepEqual(resumeCheckpoint(checkpoint, firstPublication), checkpoint);

  // Now the same batch publishes, but the worker loses its acknowledgement.
  const published = publish(firstPublication, second);
  assert.deepEqual(published, staged);
  assert.deepEqual(resumeCheckpoint(checkpoint, published), { source, through: 2 });
  assert.strictEqual(publish(published, second), published);
  assert.equal(Object.keys(published.rows).length, 2);

  const deduplicated = publish(published, duplicate);
  assert.deepEqual(deduplicated.rows, published.rows);
  assert.equal(totalUnits(deduplicated), 13);

  const corrected = publish(deduplicated, correction);
  assert.deepEqual(corrected, events.reduce(publish, empty));
  assert.deepEqual(corrected.rows, { 'K-04': { revision: 2, units: 11 }, 'K-09': { revision: 1, units: 5 } });
  assert.equal(totalUnits(corrected), 16);
});

test('recurring stock import holds resume when a checkpoint outruns publication or lacks a matching receipt', () => {
  const [first, second] = events;
  const published = publish(empty, first);
  const ahead = { source, through: second.offset };
  assert.equal(resumeCheckpoint(ahead, published), null);
  assert.equal(resumeCheckpoint({ source, through: first.offset }, null), null);
  const wrongSource = { ...published, source: { ...source, revision: 'feed-17' } };
  assert.equal(resumeCheckpoint({ source, through: first.offset }, wrongSource), null);
  const wrongId = { ...published, id: publicationId(source, second.offset) };
  assert.equal(resumeCheckpoint({ source, through: first.offset }, wrongId), null);
});

const writers = {
  Old: ({ item, units }) => JSON.stringify({ item, units }),
  New: (row) => JSON.stringify(row),
};

const readers = {
  Old: (bytes) => {
    const { item, units } = JSON.parse(bytes);
    return { item, units };
  },
  New: (bytes) => {
    const { item, units, revision } = JSON.parse(bytes);
    return { item, units, revision: revision ?? 'unknown' };
  },
};

function describeRead({ item, units, revision }) {
  const values = ['Item ' + item, units + ' units'];
  if (revision === 'unknown') return [...values, 'unknown revision'].join(', ');
  if (revision === undefined) return values.join(', ');
  return [...values, 'revision ' + revision].join(', ');
}

test('mixed-version stock export matches all four documented writer and reader pairs', () => {
  const corrected = events.reduce(publish, empty).rows['K-04'];
  const contract = exampleRows(architecture, 'Mixed-version export contract');
  const observed = Object.entries(writers).flatMap(([writerName, write]) => {
    const bytes = write({ item: 'K-04', ...corrected });
    return Object.entries(readers).map(([readerName, read]) => [writerName, readerName, describeRead(read(bytes))]);
  });
  assert.deepEqual(observed, contract);
});

test('mixed-version stock export holds downgrade when the rollback reader loses units', () => {
  const corrected = events.reduce(publish, empty).rows['K-04'];
  const retained = writers.New({ item: 'K-04', ...corrected });
  const expected = { item: 'K-04', units: 11 };
  const rollbackCanRead = (read) => {
    const { item, units } = read(retained);
    return item === expected.item && units === expected.units;
  };
  assert.equal(rollbackCanRead(readers.New), true);
  assert.equal(rollbackCanRead(readers.Old), true);
  assert.equal(rollbackCanRead((bytes) => ({ item: readers.Old(bytes).item })), false);
});

test('recurring import and mixed-version export guides link the recovery and consumer checks', () => {
  const recovery = section(operations, 'Recurring import recovery')?.lines.join('\n') ?? '';
  const contract = section(architecture, 'Mixed-version export contract')?.lines.join('\n') ?? '';
  assert.ok(recovery.includes('../architecture/SKILL.md#mixed-version-export-contract'));
  assert.ok(contract.includes('../operations/migrations.md#stock-import-rehearsal'));
  assert.match(recovery, /read back the export before advancing the checkpoint/);
  assert.match(contract, /check it through the rollback reader before resuming writes/);
});
