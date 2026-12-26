import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LINK_RE, linkRel, roleOf, section, stripCode } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const leaf = 'workflows/AGENTS.leaf.md';
const skill = 'skills/asset-design/SKILL.md';
const guide = 'skills/asset-design/motion-and-sound.md';

function owners(index, cue) {
  const rows = (section(index, 'Leaf index')?.lines ?? [])
    .filter((line) => line.startsWith('| '))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .filter(([trigger]) => trigger.includes(cue));
  return rows.length === 1 ? rows[0][1].match(/doctrine:[a-z-]+/g) ?? [] : [];
}

function motionGuide(index, entry) {
  if (owners(index, 'animation, video, sound').join() !== 'doctrine:asset-design') return null;
  const row = entry.split('\n').find((line) => line.startsWith('- [Animation, video and sound]'));
  if (!row) return null;
  const [target] = stripCode(row).flatMap((line) => [...line.matchAll(LINK_RE)].map(([, url]) => linkRel(root, skill, url)));
  return target ?? null;
}

test('MOTION: a request to make a narrated animation reaches the guide', () => {
  assert.equal(motionGuide(read(leaf), read(skill)), guide);
  assert.equal(roleOf(read(guide)), 'shared');
  assert.match(read(skill).split('---')[1], /animation, edited video, voiceover or sound/);
});

test('MOTION: a lost row cue or guide link breaks the route', () => {
  const index = read(leaf);
  const entry = read(skill);
  assert.equal(motionGuide(index.replace('animation, video, sound', ''), entry), null);
  assert.equal(motionGuide(index, entry.replace('(motion-and-sound.md)', '')), null);
});

test('MOTION: inspecting media, a timebase record and UI motion review keep their owners', () => {
  const index = read(leaf);
  assert.deepEqual(owners(index, 'Actual images, audio or video'), ['doctrine:media-analysis']);
  assert.deepEqual(owners(index, 'supplied video timebase'), ['doctrine:media-analysis']);
  assert.deepEqual(owners(index, 'UI implementation, tweak or review'), ['doctrine:user-journeys']);
  const still = read(skill).split('\n').find((line) => line.startsWith('- [2D assets]'));
  assert.doesNotMatch(still, /motion-and-sound/);
});

test('MOTION: the guide keeps every required check and its existing inspection owners', () => {
  const text = read(guide);
  const checks = ['Reopen', 'Decode', 'Streams and orientation', 'Decoded duration', 'Channels and levels', 'Timing, cues and captions', 'Actual presentation'];
  for (const name of checks) assert.ok(text.includes(`- **${name}:**`), name);
  for (const owner of ['video.md#verify-the-editable-export-and-rendition', 'audio.md#digestion-and-repair-loop', 'video.md#prepare-the-editable-timeline']) {
    assert.ok(text.includes(`../media-analysis/${owner}`), owner);
  }
});
