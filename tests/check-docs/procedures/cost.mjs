import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const guidePath = 'skills/dispatch/usage.md';
const section = (guide, title) => new RegExp(`^#+ ${title}\\r?\\n([\\s\\S]*?)(?=^#+ |(?![\\s\\S]))`, 'm')
  .exec(guide)?.[1] ?? '';
const rows = (text) => text.split(/\r?\n/).filter((line) => line.startsWith('| '))
  .slice(2).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

const tokenCount = (cell) => Number(cell.replaceAll(',', ''));

test('cost procedure: root can answer a scoped usage export, leaf returns requested local observations', () => {
  const entry = read('workflows/AGENTS.root.md');
  const route = /^\| Metrics and numeric budgets \| \[[^\]]+\]\(\.\.\/([^\)]+)\)/m.exec(entry);
  assert.equal(route?.[1], guidePath);
  const guide = read(route[1]);
  assert.match(guide, /Load when: [^\n]*usage exports/);
  assert.match(section(guide, 'Root timing and token report'), /\]\(#private-usage-export\)/);
  const leaf = read('workflows/AGENTS.leaf.md');
  assert.match(leaf, /Never open a file whose role-gate line[^\n]*usage-accounting/);
  assert.doesNotMatch(leaf, /\]\([^\n)]*dispatch\/usage\.md/);
  assert.match(guide, /^Role: root\./m);
  assert.match(guide, /Only the root reports overall totals; children give local metrics only when requested/);
});

test('cost procedure: session export follows latest snapshots, rejects unsupported filters and reviews the rendered output', () => {
  const guide = read(guidePath);
  const example = section(guide, 'Export example');
  const [first, second, duplicate, other] = rows(example);
  assert.equal(first[1], second[1]);
  assert.deepEqual(duplicate.slice(1), second.slice(1));
  assert.notEqual(other[2], second[2]);
  assert.ok(Number(first[4]) < Number(second[4]));
  assert.match(example, /one row for A at 10:30 with 900 tokens/);
  assert.match(example, /model filter is unavailable/);
  assert.match(example, /measured spend is unknown/);
  const procedure = section(guide, 'Private usage export');
  assert.match(procedure, /Check the rendered copy for session and project identifiers/);
  assert.match(procedure, /stop before any external handoff without separate authorization/);
});

test('cost procedure: a derived snapshot can continue only from a verified processed prefix', () => {
  const continuity = section(read(guidePath), 'Derived snapshots');
  assert.match(continuity, /same source identity, sufficient length and unchanged processed prefix/);
  assert.match(continuity, /replacement, truncation or unverifiable prefix.*invalidate/);
  assert.match(continuity, /resume at byte 240 when an authorized 310-byte source retains its identity and the first 240 bytes/);
  assert.match(continuity, /180-byte source is truncated/);
  assert.match(continuity, /different source at the same path with 310 bytes is a replacement/);
  assert.match(continuity, /If rebuilding exceeds the authorized scope, mark the derived result unavailable/);
});

test('cost procedure: a paid retry counts once and an unmatched bill remains unattributed', () => {
  const example = section(read(guidePath), 'Budget incident example');
  const [original, retry, duplicate, unmatched] = rows(example);
  assert.deepEqual(retry.slice(1), duplicate.slice(1));
  assert.notEqual(original[3], retry[3]);
  assert.equal(unmatched[1], 'unknown');
  const input = tokenCount(original[5]) + tokenCount(retry[5]);
  const cached = Number(original[6]) + Number(retry[6]);
  const output = Number(original[7]) + Number(retry[7]);
  const estimate = ((input - cached) * 2 + cached * 0.5 + output * 4) / 1_000_000;
  assert.equal(estimate, 0.00375);
  assert.match(example, /1,500 input tokens including 300 cached, and 300 output tokens/);
  assert.match(example, /USD 0\.00375 estimated/);
  assert.match(example, /400 input tokens remain unattributed/);
  assert.match(example, /measured spend is unknown/);
  assert.match(example, /admission or reservation missing.*leave the discrepancy open/);
});
