import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { LINK_RE, section } from '../../../scripts/check-docs/markdown.mjs';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const operationsPath = 'skills/operations/migrations.md';
const architecturePath = 'skills/architecture/SKILL.md';
const analysisPath = 'skills/data-analysis/SKILL.md';
const operations = read(operationsPath);
const architecture = read(architecturePath);

function exampleRows(guide, heading) {
  const table = section(guide, heading)?.lines.filter((line) => line.startsWith('| ')) ?? [];
  assert.ok(table.length > 2, heading + ' needs a fixture table');
  return table.slice(2).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
}

const events = exampleRows(operations, 'Stock import rehearsal').map(([offset, item, revision, units]) => ({
  offset: Number(offset), item, revision: Number(revision), units: Number(units),
}));
const source = { stream: 'depot-scan', revision: 'feed-18' };
const publicationId = ({ stream, revision }, from, through) => [stream, revision, from, through].join('/');
const empty = { source, from: 0, through: 0, id: publicationId(source, 0, 0), rows: {} };

function publish(previous, event) {
  if (event.offset <= previous.through) return previous;
  const { item, revision, units, offset } = event;
  const current = previous.rows[item];
  const rows = current?.revision >= revision ? previous.rows : { ...previous.rows, [item]: { revision, units } };
  return { ...previous, from: offset, through: offset, id: publicationId(previous.source, offset, offset), rows };
}

const checkpointOf = ({ source, through, id }) => ({ source, through, id });

function publicationEvidence({ rows, ...receipt }) {
  // Receipt metadata travels separately from bytes read at the consumer entry.
  return { receipt, exportBytes: JSON.stringify({ id: receipt.id, rows }) };
}

function matchesPinnedReplay(source, { receipt, exportBytes }) {
  const { from, through, id } = receipt;
  if (!isDeepStrictEqual(receipt.source, source) || id !== publicationId(source, from, through)
      || !Number.isInteger(from) || !Number.isInteger(through) || from < 1 || through < from) return false;
  const replayInput = events.slice(0, through);
  if (replayInput.length !== through || replayInput.some(({ offset }, index) => offset !== index + 1)) return false;
  const expected = replayInput.reduce(publish, empty).rows;
  return isDeepStrictEqual(JSON.parse(exportBytes), { id, rows: expected });
}

function resumeCheckpoint(saved, evidence) {
  if (evidence.length === 0) return null;
  let verified = saved;
  for (const publication of evidence) {
    const { receipt } = publication;
    const rechecksSaved = verified === saved && receipt.id === saved.id && receipt.through === saved.through;
    if (!rechecksSaved && receipt.from !== verified.through + 1) return null;
    if (!matchesPinnedReplay(saved.source, publication)) return null;
    verified = checkpointOf(receipt);
  }
  return verified;
}

const totalUnits = (publication) => Object.values(publication.rows).reduce((total, row) => total + row.units, 0);

test('recurring stock import resumes a staged failure and an unacknowledged publication without inflating totals', () => {
  const [first, second, duplicate, correction] = events;
  const firstPublication = publish(empty, first);
  const checkpoint = checkpointOf(firstPublication);
  assert.equal(checkpoint.through, 1);
  assert.deepEqual(firstPublication.rows, { 'K-04': { revision: 1, units: 8 } });

  // Discard the staged second offset. Only the previous publication and checkpoint survive.
  const staged = publish(firstPublication, second);
  assert.equal(totalUnits(staged), 13);
  assert.equal(totalUnits(firstPublication), 8);
  assert.deepEqual(resumeCheckpoint(checkpoint, [publicationEvidence(firstPublication)]), checkpoint);

  // Now the same batch publishes, but the worker loses its acknowledgement.
  const published = publish(firstPublication, second);
  assert.deepEqual(published, staged);
  assert.deepEqual(resumeCheckpoint(checkpoint, [publicationEvidence(published)]), checkpointOf(published));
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
  const checkpoint = checkpointOf(published);
  const nextPublication = publish(published, second);
  const ahead = checkpointOf(nextPublication);
  assert.equal(resumeCheckpoint(ahead, [publicationEvidence(published)]), null);
  assert.equal(resumeCheckpoint(checkpoint, []), null);
  const wrongSource = { ...nextPublication, source: { ...source, revision: 'feed-17' } };
  assert.equal(resumeCheckpoint(checkpoint, [publicationEvidence(wrongSource)]), null);
  const wrongId = { ...nextPublication, id: published.id };
  assert.equal(resumeCheckpoint(checkpoint, [publicationEvidence(wrongId)]), null);
});

