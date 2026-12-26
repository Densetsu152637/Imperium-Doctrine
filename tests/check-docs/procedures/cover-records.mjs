import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const guides = new URL('../../../guides/', import.meta.url);
const readGuide = (file) => readFileSync(new URL(file, guides), 'utf8');
const procedure = readGuide('durable-records.md');
const rows = procedure.split(/\r?\n/u)
  .filter((line) => /^\| (atrium|annex) \|/u.test(line))
  .map((line) => {
    const [project, id, revision, state, topic, locator, previous, next, integrity] =
      line.split('|').slice(1, -1).map((cell) => cell.trim());
    return { project, id, revision, state, topic, locator, previous, next, integrity };
  });

const scope = { project: 'atrium', snapshot: 'handbook-3' };
const gaps = ['page 2 truncated at page-1 bound', 'legacy.md unreadable'];

function scopedRows(scope, rows) {
  return rows.filter((row, index) => row.project === scope.project
    && !rows.slice(0, index).some((earlier) => JSON.stringify(earlier) === JSON.stringify(row)));
}

function walkPredecessors(record, matches, seen = []) {
  if (record.previous === '-') return { lineage: [record.locator], issue: null };
  const candidates = matches.filter((row) => row.revision === record.previous);
  if (candidates.length !== 1) return { lineage: [record.locator], issue: 'predecessor unavailable or ambiguous' };
  const [predecessor] = candidates;
  if (seen.includes(predecessor.revision) || predecessor.revision === record.revision) {
    return { lineage: [record.locator], issue: 'cycle' };
  }
  if (predecessor.next !== record.revision) return { lineage: [record.locator], issue: 'backlink mismatch' };
  const remaining = walkPredecessors(predecessor, matches, [...seen, record.revision]);
  return { lineage: [record.locator, ...remaining.lineage], issue: remaining.issue };
}

// The procedure walk models only the documented synthetic packet.
function lookup(id, scope, rows, gaps) {
  const matches = scopedRows(scope, rows).filter((row) => row.id === id);
  const active = matches.filter((row) => row.state === 'active');
  if (active.length !== 1) {
    return { candidate: null, unique: false, issue: active.length > 1 ? 'conflicting current records' : 'no visible candidate' };
  }
  const [candidate] = active;
  const { lineage, issue } = walkPredecessors(candidate, matches);
  const integrity = matches.filter((row) => lineage.includes(row.locator)).map((row) => row.integrity);
  const complete = gaps.length === 0 && issue === null && integrity.every((result) => result === 'match');
  return { scope, candidate: candidate.locator, lineage, integrity, complete, unique: complete, gaps, issue };
}

test('durable record lookup links from the shared evidence guide', () => {
  assert.match(readGuide('context-output.md'), /## Durable record lookup\r?\n\r?\nSee \[the procedure\]\(durable-records\.md\)/u);
});

test('durable record search keeps two distinct active matches and reports partial coverage', () => {
  const hits = scopedRows(scope, rows)
    .filter(({ state, topic }) => state === 'active' && topic === 'lamp')
    .map(({ id, revision, locator }) => `${id}@${revision} ${locator}`);
  const receipt = { scope, hits, completeness: gaps.length ? 'partial' : 'complete', gaps };
  assert.deepEqual(receipt, {
    scope: { project: 'atrium', snapshot: 'handbook-3' },
    hits: ['L17@3 p1:1', 'L24@1 p1:3'],
    completeness: 'partial',
    gaps: ['page 2 truncated at page-1 bound', 'legacy.md unreadable'],
  });
});

test('durable record exact-ID lookup withholds uniqueness for either coverage gap', () => {
  for (const gap of gaps) {
    assert.deepEqual(lookup('L17', scope, rows, [gap]), {
      scope, candidate: 'p1:1', lineage: ['p1:1', 'p1:2'], integrity: ['match', 'match'],
      complete: false, unique: false, gaps: [gap], issue: null,
    });
  }
  assert.equal(lookup('L17', scope, rows, []).unique, true);
});

test('durable record exact-ID lookup flags broken lineage even with full coverage', () => {
  assert.deepEqual(lookup('V11', scope, rows, []), {
    scope, candidate: 'p1:6', lineage: ['p1:6'], integrity: ['match'],
    complete: false, unique: false, gaps: [], issue: 'predecessor unavailable or ambiguous',
  });
});

test('durable record exact-ID lookup refuses conflicting or unverified records', () => {
  const conflict = { ...rows[0], locator: 'p1:7' };
  assert.deepEqual(lookup('L17', scope, [...rows, conflict], []), {
    candidate: null, unique: false, issue: 'conflicting current records',
  });

  const mismatched = rows.map((row) => row.locator === 'p1:2' ? { ...row, integrity: 'mismatch' } : row);
  assert.deepEqual(lookup('L17', scope, mismatched, []), {
    scope, candidate: 'p1:1', lineage: ['p1:1', 'p1:2'], integrity: ['match', 'mismatch'],
    complete: false, unique: false, gaps: [], issue: null,
  });
});
