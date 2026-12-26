import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import test from 'node:test';
import { createIndex, indexChunk, rank } from '../../../scripts/context/ranking.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8').replaceAll('\r\n', '\n');
const guidePath = 'skills/data-analysis/SKILL.md';
const procedureTitle = 'Evaluate supplied records and retrieval';
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const topK = 2;
const wholeField = /^topic=([a-z]+)$/u;

function procedure(guide) {
  const header = new RegExp('^### ' + procedureTitle + '\\n', 'm');
  return guide.split(/^## Analysis\n/m)[1]?.split(/^## /m)[0].split(header)[1];
}

function readFixture() {
  const section = procedure(read(guidePath));
  assert.ok(section, 'Missing offline evaluation procedure under Analysis');
  const json = section.match(/^```json\n([\s\S]*?)\n```$/m);
  assert.ok(json, 'Missing the documented input snapshot and labels');
  return JSON.parse(json[1]);
}

function assertRoute(entrance, leaf) {
  if (entrance === 'root') {
    const root = read('workflows/AGENTS.root.md');
    assert.match(root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  }
  const row = leaf.match(/^\| Datasets, statistical claims, numerical analysis \| (.*) \|$/m);
  const skill = row?.[1].match(/^\x60doctrine:([a-z-]+)\x60$/)?.[1];
  assert.equal(skill, 'data-analysis', 'Dataset evaluation needs the shared data-analysis owner');
  const guide = read(posix.join('skills', skill, 'SKILL.md'));
  assert.match(guide, /Role: shared\. Lane: core\. Load when: the task involves datasets/);
  assert.ok(procedure(guide), 'The shared owner must expose the offline evaluation procedure');
}

function compareFields(records, labels, pattern) {
  const values = records.map(({ id, field }) => ({ id, value: field.match(pattern)?.[1] ?? null }));
  return {
    exact: values.filter(({ id, value }) => value === labels[id]).map(({ id }) => id),
    exceptions: values.filter(({ value }) => value === null).map(({ id }) => id),
  };
}

function reconcile(rows) {
  const groups = Map.groupBy(rows, ({ id }) => id);
  const byId = [...groups].toSorted(([left], [right]) => left - right);
  const unique = byId.filter(([, [first, ...rest]]) =>
    rest.every(({ source, text, field }) => source === first.source && text === first.text && field === first.field));
  return {
    records: unique.map(([, [first]]) => first),
    duplicates: unique.reduce((total, [, matches]) => total + matches.length - 1, 0),
    conflicts: byId.filter(([id]) => !unique.some(([valid]) => valid === id)).map(([id]) => id),
  };
}

function replay(t, records, queries) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  createIndex(db);
  for (const record of records) indexChunk(db, record.id, record.text);
  return queries.map(({ text }) => rank(db, text, topK));
}

function verifyCitation(records, citation, judgment) {
  const record = records.find(({ id }) => id === citation.id);
  return judgment !== null && record?.source === citation.source &&
    citation.id === judgment.id && citation.source === judgment.source &&
    citation.start === judgment.start && citation.end === judgment.end &&
    citation.start >= 0 && citation.start < citation.end && citation.end <= record.text.length;
}

test('root and leaf reach the shared offline dataset evaluation procedure', () => {
  const leaf = read('workflows/AGENTS.leaf.md');
  for (const role of ['root', 'leaf']) {
    assertRoute(role, leaf);
    assert.throws(() => assertRoute(role, leaf.replace('doctrine:data-analysis', 'doctrine:research')),
      /shared data-analysis owner/);
  }
});

test('supplied rows distinguish duplicates and ID conflicts from field extraction accuracy', () => {
  const { records, fieldLabels } = readFixture();
  const normalized = reconcile(records);
  assert.equal(normalized.duplicates, 1);
  assert.deepEqual(normalized.conflicts, []);
  assert.deepEqual(normalized.records.map(({ id }) => id), [10, 20, 30, 40]);
  assert.deepEqual(compareFields(normalized.records, fieldLabels, wholeField),
    { exact: [10, 20, 30, 40], exceptions: [40] });
  assert.deepEqual(compareFields(normalized.records, fieldLabels, /topic=([a-z]+)/u),
    { exact: [10, 20, 30], exceptions: [] });

  const changedSource = records.with(2, { ...records[2], source: 'different-handbook' });
  const drift = reconcile(changedSource);
  assert.deepEqual(drift.conflicts, [10]);
  assert.deepEqual(drift.records.map(({ id }) => id), [20, 30, 40]);
  assert.equal(drift.duplicates, 0);
});

test('SQLite rank replays labeled IDs including an irrelevant hit and a query without hits', (t) => {
  const { records, queries } = readFixture();
  const normalized = reconcile(records).records;
  const eligible = normalized.filter(({ field }) => wholeField.test(field));
  const results = replay(t, eligible, queries);
  assert.deepEqual(replay(t, eligible.toReversed(), queries), results);
  const rankedIds = results.map((hits) => hits.map(({ rowid }) => rowid));
  assert.deepEqual(rankedIds, [[10, 20], [30], []]);
  const relevant = rankedIds[0].filter((id) => queries[0].relevantIds.includes(id));
  assert.equal(relevant.length / queries[0].relevantIds.length, 1);
});

test('source and chunk attribution fail independently of a relevant rank, and unsupported hits require abstention', () => {
  const { records, queries } = readFixture();
  const { records: normalized } = reconcile(records);
  const [checkpoint, retention, restore] = queries;
  const proposed = { id: 10, source: 'handbook-a', start: 0, end: 19 };
  assert.equal(normalized[0].text.slice(proposed.start, proposed.end), 'wal checkpoint mode');
  assert.equal(verifyCitation(normalized, proposed, checkpoint.support), true);
  assert.equal(verifyCitation(normalized, { ...proposed, source: 'handbook-b' }, checkpoint.support), false);
  assert.equal(verifyCitation(normalized, { ...proposed, end: 14 }, checkpoint.support), false);
  const hitWithoutSupport = { id: 30, source: 'handbook-c', start: 0, end: 30 };
  assert.equal(verifyCitation(normalized, hitWithoutSupport, retention.support), false);
  assert.equal(verifyCitation(normalized, proposed, restore.support), false);
});
