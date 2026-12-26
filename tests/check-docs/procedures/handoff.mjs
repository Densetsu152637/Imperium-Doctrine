import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const leaf = read('workflows/AGENTS.leaf.md');
const writing = read('skills/coding/writing.md');
const handoffs = read('skills/coding/host-handoffs.md');
const pointer = /use \[host handoffs\]\(host-handoffs\.md\)/;

const rows = (index) => index.split('\n').filter((line) => line.startsWith('| '));
const linksWriting = (row) => row.includes('(../skills/coding/writing.md)');

// The trigger cell that an ordinary request is matched against, then the guide the row loads.
function reaches(index, words) {
  return rows(index).filter((row) => words.test(row.split('|')[1])).some(linksWriting);
}

test('a host handoff request reaches the writing guide and nearby requests do not', () => {
  assert.equal(reaches(leaf, /\bhost handoffs\b/), true);
  assert.match(writing, pointer);
  assert.equal(reaches(leaf, /Handoff gate|assigned worktree/), false);
  assert.equal(reaches(leaf, /Host tool names/), false);
  assert.equal(reaches(leaf.replace('; host handoffs', ''), /\bhost handoffs\b/), false);
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners:.*\(AGENTS\.leaf\.md#leaf-index\)/);
});

test('the handoff procedure leaves dispatched briefs and adapter comparison to their owners', () => {
  assert.match(handoffs, /A dispatched agent takes its brief, and hosts with adapters use \[host comparison\]/);
});

test('the handoff check rejects unrated operations, outside dependencies and overruns', () => {
  assert.match(handoffs, /\`unverified\` \(anything else, including a vendor claim/);
  assert.match(handoffs, /It fails if a step needs something outside the block or an operation without a \`supported\` rating or a fallback, or if it is over the limit/);
  assert.match(handoffs, /never cut text silently/);
});
