import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const guides = new URL('../../../guides/', import.meta.url);
const readGuide = (file) => readFileSync(new URL(file, guides), 'utf8');
const procedure = readGuide('durable-records.md');
const workedExample = procedure.split('## Worked example')[1].split(/\r?\n/u);
const rows = workedExample
  .filter((line) => /^\| (atrium|annex) \|/u.test(line))
  .map((line) => {
    const [project, id, revision, state, topic, locator, previous, next, integrity] =
      line.split('|').slice(1, -1).map((cell) => cell.trim());
    return { project, id, revision, state, topic, locator, previous, next, integrity };
  });

const scope = { project: 'atrium', snapshot: 'handbook-3' };
const inventory = workedExample.flatMap((line) => {
  const entry = /^\| ([^|]+?) \| (read|truncated|unreadable) \|$/u.exec(line);
  return entry ? [{ source: entry[1], status: entry[2] }] : [];
});
const fullInventory = inventory.map((entry) => ({ ...entry, status: 'read' }));
const coverageGaps = (inventory) => inventory
  .filter(({ status }) => status !== 'read')
  .map(({ source, status }) => `${source} ${status}`);

function scopedRows(scope, rows) {
  return rows.filter((row, index) => row.project === scope.project
    && !rows.slice(0, index).some((earlier) => JSON.stringify(earlier) === JSON.stringify(row)));
}

function walkLineage(record, matches, direction, seen = []) {
  const link = record[direction];
  if (link === '-') return { records: [record], issue: null };
  const candidates = matches.filter((row) => row.revision === link);
  if (candidates.length !== 1) return { records: [record], issue: `${direction} revision unavailable or ambiguous` };

  const [neighbor] = candidates;
  if (seen.includes(neighbor.revision) || neighbor.revision === record.revision) {
    return { records: [record], issue: 'cycle' };
  }
  const reverse = direction === 'previous' ? 'next' : 'previous';
  if (neighbor[reverse] !== record.revision) return { records: [record], issue: 'backlink mismatch' };

  const remaining = walkLineage(neighbor, matches, direction, [...seen, record.revision]);
  return { records: [record, ...remaining.records], issue: remaining.issue };
}

function incomingBacklinkIssue(lineage, matches) {
  for (const target of lineage) {
    const conflicting = matches.find((row) =>
      (row.next === target.revision && target.previous !== row.revision)
      || (row.previous === target.revision && target.next !== row.revision));
    if (conflicting) return `incoming backlink mismatch: ${conflicting.locator} to ${target.locator}`;
  }
  return null;
}

function search(topic, scope, rows, inventory) {
  const hits = scopedRows(scope, rows)
    .filter((row) => row.state === 'active' && row.topic === topic)
    .map(({ id, revision, locator }) => `${id}@${revision} ${locator}`);
  const gaps = coverageGaps(inventory);
  return { scope, hits, completeness: gaps.length ? 'partial' : 'complete', gaps };
}

// The procedure walk models only the documented synthetic packet.
function lookup(id, scope, rows, inventory) {
  const matches = scopedRows(scope, rows).filter((row) => row.id === id);
  const active = matches.filter((row) => row.state === 'active');
  if (active.length !== 1) {
    return { candidate: null, unique: false, issue: active.length > 1 ? 'conflicting current records' : 'no visible candidate' };
  }
  const [candidate] = active;
  const previous = walkLineage(candidate, matches, 'previous');
  const next = walkLineage(candidate, matches, 'next');
  const visited = [...previous.records, ...next.records.slice(1)];
  const lineage = visited.map(({ locator }) => locator);
  const integrity = visited.map((row) => row.integrity);
  const gaps = coverageGaps(inventory);
  const issue = previous.issue ?? next.issue ?? incomingBacklinkIssue(visited, matches)
    ?? (candidate.next === '-' ? null : 'current revision has a successor');
  const complete = gaps.length === 0 && issue === null && integrity.every((result) => result === 'match');
  return { scope, candidate: candidate.locator, lineage, integrity, complete, unique: complete, gaps, issue };
}

