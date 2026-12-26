import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { collectAnchors, LINK_RE, linkRel, section } from '../../../scripts/check-docs/markdown.mjs';

const repo = new URL('../../../', import.meta.url);
const languages = 'skills/coding/languages/README.md';
const godotScene = 'skills/coding/languages/godot-scene.md';
const blenderMotion = 'skills/media-analysis/blender-motion.md';
const video = 'skills/media-analysis/video.md';
const read = (path) => readFileSync(new URL(path, repo), 'utf8');
const selected = (path, heading) => {
  const found = section(read(path), heading);
  assert.ok(found, 'Missing section: ' + heading);
  return found.lines.join('\n');
};

function follow(path, content, label) {
  const href = Array.from(content.matchAll(LINK_RE)).find(([link]) => link.startsWith('[' + label + ']'))?.[1];
  assert.ok(href, 'Missing link: ' + label);
  const target = linkRel(fileURLToPath(repo), path, href);
  assert.ok(target, 'Unresolved link: ' + href);
  const destination = read(target);
  const anchor = href.split('#')[1];
  if (anchor) assert.ok(collectAnchors(destination).has(anchor), 'Unresolved anchor: ' + href);
  return target;
}

function table(path, heading) {
  return Object.fromEntries(selected(path, heading).split(/\r?\n/)
    .filter((line) => /^\| [A-Z0-9]/.test(line))
    .map((line) => {
      const [key, ...cells] = line.slice(1, -1).split('|').map((cell) => cell.trim());
      return [key, cells];
    }));
}

test('root and leaf can reach the Godot and supplied video timebase checks through their current owners', () => {
  const root = follow('AGENTS.md', read('AGENTS.md'), 'root workflow');
  const leaf = follow(root, selected(root, 'Owner index'), 'leaf index');
  assert.equal(follow('AGENTS.md', read('AGENTS.md'), 'leaf entrance'), leaf);
  const index = selected(leaf, 'Leaf index');
  assert.match(index, /Changing or reviewing code.*`doctrine:coding`/);
  assert.match(index, /supplied video timebase.*`doctrine:media-analysis`/);
  const coding = 'skills/coding/SKILL.md';
  assert.equal(follow(coding, selected(coding, 'Apply these rules'), 'language guide'), languages);
  assert.equal(follow(languages, selected(languages, 'Index'), 'Godot scene contracts'), godotScene);
  const media = 'skills/media-analysis/SKILL.md';
  assert.equal(follow(media, read(media), 'Video'), video);
  assert.equal(follow(video, selected(video, 'Inputs and coverage plan'), 'Check supplied Blender motion evidence'), blenderMotion);
});

test('the bounded video timebase entry routes accompanying Blender samples and preserves clock-only review', () => {
  const media = 'skills/media-analysis/SKILL.md';
  const bounded = read(media).split(/\r?\n/).find((line) => line.startsWith('For bounded review of'));
  assert.ok(bounded, 'Missing the bounded supplied-record entry');
  assert.match(bounded, /supplied video timebase record.*\[Video\]\(video\.md#prepare-the-editable-timeline\)/);
  assert.equal(follow(media, bounded, 'Video'), video);

  const timeline = selected(video, 'Prepare the editable timeline');
  const rigSamples = timeline.split(/\r?\n/).find((line) => line.startsWith('When a supplied video timebase comes with'));
  assert.ok(rigSamples, 'Missing the conditional cue within the bounded timeline section');
  assert.match(rigSamples, /time-coded Blender rig or animation samples,.*\(blender-motion\.md#check-supplied-blender-motion-evidence\)/);
  assert.equal(follow(video, rigSamples, 'check the supplied Blender motion evidence'), blenderMotion);
  assert.match(rigSamples, /Keep playback unverified until observed/);

  const clockOnly = timeline.split(/\r?\n/).find((line) => line.startsWith('For a standalone timebase record'));
  assert.ok(clockOnly, 'Missing the clock-only case');
  assert.match(clockOnly, /Convert the supplied interval to elapsed time/);
  assert.doesNotMatch(clockOnly, /\b(?:Blender|rigs?|playback)\b/i);
});

test('ArkTS hosted check selection reaches the maintained language guide', () => {
  const row = selected(languages, 'Index').split('\n').find((line) => line.startsWith('| ArkTS (hosted check selection) |'));
  assert.ok(row);
  assert.match(row, /\(typescript-javascript\.md#affected-angular-and-arkts-checks\)/);
  assert.equal(follow(languages, row, 'typescript-javascript.md'), 'skills/coding/languages/typescript-javascript.md');
});

test('scene example separates an active signal from detached and re-entered receivers', () => {
  const guide = selected(godotScene, 'Godot scene contracts');
  assert.match(guide, /get_node_or_null/);
  assert.match(guide, /is_connected/);
  assert.match(guide, /is_instance_valid.*is_queued_for_deletion.*is_inside_tree/);
  assert.match(guide, /Engine\.get_version_info/);
  assert.match(guide, /unverified/);
  const rows = table(godotScene, 'Example Godot scene fixture');
  const active = ['1', '1', '1'];
  assert.deepEqual(rows['Initial attachment'], active);
  assert.deepEqual(rows.Detachment, ['0', '0', '0']);
  assert.deepEqual(rows.Reattachment, active);
  assert.deepEqual(rows['Stale completion'], ['1', '0', '0']);
  assert.deepEqual(rows['Duplicate connection'], ['2', '2', '2']);
  assert.deepEqual(rows['Missed disconnect'], ['1', '1', '0']);
});

test('two scene instances expose a leaked mutable resource', () => {
  const rows = table(godotScene, 'Example Godot scene fixture');
  assert.deepEqual(rows['Scene-local cooldown'], ['7', '3']);
  assert.deepEqual(rows['Shared mutable cooldown'], ['7', '7']);
  assert.match(selected(godotScene, 'Godot scene contracts'), /resource_local_to_scene/);
});

function point(cell) {
  return JSON.parse(cell);
}

test('Blender example independently checks the target axis permutation and contact tolerances', () => {
  const rows = table(blenderMotion, 'Example planted-foot records');
  const [, referenceTarget] = rows['Frame 40 reference'];
  const [referenceSide, , referenceForward] = point(referenceTarget);
  for (const label of ['Frame 41 stable', 'Frame 41 sliding', 'Frame 41 penetration']) {
    const [source, target, heightResult, driftResult] = rows[label];
    const [x, y, z] = point(source);
    assert.deepEqual(point(target), [x, z, -y], label);
    const [side, height, forward] = point(target);
    assert.equal(heightResult, Math.abs(height) <= 0.01 ? 'pass' : 'fail', label);
    const drift = Math.hypot(side - referenceSide, forward - referenceForward);
    assert.equal(driftResult, drift <= 0.01 ? 'pass' : 'fail', label);
  }
});

test('matching keyframe data cannot fill a missing evaluated blend sample', () => {
  const rows = table(blenderMotion, 'Example planted-foot records');
  assert.deepEqual(rows['Frame 41 unevaluated blend'], ['[1.003, -0.254, 0.002]', 'missing', 'unverified', 'unverified']);
  const guide = selected(blenderMotion, 'Check supplied Blender motion evidence');
  assert.match(guide, /schema.*version/);
  assert.match(guide, /matrix_world.*pose_bone\.matrix/);
  assert.match(guide, /evaluated.*blend/);
  assert.match(guide, /unverified/);
});
