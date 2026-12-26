import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file) => readFileSync(new URL('../../../' + file, import.meta.url), 'utf8');
const guide = read('skills/media-analysis/video.md');
const section = (heading) => guide.split('### ' + heading + '\n')[1]?.split(/\n#{2,3} /)[0] ?? '';

test('root and leaf reach the video owner for supplied media and preserve the text-only boundary', () => {
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(read('workflows/AGENTS.leaf.md'), /\| Actual images, audio or video \| .*media-analysis/);
  assert.match(read('skills/media-analysis/SKILL.md'), /\[Video\]\(video\.md\)/);
  assert.match(guide, /supplied footage in an existing editor/);
  assert.match(guide, /transcripts, captions, or frame descriptions do not .* establish direct media coverage/);
});

test('timeline case checks source bounds, intentional cuts, and permission before editing', () => {
  const timeline = section('Prepare the editable timeline');
  assert.match(timeline, /approval reference for the intended use and audience[\s\S]+Hold an asset whose permission is missing/);
  assert.match(timeline, /presentation timestamps for variable-rate sources/);
  assert.match(timeline, /gaps or overlaps as intentional only when the edit calls for them/);
  const example = section('Example timeline review');
  assert.match(example, /25 fps, 1920 × 1080, 75 frames \(3 s\)/);
  assert.match(example, /\| Gate \| A2 \| 50 fps \| \[50, 150\) \| 1× \| \[0, 50\) \|/);
  assert.match(example, /\| Path \| B4 \| 25 fps \| \[20, 70\) \| 2× \| \[50, 75\) \|/);
  assert.match(example, /Gate ending at frame 151 exceeds its source bounds by one frame/);
  assert.match(example, /Starting Path at 51 leaves frame 50 empty/);
  assert.match(example, /starting at 49 overlaps Gate at frame 49/);
  assert.match(example, /A substitute with no recorded permission stays out even if the frames match/);
});

test('retimed captions preserve source cues and distinguish planned frames from rendered evidence', () => {
  assert.match(section('Prepare the editable timeline'), /Retain original cue times and timescale[\s\S]+cut, speed change and offset/);
  const example = section('Example timeline review');
  assert.match(example, /source cue \[1000, 1800\) ms maps to \[2100, 2500\) ms/);
  assert.match(example, /frames \[53, 63\)/);
  assert.match(example, /52 clear, 53 visible, 62 visible and 63 clear/);
  assert.match(example, /cue still visible at 63 fails.*Render and playback remain unverified/);
});

test('style and batch edit checks keep source evidence and recover a partial edit', () => {
  const timeline = section('Prepare the editable timeline');
  assert.match(timeline, /timestamped reference shots[\s\S]+shot lengths, framing, representative color and light, overlays and transitions/);
  assert.match(timeline, /graph relationships/);
  assert.match(timeline, /preserve a recoverable project revision[\s\S]+overlay bounds and asset identities/);
  assert.match(timeline, /restore the saved revision and reopen it[\s\S]+mark the timeline unresolved/);
});

test('capture case retains the disconnect gap and records observed demo transitions', () => {
  const capture = section('Check capture coverage');
  assert.match(capture, /confirm the exact surface and tracks before start/);
  assert.match(capture, /record the actual start, stop[\s\S]+completion/);
  assert.match(capture, /rehearse the verified journey[\s\S]+timed actions and resulting states/);
  assert.match(capture, /\[0, 8\) s and \[11, 20\) s leaves \[8, 11\) s unverified/);
});

test('export checks separate editable relink, render evidence and observed player seeking', () => {
  const output = section('Verify the editable export and rendition');
  assert.match(output, /Reopen the native project or supported interchange export[\s\S]+asset identity[\s\S]+relative order/);
  assert.match(output, /Compare the rendered duration, dimensions and relevant tracks/);
  assert.match(output, /rendered boundary frames[\s\S]+viewport[\s\S]+grade, framing and cadence/);
  assert.match(output, /manifest availability, start of playback and successful seeking separately/);
  assert.match(output, /audience context and expiry observed within scope with the approval record/);
  assert.match(output, /manifest opens while the intended player is inaccessible, leave playback and seeking unverified/);
});
