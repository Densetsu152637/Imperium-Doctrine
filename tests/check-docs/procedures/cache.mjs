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

test('root and leaf reach the cache guide for performance-sensitive coding work', () => {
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

test('Redis cache fills publish one string with an explicit expiry', () => {
  const steps = section(read(guide), 'Redis-backed application caches');
  assert.match(steps, /`SET key value EX seconds`/);
  expectTrace(steps, ['On a miss or malformed entry', 'authoritative value and generation together']);
  expectTrace(steps, ['Redis is unavailable', 'fall back to the source', 'surface a source error']);
});

test('Redis revision selection rules out the stale fill shown by an unversioned key', () => {
  const steps = section(read(guide), 'Redis-backed application caches');
  expectTrace(steps, ['same source transaction', 'Read the current generation', 'generation in the cache key']);
  expectTrace(steps, ['reader A pauses with revision 7', 'revision 8', 'A fills revision 7', 'only looks up revision 8']);
  expectTrace(steps, ['unversioned key', 'A repopulates it with revision 7', 'the next read serves revision 7']);
  expectTrace(steps, ['disconnect a subscriber', 'fresh revision still selects the current key', 'old key expires']);
  expectTrace(steps, ['source write fails', 'last committed generation']);
  expectTrace(steps, ['counter absent', 'increment and first expiry', 'cannot leave a counter without expiry']);
});

test('Swift shares one initial load and catches actor reentrancy in the late-registration control', () => {
  const steps = section(read(guide), 'Swift file-backed caches');
  expectTrace(steps, ['before the first suspension', 'share that task', 'clear the loading state']);
  expectTrace(steps, ['two first reads', 'one disk load', 'same verified snapshot']);
  expectTrace(steps, ['record ownership after suspension', 'second disk load']);
  expectTrace(steps, ['decode error', 'repair the file', 'a later call can load it']);
});

test('Swift retains A if replacement fails and adopts B before a queued write if acknowledgement is lost', () => {
  const steps = section(read(guide), 'Swift file-backed caches');
  expectTrace(steps, ['serial write queue', 'atomic replacement', 'publish the new in-memory snapshot']);
  expectTrace(steps, ['keep the write slot', 'verify the destination', 'Adopt verified B', 'release the slot']);
  expectTrace(steps, ['hold the queue', 'surface a recovery error']);
  expectTrace(steps, ['fail the replacement call for B', 'reopen the file', 'both still show A']);
  expectTrace(steps, ['drop the acknowledgement for B after replacement', 'C derives its candidate from B', 'no second replacement for B']);
  expectTrace(steps, ['destination fails verification', 'C stays blocked', 'driver receives a recovery error']);
});
