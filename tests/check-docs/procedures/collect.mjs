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

function citationMatches(citation, support, record) {
  return citation.id === support.id && citation.source === support.source &&
    citation.start === support.start && citation.end === support.end &&
    citation.start >= 0 && citation.start < citation.end && citation.end <= record.text.length &&
    record.source === citation.source && record.text.slice(citation.start, citation.end) === support.quote;
}

function decide(hits, records, { proposal, judgment }) {
  if (judgment === undefined) return 'unverified';
  const citation = proposal?.citation;
  if (!citation) return 'abstained';
  const record = records.find(({ id }) => id === citation.id);
  if (!record?.source) return 'unverified';
  if (!hits.some(({ rowid }) => rowid === citation.id)) return 'abstained';
  if (judgment === null || proposal.answer !== judgment.answer) return 'abstained';
  return citationMatches(citation, judgment.support, record) ? 'answered' : 'abstained';
}

function replaceCitation(query, changes) {
  const citation = { ...query.proposal.citation, ...changes };
  return { ...query, proposal: { ...query.proposal, citation } };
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

test('SQLite replay excludes ineligible lexical matches before applying the ranking limit', (t) => {
  const { records, queries } = readFixture();
  const normalized = reconcile(records).records;
  const eligible = normalized.filter(({ field }) => wholeField.test(field));
  const results = replay(t, eligible, queries);
  assert.deepEqual(replay(t, eligible.toReversed(), queries), results);
  const rankedIds = results.map((hits) => hits.map(({ rowid }) => rowid));
  assert.deepEqual(rankedIds, [[10, 20], [30], [], [10, 20]]);
  const relevant = rankedIds[0].filter((id) => queries[0].relevantIds.includes(id));
  assert.equal(relevant.length / queries[0].relevantIds.length, 1);

  const [unfiltered] = replay(t, normalized, [queries[0]]);
  assert.deepEqual(unfiltered.map(({ rowid }) => rowid), [40, 10]);
  const eligibleIds = new Set(eligible.map(({ id }) => id));
  assert.deepEqual(unfiltered.filter(({ rowid }) => eligibleIds.has(rowid)).map(({ rowid }) => rowid), [10]);
});

test('retrieved rows and pinned citations distinguish answers, abstentions and unverified decisions', (t) => {
  const { records, queries } = readFixture();
  const eligible = reconcile(records).records.filter(({ field }) => wholeField.test(field));
  const results = replay(t, eligible, queries);
  const decisions = queries.map((query, index) => decide(results[index], eligible, query));
  assert.deepEqual(decisions, queries.map(({ decision }) => decision));
  assert.deepEqual(decisions, ['answered', 'abstained', 'abstained', 'unverified']);

  const [checkpoint, , restore] = queries;
  const [checkpointHits, , restoreHits] = results;
  assert.equal(decide(checkpointHits, eligible, replaceCitation(checkpoint, { source: 'handbook-b' })), 'abstained');
  assert.equal(decide(checkpointHits, eligible, replaceCitation(checkpoint, { end: 14 })), 'abstained');

  const wrongAnswer = { ...checkpoint, proposal: { ...checkpoint.proposal, answer: 'rollback' } };
  assert.equal(decide(checkpointHits, eligible, wrongAnswer), 'abstained');
  const staleText = eligible.with(0, { ...eligible[0], text: 'old checkpoint mode' });
  assert.equal(decide(checkpointHits, staleText, checkpoint), 'abstained');

  const withoutCitedHit = checkpointHits.filter(({ rowid }) => rowid !== checkpoint.proposal.citation.id);
  assert.equal(decide(withoutCitedHit, eligible, checkpoint), 'abstained');
  const missingSource = eligible.filter(({ id }) => id !== checkpoint.proposal.citation.id);
  assert.equal(decide(checkpointHits, missingSource, checkpoint), 'unverified');
  const [incompleteHits] = replay(t, missingSource, [checkpoint]);
  assert.deepEqual(incompleteHits.map(({ rowid }) => rowid), [20]);
  assert.equal(decide(incompleteHits, missingSource, checkpoint), 'unverified');
  assert.equal(decide(restoreHits, eligible, { ...restore, judgment: undefined }), 'unverified');
});