test('durable record lookup links from the shared evidence guide', () => {
  assert.match(readGuide('context-output.md'), /## Durable record lookup\r?\n\r?\nSee \[the procedure\]\(durable-records\.md\)/u);
});

test('durable record search keeps two distinct active matches and reports partial coverage', () => {
  assert.deepEqual(search('lamp', scope, rows, inventory), {
    scope: { project: 'atrium', snapshot: 'handbook-3' },
    hits: ['L17@3 p1:1', 'L24@1 p1:3'],
    completeness: 'partial',
    gaps: ['page 2 truncated', 'legacy.md unreadable'],
  });
});

test('durable record search and exact-ID lookup withhold completeness for either coverage gap', () => {
  for (const source of ['page 2', 'legacy.md']) {
    const partialInventory = inventory.map((entry) => entry.source === source ? entry : { ...entry, status: 'read' });
    const gap = source === 'page 2' ? 'page 2 truncated' : 'legacy.md unreadable';
    assert.equal(search('lamp', scope, rows, partialInventory).completeness, 'partial');
    assert.deepEqual(lookup('L17', scope, rows, partialInventory), {
      scope, candidate: 'p1:1', lineage: ['p1:1', 'p1:2'], integrity: ['match', 'match'],
      complete: false, unique: false, gaps: [gap], issue: null,
    });
  }
  assert.equal(search('lamp', scope, rows, fullInventory).completeness, 'complete');
  assert.equal(lookup('L17', scope, rows, fullInventory).unique, true);
});

test('durable record exact-ID lookup flags a missing predecessor even with full coverage', () => {
  assert.deepEqual(lookup('V11', scope, rows, fullInventory), {
    scope, candidate: 'p1:6', lineage: ['p1:6'], integrity: ['match'],
    complete: false, unique: false, gaps: [], issue: 'previous revision unavailable or ambiguous',
  });
});

test('durable record exact-ID lookup flags a missing successor even with a valid predecessor', () => {
  const dangling = rows.map((row) => row.locator === 'p1:1' ? { ...row, next: '4' } : row);
  assert.deepEqual(lookup('L17', scope, dangling, fullInventory), {
    scope, candidate: 'p1:1', lineage: ['p1:1', 'p1:2'], integrity: ['match', 'match'],
    complete: false, unique: false, gaps: [], issue: 'next revision unavailable or ambiguous',
  });
});

test('durable record exact-ID lookup reports a contradictory incoming link from outside the observed lineage', () => {
  const older = { ...rows.find((row) => row.locator === 'p1:2'), revision: '1', locator: 'p1:8' };
  const incomingLinks = [{ previous: '-', next: '2' }, { previous: '2', next: '-' }];
  for (const links of incomingLinks) {
    assert.deepEqual(lookup('L17', scope, [...rows, { ...older, ...links }], fullInventory), {
      scope, candidate: 'p1:1', lineage: ['p1:1', 'p1:2'], integrity: ['match', 'match'],
      complete: false, unique: false, gaps: [], issue: 'incoming backlink mismatch: p1:8 to p1:2',
    });
  }

  const linked = rows.map((row) => row.locator === 'p1:2' ? { ...row, previous: '1' } : row);
  assert.deepEqual(lookup('L17', scope, [...linked, { ...older, next: '2' }], fullInventory), {
    scope, candidate: 'p1:1', lineage: ['p1:1', 'p1:2', 'p1:8'], integrity: ['match', 'match', 'match'],
    complete: true, unique: true, gaps: [], issue: null,
  });
});

test('durable record exact-ID lookup refuses conflicting or unverified records', () => {
  const conflict = { ...rows[0], locator: 'p1:7' };
  assert.deepEqual(lookup('L17', scope, [...rows, conflict], fullInventory), {
    candidate: null, unique: false, issue: 'conflicting current records',
  });

  const mismatched = rows.map((row) => row.locator === 'p1:2' ? { ...row, integrity: 'mismatch' } : row);
  assert.deepEqual(lookup('L17', scope, mismatched, fullInventory), {
    scope, candidate: 'p1:1', lineage: ['p1:1', 'p1:2'], integrity: ['match', 'mismatch'],
    complete: false, unique: false, gaps: [], issue: null,
  });
});
