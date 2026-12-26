// Route and content contract for advisory handoffs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LINK_RE, linkRel, section } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const leaf = 'workflows/AGENTS.leaf.md';
const guide = 'skills/coding/writing.md';
const rows = section(read(leaf), 'Leaf index').lines.filter((l) => l.startsWith('|'));
const targets = (row) => [...row.matchAll(LINK_RE)].map((m) => `${linkRel(root, leaf, m[1])}#${m[1].split('#')[1] ?? ''}`);
const handoffRows = rows.filter((row) => row.includes('how-to handoff'));
const body = section(read(guide), 'Advisory handoffs').lines.join('\n');

test('a handoff request reaches the handoff guide from the index root and leaves share', () => {
  assert.equal(handoffRows.length, 1);
  assert.ok(targets(handoffRows[0]).includes(`${guide}#`), 'the handoff row links the writing guide');
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
});

test('nearby change and documentation requests keep their own routes', () => {
  const change = rows.find((row) => row.startsWith('| Changing or reviewing code'));
  assert.ok(change);
  assert.doesNotMatch(change, /how-to|writing\.md/);
  assert.match(section(read(guide), 'Prompt drafts').lines.join('\n'), /Keep direct implementation requests on the implementation route/);
  assert.match(body, /multi-step project procedure that someone else, or a later session, will carry out/);
  assert.ok(body.includes('A simple how-to question gets a direct answer; multi-component implementation planning, including planning-only work, stays with implementation planning; personal, business, medical, legal or financial advice stays with `doctrine:everyday-tasks`.'), 'exclusion sentence');
});

test('the guide rejects a handoff that omits a field or a stop, or performs a step', () => {
  assert.match(body, /Run none of its steps; change or send nothing/);
  for (const field of ['Inputs', 'Owner', 'Dependencies', 'Done']) assert.ok(body.includes(`- **${field}:**`), field);
  assert.match(body, /open decision with its decider/);
  assert.match(body, /stop point before every irreversible or outward step/);
  assert.match(body, /Reject the handoff if a step lacks an owner, input or done signal, a required stop is absent, or you performed a step/);
});
