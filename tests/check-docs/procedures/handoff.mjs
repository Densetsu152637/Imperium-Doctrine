import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const writing = read('skills/coding/writing.md');
const handoffs = read('skills/coding/host-handoffs.md');
const pointer = /use \[host handoffs\]\(host-handoffs\.md\)/;

test('the writing guide and the root entrance lead to the handoff procedure', () => {
  assert.match(writing, pointer);
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners:.*\(AGENTS\.leaf\.md#leaf-index\)/);
});

test('the handoff procedure leaves dispatched briefs and adapter comparison to their owners', () => {
  assert.match(handoffs, /A dispatched agent takes its brief, and hosts with adapters use \[host comparison\]/);
  assert.match(handoffs, /that cannot load AGENTS\.md or read the project files/);
  assert.match(handoffs, /A host that loads AGENTS\.md and can read files and run commands uses the \[generic fallback\]/);
});

test('the handoff check rejects unrated operations, outside dependencies, overruns, missing parts and leaks', () => {
  assert.match(handoffs, /\`unverified\` \(anything else, including a vendor claim/);
  assert.match(handoffs, /It fails if a step needs something outside the block or an operation without a \`supported\` rating or a fallback, if it is over the limit, if any part listed in step 4 is missing, or if it contains a secret, a personal path or content not approved for that destination/);
  assert.match(handoffs, /never cut text silently/);
});
