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
    replies: { 'verify:1': { verdicts: [{ id: 'i1', verdict: 'pass', locator, evidence: 'Motion is smooth.' }] } },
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

for (const [name, reached] of [['missing', undefined], ['empty', []], ['wrong range', [path + ' 40-50']], ['extra range', [locator, path + ' 40-50']]]) {
  test('inspect-media: ' + name + ' visual coverage prevents a pass even if Verify claims one', async () => {
    const { result } = await replay({
      replies: {
        'inspect:1': { ...inspected(), inspected: reached },
        'verify:1': { verdicts: [{ id: 'i1', verdict: 'pass', locator, evidence: 'Motion is smooth.' }] },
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

for (const claimed of ['unprobed.mp4 0-30', path + ' 40-50']) {
  test('inspect-media: a reached unit cannot certify a verdict at ' + claimed, async () => {
    const { result, prompts } = await replay({
      replies: {
        'inspect:1': { ...inspected(), items: [{ ...resultItem, locator: claimed, evidence: 'Off-scope claim.' }] },
        'verify:1': { verdicts: [{ id: 'i1', verdict: 'unable', locator, evidence: 'Requested unit only.' }] },
      },
    });
    assert.deepEqual([...prompts.keys()], ['select', 'inspect:1', 'verify:1']);
    assert.ok(!prompts.get('verify:1').includes(claimed));
    assert.equal(result.items[0].verdict, 'unable');
    assert.equal(result.items[0].locator, locator);
    assert.match(result.items[0].correction, /inspector verdict locator did not match/);
    assert.doesNotMatch(result.items[0].evidence, /Off-scope claim/);
    assert.equal(result.verified, false);
  });
}

const verifyCases = [
  { name: 'wrong path', locator: 'unprobed.mp4 0-30' },
  { name: 'wrong range', locator: path + ' 40-50' },
  { name: 'omitted locator' },
  { name: 'missing response', missing: true },
];
for (const { name, locator: claimed, missing } of verifyCases) {
  test('inspect-media: tier-three scoped confirmation rejects ' + name, async () => {
    const verdicts = [{ id: 'i1', verdict: 'pass', locator: claimed, evidence: 'Motion is smooth.' }];
    const { result } = await replay({ tier: 3, replies: { 'verify:1': missing ? null : { verdicts } } });
    assert.equal(result.items[0].verdict, 'unable');
    assert.equal(result.items[0].locator, locator);
    assert.match(result.items[0].correction, /second inspector/);
    assert.equal(result.verified, false);
  });
}

const secondRange = '40-50';
const secondUnit = { ...unit, range: secondRange };
const requestedVideo = { ...trackless, ranges: [{ start: 0, end: 30 }, { start: 40, end: 50 }] };
const selectCases = [
  { name: 'omission', selected: [unit] },
  { name: 'range substitution', selected: [unit, { ...unit, range: '90-99' }] },
  { name: 'path substitution', selected: [unit, { ...secondUnit, path: 'unprobed.mp4' }] },
];
for (const { name, selected } of selectCases) {
  test('inspect-media: caller visual ranges survive Select ' + name, async () => {
    const otherLocator = path + ' ' + secondRange;
    const { result, prompts } = await replay({
      args: { artifacts: [requestedVideo] },
      replies: { select: selection(selected), 'inspect:2': inspected(otherLocator, { evidence: 'At 43s, the preview pauses.' }) },
    });
    assert.deepEqual([...prompts.keys()], ['select', 'inspect:1', 'inspect:2']);
    assert.ok(prompts.get('inspect:2').includes(otherLocator));
    assert.deepEqual(result.items.map(({ locator, verdict }) => [locator, verdict]), [
      [locator, 'pass'], [otherLocator, 'pass'],
    ]);
    assert.match(result.items[1].evidence, /At 43s/);
    assert.deepEqual(result.coverage, { inspected: ['u1', 'u2'], notInspected: [], complete: false });
    assert.match(result.unverified.join(' '), /Select ranges differed/);
  });
}

test('inspect-media: a Select omission cannot hide a requested visual range that remains uninspected', async () => {
  const { result, prompts } = await replay({
    args: { artifacts: [requestedVideo] },
    replies: { select: selection([unit]), 'inspect:2': null },
  });
  assert.ok(prompts.get('inspect:2').includes(path + ' ' + secondRange));
  assert.deepEqual(result.coverage, { inspected: ['u1'], notInspected: ['u2'], complete: false });
  assert.equal(result.verified, false);
});

test('inspect-media: explicit video ranges still require audio without the scoped waiver', async () => {
  const videoWithAudio = { ...requestedVideo, visualOnly: { ...visualOnly, audioStreamCount: 1 } };
  const { result, prompts } = await replay({
    args: { artifacts: [videoWithAudio] },
    replies: { select: selection([unit, secondUnit]) },
  });
  assert.deepEqual([...prompts.keys()], ['select']);
  assert.deepEqual(result.items.map(({ verdict }) => verdict), ['unable', 'unable']);
  assert.deepEqual(result.coverage, { inspected: [], notInspected: ['u1', 'u2'], complete: false });
  assert.equal(result.transcriptOnly, true);
});

const ordinaryUnit = { path: 'still.png', kind: 'image', range: 'whole' };
const ordinaryLocator = ordinaryUnit.path + ' ' + ordinaryUnit.range;
const ordinaryConfirmation = { id: 'i1', verdict: 'pass', locator: ordinaryLocator, evidence: 'Text is sharp.' };
const scopedConfirmation = { id: 'i2', verdict: 'pass', locator, evidence: 'Motion is smooth.' };
const conflictingConfirmation = { ...scopedConfirmation, verdict: 'unable', locator: ordinaryLocator };

function verifyMixed(verdicts) {
  return replay({
    tier: 3,
    args: { artifacts: [ordinaryUnit, trackless] },
    replies: {
      select: selection([ordinaryUnit, unit]),
      'inspect:1': inspected(ordinaryLocator, { evidence: 'Text is sharp.' }),
      'inspect:2': inspected(),
      'verify:1': { verdicts },
    },
  });
}

test('inspect-media: conflicting Verify duplicates cannot certify scoped video in any order', async () => {
  const orderings = [
    [ordinaryConfirmation, conflictingConfirmation, scopedConfirmation],
    [ordinaryConfirmation, scopedConfirmation, conflictingConfirmation],
    [conflictingConfirmation, ordinaryConfirmation, scopedConfirmation],
    [scopedConfirmation, ordinaryConfirmation, conflictingConfirmation],
    [conflictingConfirmation, scopedConfirmation, ordinaryConfirmation],
    [scopedConfirmation, conflictingConfirmation, ordinaryConfirmation],
  ];
  for (const verdicts of orderings) {
    const { result, prompts } = await verifyMixed(verdicts);
    assert.deepEqual([...prompts.keys()], ['select', 'inspect:1', 'inspect:2', 'verify:1']);
    assert.deepEqual(result.items.map(({ locator, verdict }) => [locator, verdict]), [
      [ordinaryLocator, 'pass'], [locator, 'unable'],
    ]);
    assert.match(result.items[1].correction, /multiple verdicts for the scoped item/);
    assert.match(result.unverified.join(' '), /i2:.*multiple verdicts/);
    assert.deepEqual(result.coverage, { inspected: ['u1', 'u2'], notInspected: [], complete: true });
    assert.equal(result.verified, false);
  }
});

test('inspect-media: identical scoped Verify duplicates are still ambiguous', async () => {
  const { result } = await verifyMixed([ordinaryConfirmation, scopedConfirmation, scopedConfirmation, scopedConfirmation]);
  assert.deepEqual(result.items.map(({ verdict }) => verdict), ['pass', 'unable']);
  assert.match(result.items[1].correction, /multiple verdicts for the scoped item/);
  assert.equal(result.verified, false);
});

test('inspect-media: an unsolicited Verify item does not replace a missing scoped ID', async () => {
  const { result } = await verifyMixed([ordinaryConfirmation, { ...scopedConfirmation, id: 'i9' }]);
  assert.deepEqual(result.items.map(({ verdict }) => verdict), ['pass', 'unable']);
  assert.match(result.unverified.join(' '), /i2: no second verdict/);
  assert.deepEqual(result.coverage, { inspected: ['u1', 'u2'], notInspected: [], complete: true });
  assert.equal(result.verified, false);
});

test('inspect-media: unique Verify records confirm both items in a reordered mixed batch', async () => {
  const { result, prompts } = await verifyMixed([scopedConfirmation, ordinaryConfirmation]);
  const prompt = prompts.get('verify:1');
  assert.match(prompt, /exactly one verdict row for each assigned item ID/);
  assert.match(prompt, /For scoped items, repeat the supplied locator exactly/);
  assert.deepEqual(result.items.map(({ verdict }) => verdict), ['pass', 'pass']);
  assert.deepEqual(result.unverified, []);
  assert.deepEqual(result.coverage, { inspected: ['u1', 'u2'], notInspected: [], complete: true });
  assert.equal(result.verified, true);
});
