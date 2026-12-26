import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runWorkflow } from '../../../scripts/orchestrations/trace.mjs';

const source = readFileSync(new URL('../../../workflows/inspect-media.js', import.meta.url), 'utf8');
const revision = 'r1';
const path = 'preview.mp4';
const range = '0-30';
const locator = path + ' ' + range;
const probe = 'fixture-parser inventory #17';
const unit = { path, kind: 'video', range };
const unknown = { path, kind: 'video' };
const visualOnly = { revision, audioStreamCount: 0, probe };
const trackless = { ...unknown, visualOnly };
const visionOnly = { vision: true, audio: false };
const audiovisual = { vision: true, audio: true };
const resultItem = { verdict: 'pass', locator, severity: 'none', evidence: 'Motion is smooth.', correction: '' };
const coverage = { inspected: ['u1'], notInspected: [], complete: true };
const uncovered = { inspected: [], notInspected: ['u1'], complete: false };

function selection(units = [unit], selectedRevision = revision) {
  return { revision: selectedRevision, units, notes: [] };
}

function inspected(location = locator, fields = {}) {
  return {
    items: [{ ...resultItem, locator: location, ...fields }],
    inspected: [location],
    notInspected: [],
  };
}

async function replay({ args = {}, replies = {}, tier = 2 } = {}) {
  const responses = { select: selection(), 'inspect:1': inspected(), ...replies };
  const prompts = new Map();
  const run = await runWorkflow({
    source,
    args: { artifacts: [trackless], acceptance: 'Motion is smooth.', revision, capabilities: visionOnly, ...args, tier },
    tier,
    fixture: { agents: responses },
    dispatch: (prompt, { label }) => {
      prompts.set(label, prompt);
      assert.ok(Object.hasOwn(responses, label), 'unexpected dispatch: ' + label);
      return responses[label];
    },
  });
  assert.equal(run.error, null, run.error ?? '');
  assert.deepEqual(run.missing, []);
  return { result: run.result, prompts };
}

