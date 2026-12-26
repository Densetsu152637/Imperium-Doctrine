import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const guide = 'skills/coding/performance.md';

function section(markdown, heading) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.replace(/^#+ /, '') === heading && line.startsWith('#'));
  assert.notEqual(start, -1, 'Missing section: ' + heading);
  const next = lines.findIndex((line, index) => index > start && /^#{1,6} /.test(line));
  return lines.slice(start + 1, next === -1 ? undefined : next).join('\n');
}

function expectTrace(markdown, checkpoints) {
  checkpoints.reduce((offset, checkpoint) => {
    const position = markdown.indexOf(checkpoint, offset);
    assert.notEqual(position, -1, 'Missing or out-of-order trace checkpoint: ' + checkpoint);
    return position + checkpoint.length;
  }, 0);
}

test('root and leaf reach application-cache guidance through the existing coding owner', () => {
  const entrance = read('AGENTS.md');
  assert.match(entrance, /\]\(workflows\/AGENTS\.root\.md\)/);
  assert.match(entrance, /\]\(workflows\/AGENTS\.leaf\.md\)/);
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(read('workflows/AGENTS.leaf.md'), /Changing or reviewing code[^\n]+doctrine:coding/);
  assert.match(read('skills/coding/SKILL.md'), /performance guide\]\(performance\.md\).*performance-sensitive workload/);
  assert.match(read(guide), /Load when:[^\n]*application cache/);
});

test('file-derived summaries reuse identical content and reject damaged or stale hits', () => {
  const steps = section(read(guide), 'File-derived results');
  expectTrace(steps, ['bounded chunks', 'process the same snapshot', 'Validate the entry', 'recompute', 'Publish only complete results']);
  expectTrace(steps, ['copy of the same bytes', 'same key and a verified hit']);
  expectTrace(steps, ['edit with the same path and length', 'miss']);
  expectTrace(steps, ['parser-version change', 'miss']);
  expectTrace(steps, ['truncated entry', 'miss and recompute', 'never serves the damaged result']);
});

test('Redis invalidation keeps a delayed fill and missed notification out of a later read', () => {
  const steps = section(read(guide), 'Redis-backed application caches');
  expectTrace(steps, ['same source transaction', 'Read the current generation', 'SET key value EX seconds']);
  expectTrace(steps, ['reader A pauses with revision 7', 'revision 8', 'A fills revision 7', 'only looks up revision 8']);
  expectTrace(steps, ['disconnect a subscriber', 'fresh revision still selects the current key', 'old key expires']);
  expectTrace(steps, ['source write fails', 'last committed generation']);
  expectTrace(steps, ['counter absent', 'increment and first expiry', 'cannot leave a counter without expiry']);
});

test('Swift overlaps one load and preserves the last successful write on replacement failure', () => {
  const steps = section(read(guide), 'Swift file-backed caches');
  expectTrace(steps, ['before the first suspension', 'share that task', 'clear the loading state']);
  expectTrace(steps, ['serial write queue', 'atomic replacement', 'publish the new in-memory snapshot']);
  expectTrace(steps, ['two first reads', 'one disk load', 'same verified snapshot']);
  expectTrace(steps, ['decode error', 'repair the file', 'a later call can load it']);
  expectTrace(steps, ['writer A and writer B', 'fail B before replacement', 'reopen the file', 'both still show A']);
});
