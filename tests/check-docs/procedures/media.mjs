import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file) => readFileSync(new URL('../../../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const skill = read('skills/media-analysis/SKILL.md');
const guide = read('skills/media-analysis/video.md');
const section = (heading) => guide.split('### ' + heading + '\n')[1]?.split(/\n#{2,3} /)[0] ?? '';
const example = section('Example timeline review');

const sequenceTimebase = () => {
  const header = /sequence at (\d+) fps, \d+ × \d+, (\d+) frames \((\d+(?:\.\d+)?) s\)/.exec(example);
  assert.ok(header, 'The example must declare its sequence rate, frame count and duration');
  const [fps, frames, seconds] = header.slice(1).map(Number);
  assert.ok(fps > 0 && frames > 0);
  assert.equal(frames / fps, seconds, 'The declared frame count and rate must agree with the sequence duration');
  return { fps, frames };
};

const cells = (table, label) => {
  const row = table.split('\n').find((line) => line.startsWith('| ' + label + ' |'));
  assert.ok(row, 'Missing example row ' + label);
  return row.split('|').slice(2, -1).map((field) => field.trim());
};

const interval = (field) => {
  const match = /^\[(\d+), (\d+)\)$/.exec(field);
  assert.ok(match, 'Expected a half-open interval: ' + field);
  return [Number(match[1]), Number(match[2])];
};

test('actual media reaches the video guide from both roles and manifest review keeps the general ceiling', () => {
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(read('workflows/AGENTS.leaf.md'), /\| Actual images, audio or video .* \|.*media-analysis|\| Actual images, audio or video \|.*media-analysis/);
  assert.match(skill, /\[Video\]\(video\.md\): moving-image content/);
  assert.match(skill, /For bounded review of a supplied video edit or caption manifest or a supplied video timebase record, load \[Video\]\(video\.md#prepare-the-editable-timeline\)/);
  assert.match(skill, /Keep the general capability ceiling\. Apply the inspection workflow only when inspecting actual media/);
  assert.match(skill, /a transcript-only summary uses the general ceiling and supplies no direct media coverage/);
  assert.ok(section('Prepare the editable timeline'));
  assert.match(guide, /Leave decoding, rendition, capture and playback criteria unverified until directly observed/);
});

test('standalone timebase review checks the supplied units and origin without footage or a manifest', () => {
  assert.match(skill, /or a supplied video timebase record, load \[Video\]\(video\.md#prepare-the-editable-timeline\)/);
  const timeline = section('Prepare the editable timeline');
  const record = /timebase of (\d+)\/(\d+) s per tick, an origin of (\d+) ticks and timestamp range (\[\d+, \d+\)) ticks/.exec(timeline);
  assert.ok(record, 'A standalone example must supply a rate, origin and timestamp range');
  const [, numerator, denominator, origin, range] = record;
  const relative = interval(range).map((tick) => (tick - Number(origin)) * Number(numerator) * 1000 / Number(denominator));
  assert.deepEqual(relative, [0, 200]);
  assert.match(timeline, /\[0, 200\) ms/);
  assert.match(timeline, /Without the origin, the span is still 200 ms and its placement stays unverified/);
  assert.match(timeline, /The record contains only clock metadata/);
});

test('source bounds and durations cover a continuous cut, while the revised asset lacks approval', () => {
  const { fps, frames } = sequenceTimebase();
  const [gateId, gateRate, gateSource, gateSpeed, gateOutput] = cells(example, 'Gate');
  const [pathId, pathRate, pathSource, pathSpeed, pathOutput] = cells(example, 'Path');
  const [gateIn, gateOut] = interval(gateSource);
  const [pathIn, pathOut] = interval(pathSource);
  const [gateStart, cut] = interval(gateOutput);
  const [pathStart, pathEnd] = interval(pathOutput);
  const available = /Gate has (\d+) source frames and Path has (\d+)/.exec(example);
  const approval = /The review approval lists revisions (\w+) and (\w+)/.exec(example);
  assert.ok(available && approval, 'The example needs source bounds and approval records');
  assert.deepEqual(approval.slice(1), [gateId, pathId]);
  assert.ok(gateOut <= Number(available[1]) && pathOut <= Number(available[2]));
  assert.equal(gateOut - gateIn, (cut - gateStart) * parseInt(gateRate, 10) * parseInt(gateSpeed, 10) / fps);
  assert.equal(pathOut - pathIn, (pathEnd - pathStart) * parseInt(pathRate, 10) * parseInt(pathSpeed, 10) / fps);
  assert.equal(cut, pathStart);
  assert.equal(pathEnd - gateStart, frames);
  assert.match(example, /ending at frame 151 exceeds its source bounds by one frame/);
  assert.match(example, /Starting Path at 51 leaves frame 50 empty and starting at 49 overlaps Gate at frame 49/);
  const substitute = /Substitute Path revision (\w+) while keeping its ranges the same/.exec(example);
  assert.ok(substitute, 'The example must actually substitute an asset');
  assert.ok(!approval.slice(1).includes(substitute[1]));
  assert.match(example, /B5 is absent from the approval, so hold it before editing\.$/m);
  assert.match(section('Prepare the editable timeline'), /Hold an asset whose permission is missing or does not cover the requested use/);
});

test('a retimed cue maps to frame starts strictly before its end', () => {
  const [, sourceRate, sourceFrames, speed, timelineFrames] = cells(example, 'Path');
  const [sourceIn] = interval(sourceFrames);
  const [timelineIn] = interval(timelineFrames);
  const times = /source cue (\[\d+, \d+\)) ms maps to (\[\d+, \d+\)) ms/.exec(example);
  assert.ok(times, 'Source and mapped cue times are both needed');
  const sourceZero = sourceIn * 1000 / parseInt(sourceRate, 10);
  const frameMilliseconds = 1000 / sequenceTimebase().fps;
  const sequenceZero = timelineIn * frameMilliseconds;
  const mapped = interval(times[1]).map((time) => sequenceZero + (time - sourceZero) / parseInt(speed, 10));
  assert.deepEqual(mapped, interval(times[2]));
  assert.deepEqual(mapped, [2100, 2500]);
  assert.match(example, /With a cue active on frames whose start time is within that range, it occupies frames (\[\d+, \d+\))/);
  const active = [52, 53, 62, 63].map((frame) => frameMilliseconds * frame >= mapped[0] && frameMilliseconds * frame < mapped[1]);
  assert.deepEqual(active, [false, true, true, false]);
  assert.match(example, /frames \[53, 63\).*52 clear, 53 visible, 62 visible and 63 clear/);
  assert.match(example, /cue still visible at 63 fails.*Render and playback remain unverified/);
  const second = /a second cue at (\[\d+, \d+\)) ms, the sequence interval is (\[\d+, \d+\)) ms/.exec(example);
  assert.ok(second, 'The second cue must distinguish nearest from frame-start inclusion');
  const secondMapped = interval(second[1]).map((time) => sequenceZero + (time - sourceZero) / parseInt(speed, 10));
  assert.deepEqual(secondMapped, interval(second[2]));
  assert.deepEqual(secondMapped.map((time) => Math.ceil(time / frameMilliseconds)), [53, 63]);
  assert.deepEqual(secondMapped.map((time) => Math.round(time / frameMilliseconds)), [52, 62]);
});

test('style measurement and partial edit recovery remain grounded in the original footage and revision', () => {
  const timeline = section('Prepare the editable timeline');
  assert.match(timeline, /timestamped reference shots[\s\S]+shot lengths, framing, representative color and light, overlays and transitions/);
  assert.match(timeline, /graph relationships/);
  assert.match(timeline, /preserve a recoverable project revision[\s\S]+overlay bounds and asset identities/);
  assert.match(timeline, /restore the saved revision and reopen it[\s\S]+mark the timeline unresolved/);
});

test('rebased capture intervals leave a session gap and require a confirmed resumed feed', () => {
  const capture = section('Check capture coverage');
  assert.match(capture, /each segment and required track.*confirmed source identity.*observed artifact timestamp range.*expected session interval/);
  assert.match(capture, /Leave affected intervals unverified when the clock mapping, required track or resumed source cannot be confirmed/);
  const [initialFeed, firstArtifact, firstSession] = cells(capture, 'Start');
  const [resumedFeed, resumedArtifact, resumedSession] = cells(capture, 'Resume');
  assert.equal(initialFeed, resumedFeed);
  assert.equal(interval(firstArtifact)[1], interval(resumedArtifact)[0]);
  assert.deepEqual(interval(resumedSession).map((time, boundary) => time - interval(resumedArtifact)[boundary]), [3, 3]);
  assert.deepEqual([interval(firstSession)[1], interval(resumedSession)[0]], [8, 11]);
  assert.match(capture, /If Resume is Feed B, or its identity is unknown, \[11, 20\) s also remains unverified for Feed A/);
  assert.match(capture, /rehearse the verified journey[\s\S]+timed actions and resulting states/);
});

test('editable-export records expose a moved clip, shifted overlay, and missing overlay', () => {
  const output = section('Verify the editable export and rendition');
  assert.match(output, /Reopen the native project or supported interchange export/);
  assert.match(output, /track assignments, retimes, framing, editable captions and overlays/);
  assert.match(output, /Mark editable export failed[\s\S]+hold editable handoff/);
  const original = cells(example, 'Edit manifest');
  assert.deepEqual(cells(example, 'Matching reopen'), original);
  const [track, crop, overlay] = cells(example, 'Changed reopen');
  assert.notEqual(track, original[0]);
  assert.equal(crop, original[1]);
  assert.deepEqual(interval(overlay.split('V2, ')[1]), interval(original[2].split('V2, ')[1]).map((frame) => frame + 1));
  assert.deepEqual(cells(example, 'Dropped overlay'), [...original.slice(0, 2), 'absent']);
  assert.match(example, /changed record fails on Path's track and the overlay's one-frame shift; the dropped overlay fails/);
  assert.match(example, /An actual editable export verdict needs a reopened artifact/);
});

test('render and intended-client seeking retain distinct acceptance evidence', () => {
  const output = section('Verify the editable export and rendition');
  assert.match(output, /Compare the rendered duration, dimensions and relevant tracks/);
  assert.match(output, /rendered boundary frames[\s\S]+viewport[\s\S]+grade, framing and cadence/);
  assert.match(output, /manifest availability, start of playback and successful seeking separately/);
  assert.match(output, /audience context and expiry observed within scope with the approval record/);
  assert.match(output, /manifest opens while the intended player is inaccessible, leave playback and seeking unverified/);
});