test('recurring stock import requires contiguous receipts and rejects matching metadata with mismatched export rows', () => {
  const [first, second, third, fourth] = events;
  const firstPublication = publish(empty, first);
  const secondPublication = publish(firstPublication, second);
  const thirdPublication = publish(secondPublication, third);
  const fourthPublication = publish(thirdPublication, fourth);
  const saved = checkpointOf(firstPublication);
  const chain = [secondPublication, thirdPublication, fourthPublication].map(publicationEvidence);
  assert.deepEqual(resumeCheckpoint(saved, chain), checkpointOf(fourthPublication));
  const combined = { ...thirdPublication, from: second.offset, id: publicationId(source, second.offset, third.offset) };
  assert.deepEqual(resumeCheckpoint(saved, [publicationEvidence(combined), chain[2]]), checkpointOf(fourthPublication));
  assert.equal(resumeCheckpoint(saved, [chain[2]]), null);
  assert.equal(resumeCheckpoint(saved, [chain[0], chain[2]]), null);

  const matchingReceipt = chain[0].receipt;
  const changedRows = { 'K-04': { revision: 1, units: 7 }, 'K-09': { revision: 1, units: 6 } };
  assert.equal(totalUnits({ rows: changedRows }), totalUnits(secondPublication));
  const mismatchedExport = { receipt: matchingReceipt, exportBytes: JSON.stringify({ id: matchingReceipt.id, rows: changedRows }) };
  assert.equal(resumeCheckpoint(saved, [mismatchedExport, chain[1], chain[2]]), null);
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

function sectionText(guide, heading) {
  const found = section(guide, heading);
  assert.ok(found, 'Missing section ' + heading);
  return found.lines.join('\n');
}

function guideLinks(sectionSource, sourcePath) {
  return [...sectionSource.matchAll(LINK_RE)].map(([, link]) => {
    const [relative, fragment] = link.split('#');
    const targetPath = posix.join(posix.dirname(sourcePath), relative);
    return targetPath + '#' + fragment;
  });
}

test('data analysis and architecture reach the import rehearsal and throughput tuning retains its own route', () => {
  const analysis = read(analysisPath);
  const scope = sectionText(analysis, 'Scope and inputs');
  const throughput = sectionText(analysis, 'Pipeline throughput');
  const recovery = sectionText(operations, 'Recurring import recovery');
  const contract = sectionText(architecture, 'Mixed-version export contract');
  assert.ok(guideLinks(scope, analysisPath).includes(operationsPath + '#recurring-import-recovery'));
  assert.ok(guideLinks(contract, architecturePath).includes(operationsPath + '#stock-import-rehearsal'));
  assert.ok(guideLinks(recovery, operationsPath).includes(architecturePath + '#mixed-version-export-contract'));
  assert.ok(guideLinks(throughput, analysisPath).includes('skills/coding/performance.md#data-processing-and-etl'));
  assert.ok(!guideLinks(throughput, analysisPath).includes(operationsPath + '#recurring-import-recovery'));
  assert.match(recovery, /read back the export before advancing the checkpoint/);
  assert.match(recovery, /every subsequent range must follow immediately/);
  assert.match(recovery, /read back the export identified by that receipt through the consumer entry point/);
  assert.match(contract, /check it through the rollback reader before resuming writes/);
});