test('inspect-media: verified trackless video reaches a vision-only inspector and keeps probe evidence', async () => {
  const { result, prompts } = await replay();
  assert.deepEqual([...prompts.keys()], ['select', 'inspect:1']);
  assert.equal(result.revision, revision);
  assert.deepEqual(result.coverage, coverage);
  assert.equal(result.verified, true);
  assert.equal(result.transcriptOnly, false);
  assert.equal(result.items[0].verdict, 'pass');
  assert.match(result.items[0].evidence, /Motion is smooth.*fixture-parser inventory #17/);
  assert.doesNotMatch(prompts.get('select'), /visualOnly|fixture-parser/);
});

test('inspect-media: both tier-three reviewers get the exact visual scope and revision', async () => {
  const { result, prompts } = await replay({
    tier: 3,
    replies: { 'verify:1': { verdicts: [{ id: 'i1', verdict: 'pass', evidence: 'Motion is smooth.' }] } },
  });
  assert.deepEqual([...prompts.keys()], ['select', 'inspect:1', 'verify:1']);
  for (const label of ['inspect:1', 'verify:1']) {
    const prompt = prompts.get(label);
    assert.match(prompt, /At revision .*r1.* inspect only video frames in .*preview\.mp4 0-30/);
    assert.match(prompt, /Return unable for any requirement that needs audio/);
  }
  assert.equal(result.verified, true);
  assert.equal(result.items[0].verdict, 'pass');
});

test('inspect-media: corroborated or caller-only revision can bind a trackless video', async () => {
  const selected = await replay({ args: { revision: '' } });
  const caller = await replay({ replies: { select: selection([unit], null) } });
  for (const { result } of [selected, caller]) {
    assert.equal(result.revision, revision);
    assert.equal(result.items[0].verdict, 'pass');
    assert.deepEqual(result.coverage, coverage);
  }
});

const withProof = (fields) => ({ ...trackless, visualOnly: { ...visualOnly, ...fields } });
const invalid = [
  { name: 'unknown streams', args: { artifacts: [unknown] } },
  { name: 'present silent audio track', args: { artifacts: [withProof({ audioStreamCount: 1 })] } },
  { name: 'non-integer stream count', args: { artifacts: [withProof({ audioStreamCount: '0' })] } },
  { name: 'stale inventory', args: { artifacts: [withProof({ revision: 'old' })] } },
  { name: 'blank probe', args: { artifacts: [withProof({ probe: '  ' })] } },
  { name: 'duplicate caller path', args: { artifacts: [trackless, unknown] } },
  { name: 'conflicting Select revision', replies: { select: selection([unit], 'old') } },
  { name: 'unknown effective revision', args: { revision: '' }, replies: { select: selection([unit], null) } },
  { name: 'Select-supplied waiver', args: { artifacts: [unknown] }, replies: { select: selection([{ ...unit, visualOnly, tracklessProbe: probe }]) } },
];
for (const { name, ...input } of invalid) {
  test('inspect-media: retains the audio requirement with ' + name, async () => {
    const { result, prompts } = await replay(input);
    assert.deepEqual([...prompts.keys()], ['select']);
    assert.equal(result.items[0].verdict, 'unable');
    assert.match(result.items[0].correction, /host has not verified audio/);
    assert.equal(result.items[0].evidence, '');
    assert.deepEqual(result.coverage, uncovered);
    assert.equal(result.verified, false);
    assert.equal(result.transcriptOnly, true);
  });
}

test('inspect-media: trackless video still requires vision', async () => {
  const { result, prompts } = await replay({ args: { capabilities: { vision: false, audio: false } } });
  assert.deepEqual([...prompts.keys()], ['select']);
  assert.equal(result.items[0].verdict, 'unable');
  assert.match(result.items[0].correction, /has not verified vision/);
  assert.equal(result.transcriptOnly, false);
  assert.deepEqual(result.coverage, uncovered);
});

test('inspect-media: a known trackless video cannot yield spoken lines', async () => {
  for (const capabilities of [visionOnly, audiovisual]) {
    const { result, prompts } = await replay({ args: { capabilities, deliverable: 'transcript' } });
    assert.deepEqual([...prompts.keys()], ['select']);
    assert.equal(result.items[0].verdict, 'unable');
    assert.match(result.items[0].correction, /no source audio track to transcribe/);
    assert.ok(result.items[0].evidence.includes(probe));
    assert.equal(result.transcriptOnly, !capabilities.audio);
  }
});

test('inspect-media: ordinary video keeps the timestamped transcript route', async () => {
  const transcript = '[1.25] Hello.';
  const { result, prompts } = await replay({
    args: { artifacts: [unknown], capabilities: audiovisual, deliverable: 'transcript' },
    replies: { 'inspect:1': inspected(locator, { evidence: transcript }) },
  });
  assert.match(prompts.get('inspect:1'), /transcript lines with source timestamps/);
  assert.equal(result.items[0].evidence, transcript);
  assert.deepEqual(result.coverage, coverage);
});

test('inspect-media: proof for one video leaves another video uncovered', async () => {
  const other = 'unprobed.mp4';
  const { result, prompts } = await replay({
    args: { artifacts: [trackless, { ...unknown, path: other }] },
    replies: { select: selection([unit, { ...unit, path: other }]) },
  });
  assert.deepEqual([...prompts.keys()], ['select', 'inspect:1']);
  assert.deepEqual(result.items.map(({ locator, verdict }) => [locator, verdict]), [
    [other + ' ' + range, 'unable'], [locator, 'pass'],
  ]);
  assert.deepEqual(result.coverage, { inspected: ['u1'], notInspected: ['u2'], complete: false });
  assert.equal(result.transcriptOnly, true);
  assert.equal(result.verified, false);
});

test('inspect-media: a missing visual inspector reply leaves the unit uncovered', async () => {
  const { result } = await replay({ replies: { 'inspect:1': null } });
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.coverage, uncovered);
  assert.equal(result.verified, false);
});

for (const [name, reached] of [['missing', undefined], ['empty', []], ['wrong range', [path + ' 40-50']]]) {
  test('inspect-media: ' + name + ' visual coverage prevents a pass even if Verify claims one', async () => {
    const { result } = await replay({
      replies: {
        'inspect:1': { ...inspected(), inspected: reached },
        'verify:1': { verdicts: [{ id: 'i1', verdict: 'pass', evidence: 'Motion is smooth.' }] },
      },
    });
    assert.equal(result.items[0].verdict, 'unable');
    assert.deepEqual(result.coverage, uncovered);
    assert.equal(result.verified, false);
    assert.match(result.unverified.join(' '), /did not confirm reaching the requested visual unit/);
  });
}

test('inspect-media: omission of the required inspected field produces no pass', async () => {
  const { result, error } = await runWorkflow({
    source,
    args: { artifacts: [trackless], revision, capabilities: visionOnly },
    tier: 2,
    fixture: { agents: { select: selection(), 'inspect:1': { items: [resultItem], notInspected: [] } } },
  });
  assert.match(error, /inspect:1 breaks its schema.*inspected/s);
  assert.equal(result, null);
});

test('inspect-media: separately inspected video samples never count as full coverage', async () => {
  const second = { ...unit, range: '40-50' };
  const { result, prompts } = await replay({
    args: { artifacts: [{ ...trackless, ranges: [{ start: 0, end: 30 }, { start: 40, end: 50 }] }] },
    replies: { select: selection([unit, second]), 'inspect:2': inspected(path + ' ' + second.range) },
  });
  assert.deepEqual([...prompts.keys()], ['select', 'inspect:1', 'inspect:2']);
  assert.deepEqual(result.items.map(({ verdict }) => verdict), ['pass', 'pass']);
  assert.deepEqual(result.coverage, { inspected: ['u1', 'u2'], notInspected: [], complete: false });
  assert.equal(result.verified, false);
});
