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
  const route = /^\| Metrics and numeric budgets[^|\n]* \| \[[^\]]+\]\(\.\.\/([^\)]+)\)/m.exec(entry);
  assert.equal(route?.[1], guidePath);
  const guide = read(route[1]);
  assert.match(guide, /Load when: [^\n]*usage exports/);
  assert.match(section(guide, 'Root timing and token report'), /\]\(#private-usage-export\)/);
  const leaf = read('workflows/AGENTS.leaf.md');
  assert.match(leaf, /\bNever open (?:a file whose role-gate line[^\r\n]*? says `root`|files marked `Role: root` after H1),/);
  assert.match(leaf, /\bRoot(?:-role)? files include [^\r\n]*\busage-accounting guides\b/);
  assert.doesNotMatch(leaf, /\]\([^\n)]*dispatch\/usage\.md/);
  assert.match(guide, /^Role: root\./m);
  assert.match(guide, /Only the root reports overall totals; children give local metrics only when requested/);
});

test('cost procedure: same-source sessions and breakdowns keep separate counters and matching spend', () => {
  const guide = read(guidePath);
  const procedure = section(guide, 'Private usage export');
  assert.match(procedure, /source, scope type and entity ID, and the source-defined counter dimensions/);
  assert.match(procedure, /total and its breakdown overlap.*without summing them/);
  assert.match(procedure, /subtract comparable snapshots for the same series at the period boundaries/);
  assert.match(procedure, /spend only when it covers the exported population and period/);
  assert.match(procedure, /Keep conflicting values at that checkpoint unresolved/);

  const example = section(guide, 'Export example');
  const [prior, latest, replay, modelA, modelB, other] = rows(example);
  assert.deepEqual(latest.slice(1), replay.slice(1));
  assert.equal(prior[1], latest[1]);
  assert.notEqual(latest[1], other[1]);
  assert.equal(modelA[1], latest[1]);
  assert.equal(modelB[1], latest[1]);
  assert.notEqual(modelA[2], modelB[2]);
  assert.equal(Number(modelA[4]) + Number(modelB[4]), Number(latest[4]));
  assert.equal(Number(latest[4]) - Number(prior[4]), 300);
  assert.match(example, /retain A's 900 tokens once and B's 200 tokens/);
  assert.match(example, /Adding them to A's total would count the same tokens again/);
  assert.match(example, /whole-session row through 10:30 has USD 1\.20 measured spend/);
  assert.match(example, /sample-a-only export has 650 tokens with unknown spend/);
  assert.match(example, /B's model filter is unavailable/);
  assert.match(example, /300 tokens from 10:00 to 10:30, with unknown period spend/);
  assert.match(example, /model-filtered period quantity is unknown/);
  assert.match(example, /910 instead of 900, flag A's total at that checkpoint as unresolved and keep B's result/);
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

test('cost procedure: a distinct paid retry counts once and a missing rate leaves the estimate unknown', () => {
  const guide = read(guidePath);
  const procedure = section(guide, 'Reconcile application budget events');
  assert.match(procedure, /A duplicate delivery of the same billing record counts once\./);
  assert.match(procedure, /If a required rate or quantity is missing, keep known token counts visible and mark the corresponding amount unknown\./);
  assert.match(procedure, /conflicting values.*unresolved and exclude them from the attributed subtotal/);
  const example = section(guide, 'Budget incident example');
  const [original, retry, replay, unpriced, unmatched] = rows(example);
  assert.deepEqual(retry.slice(1), replay.slice(1));
  assert.notEqual(original[3], retry[3]);
  assert.equal(unmatched[1], 'unknown');
  const input = tokenCount(original[5]) + tokenCount(retry[5]);
  const cached = Number(original[6]) + Number(retry[6]);
  const output = Number(original[7]) + Number(retry[7]);
  const estimate = ((input - cached) * 2 + cached * 0.5 + output * 4) / 1_000_000;
  assert.equal(estimate, 0.00375);
  assert.match(example, /1,500 input tokens including 300 cached, and 300 output tokens/);
  assert.match(example, /USD 0\.00375 estimated/);
  assert.deepEqual(unpriced.slice(4), ['sample-b', '400', '0', '60']);
  assert.match(example, /sample-b.*ordinary input rate is 3 and the output rate is missing/);
  assert.match(example, /B contributes 400 input and 60 output tokens\. Its estimate is unknown/);
  assert.match(example, /400 input tokens remain unattributed/);
  assert.match(example, /Measured spend is unknown throughout/);
  assert.match(example, /different quantity for bill-2, mark bill-2 unresolved and exclude it/);
});

test('cost procedure: an application approval and operational controls have distinct provenance', () => {
  const guide = read(guidePath);
  const procedure = section(guide, 'Reconcile application budget events');
  assert.match(procedure, /approval, scope and permitted route or fallback from the existing application owner's supplied records/);
  assert.match(procedure, /user limits and headroom\]\(budgets\.md\) separately/);
  assert.match(procedure, /reservation does not establish application approval/);
  assert.match(procedure, /trigger and requested route to queue admission, reservation and each dispatched attempt/);

  const example = section(guide, 'Budget incident example');
  const [original, retry] = rows(example);
  const controls = rows(example.split('The supplied control records')[1]);
  const [originalControl, retryControl, , unapprovedControl] = controls;
  assert.deepEqual(original.slice(1, 3), originalControl.slice(0, 2));
  assert.deepEqual(retry.slice(1, 3), retryControl.slice(0, 2));
  assert.deepEqual(retryControl.slice(2), ['approval-a', 'trigger-a', 'admit-2', 'reserve-2']);
  assert.deepEqual(unapprovedControl.slice(2), ['missing', 'trigger-c', 'admit-4', 'reserve-4']);
  assert.match(example, /Record the missing approval as an unresolved discrepancy and keep its existing reservation visible/);
  assert.match(example, /lacks admit-2 or reserve-2, preserve the observed retry record but leave the admission or reservation discrepancy open/);
});

test('cost procedure: a retry with a valid billing ID still needs an approved model', () => {
  const guide = read(guidePath);
  const procedure = section(guide, 'Reconcile application budget events');
  assert.match(procedure, /Compare the observed model on each attempt with the route or fallback authorized for that attempt/);
  assert.match(procedure, /unknown or outside that approval, retain the observed charge and flag an unresolved route discrepancy/);
  assert.match(procedure, /Close a discrepancy only when each billed record maps to an approved attempt with evidence that its observed model was permitted/);

  const example = section(guide, 'Budget incident example');
  const [, retry] = rows(example);
  assert.deepEqual(retry.slice(1, 5), ['A', '2', 'bill-2', 'sample-a']);
  assert.match(example, /approvals for sample-a on request A and sample-b on request B/);
  assert.match(example, /A's retry instead shows sample-b on bill-2 without an approved fallback, keep the observed charge and leave the route discrepancy open/);
  assert.match(example, /If A's approval permits sample-b for that retry and the fallback conditions are documented as met, the route check passes/);
});
