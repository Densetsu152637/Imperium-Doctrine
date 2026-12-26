import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LINK_RE, linkRel } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const guidePath = 'skills/user-journeys/SKILL.md';
const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const guide = read(guidePath);

function section(text, heading) {
  const content = text.split(/^#{2,3} /m).find((part) => part.split('\n', 1)[0] === heading);
  assert.ok(content, `missing section: ${heading}`);
  return content;
}

function hasLink(path, content, target, anchor) {
  return Array.from(content.matchAll(LINK_RE), ([, raw]) => raw).some((raw) =>
    linkRel(root, path, raw) === target && raw.split('#')[1] === anchor);
}

test('root and leaf UI review reach the existing journey owner and its native procedure', () => {
  const entry = /^---\nname: user-journeys\n/;
  assert.match(guide, entry);
  assert.match(read('workflows/AGENTS.root.md'), /\| UI work \(dispatch, acceptance\) \| `doctrine:user-journeys`/);
  assert.match(read('workflows/AGENTS.leaf.md'), /\| UI implementation, tweak or review; journey walks \| `doctrine:user-journeys`/);
  assert.ok(hasLink(guidePath, section(guide, 'Implementer duties'), guidePath, 'verify-native-journeys'));
  assert.ok(hasLink(guidePath, section(guide, 'Experience verification'), guidePath, 'verify-native-journeys'));
  assert.ok(hasLink(guidePath, section(guide, 'Verify native journeys'),
    'skills/user-journeys/walkthrough.md', 'record-and-report'));
});

function observationsAt(records, step) {
  const start = records.findIndex((record) => record.step === step);
  if (start === -1) return undefined;
  const end = records.findIndex((record, index) => index > start && Object.hasOwn(record, 'step'));
  return Object.fromEntries(records.slice(start + 1, end === -1 ? undefined : end)
    .filter(({ observed }) => observed)
    .map(({ observed, value }) => [observed, value]));
}

function recordedWrites(records) {
  return records.filter(({ type }) => type === 'write').map(({ request }) => request);
}

test('permission refusal keeps protected work blocked and preserves the draft and focus', () => {
  const procedure = section(guide, 'Walk permission, suspension and recovery');
  assert.match(procedure, /Refuse it.*draft.*protected work stayed blocked.*focus/);
  const refused = [
    { step: 'refuse permission' },
    { observed: 'permission', value: 'denied' },
    { type: 'attempt protected attachment' },
    { observed: 'attachment', value: 'blocked' },
    { observed: 'draft', value: 'draft-7' },
    { observed: 'focus', value: 'Attach' },
  ];
  assert.ok(refused.some(({ type }) => type === 'attempt protected attachment'));
  const expected = { permission: 'denied', attachment: 'blocked', draft: 'draft-7', focus: 'Attach' };
  assert.deepEqual(observationsAt(refused, 'refuse permission'), expected);
  assert.deepEqual(recordedWrites(refused), []);
  const lostDraft = refused.filter(({ observed }) => observed !== 'draft');
  assert.notDeepEqual(observationsAt(lostDraft, 'refuse permission'), expected);
  assert.notDeepEqual(recordedWrites([...refused, { type: 'write', request: 'protected' }]), []);
});

test('resume and cancel record focus independently and a cancelled result stays unwritten', () => {
  const procedure = section(guide, 'Walk permission, suspension and recovery');
  assert.match(procedure, /resume it.*restored route, draft and focus.*Cancel.*delayed completion/);
  const resumedRecords = [
    { step: 'start', request: 'old' },
    { step: 'suspend' },
    { step: 'resume' },
    { observed: 'route', value: 'editor' },
    { observed: 'draft', value: 'draft-7' },
    { observed: 'focus', value: 'Cancel attachment' },
    { step: 'cancel', request: 'old' },
    { observed: 'focus', value: 'Attach' },
    { type: 'complete', request: 'old' },
    { step: 'start fresh', request: 'fresh' },
    { type: 'complete', request: 'fresh' },
    { type: 'write', request: 'fresh' },
  ];
  const resumed = { route: 'editor', draft: 'draft-7', focus: 'Cancel attachment' };
  const cancelled = { focus: 'Attach' };
  assert.deepEqual(observationsAt(resumedRecords, 'resume'), resumed);
  assert.deepEqual(observationsAt(resumedRecords, 'cancel'), cancelled);
  assert.deepEqual(recordedWrites(resumedRecords), ['fresh']);
  const focusRestoredOnlyOnCancel = resumedRecords.filter(({ value }) => value !== 'Cancel attachment');
  assert.notDeepEqual(observationsAt(focusRestoredOnlyOnCancel, 'resume'), resumed);
  assert.deepEqual(observationsAt(focusRestoredOnlyOnCancel, 'cancel'), cancelled);
  assert.deepEqual(recordedWrites([...resumedRecords, { type: 'write', request: 'old' }]), ['fresh', 'old']);
});

function completionEffects(records) {
  const completion = records.findIndex(({ type }) => type === 'complete');
  assert.ok(completion >= 0, 'fixture needs a completion observation');
  const effectTypes = ['navigation', 'snackbar', 'state write', 'subscription update'];
  return records.slice(completion + 1).filter(({ type }) => effectTypes.includes(type));
}

test('Flutter widget completion supports a mounted effect and exposes stale effects after disposal', () => {
  const procedure = section(guide, 'Review Flutter disposal and semantics');
  assert.match(procedure, /navigate away, then complete it.*disposed subscriptions.*no navigation, snackbar or widget state write/);
  assert.match(procedure, /mounted control.*expected effect occurs once/);
  const removed = [{ type: 'dispose' }, { type: 'complete' }];
  const navigation = { type: 'navigation', route: 'details' };
  assert.deepEqual(completionEffects(removed), []);
  assert.deepEqual(completionEffects([{ type: 'complete' }, navigation]), [navigation]);
  for (const staleEffect of [navigation, { type: 'snackbar' }, { type: 'state write' }, { type: 'subscription update' }]) {
    assert.deepEqual(completionEffects([...removed, staleEffect]), [staleEffect]);
  }
});

test('Flutter reused-item semantics and missing speech are distinct observations', () => {
  const procedure = section(guide, 'Review Flutter disposal and semantics');
  assert.match(procedure, /separate widget test.*semantics.*item key.*name, role and action/);
  assert.match(procedure, /unnamed item.*fails the semantics check/);
  assert.match(procedure, /hosted widget-test results.*distinct from.*observation on the device/);
  const expectedItem = { key: 'draft-7', name: 'Open draft', role: 'button', action: 'tap' };
  const previousItem = { key: 'draft-3', name: 'Open archive', role: 'button', action: 'tap' };
  const widgets = [previousItem, { key: 'draft-7', name: 'Open draft', role: 'button', action: 'tap' }];
  const speech = [];
  const targetItem = (records) => records.find(({ key }) => key === 'draft-7');
  assert.deepEqual(targetItem(widgets), expectedItem);
  assert.equal(targetItem(speech), undefined);
  for (const defect of [{ name: '' }, { name: 'Open archive' }, { role: 'text' }, { action: undefined }]) {
    assert.notDeepEqual(targetItem([previousItem, { ...widgets[1], ...defect }]), expectedItem);
  }
});

function expoEvidence(routes, displayedStates, loaderCalls) {
  return routes.map(({ event, id }) => ({
    event,
    id,
    screen: displayedStates.find((display) => display.event === event)?.screen,
    loads: loaderCalls.filter((call) => call.event === event).map((call) => call.id),
  }));
}

test('Expo fixture reviews independent route, screen and loader records', () => {
  const procedure = section(guide, 'Review Expo and HarmonyOS routes');
  assert.match(procedure, /valid deep link, an absent identifier, a malformed identifier, and a multi-valued identifier/);
  assert.match(procedure, /before selecting the screen or enabling its loader/);
  assert.match(procedure, /Only the valid input should reach the loader, once with the parsed ID.*invalid input should render.*fallback/);
  const routes = [
    { event: 'valid', id: '42' },
    { event: 'absent', id: undefined },
    { event: 'malformed', id: '42x' },
    { event: 'multi', id: ['42', '43'] },
  ];
  const displayedStates = [
    { event: 'valid', screen: 'Item details' },
    { event: 'absent', screen: 'Link unavailable' },
    { event: 'malformed', screen: 'Link unavailable' },
    { event: 'multi', screen: 'Link unavailable' },
  ];
  const loaderCalls = [{ event: 'valid', id: 42 }];
  const expected = [
    { event: 'valid', id: '42', screen: 'Item details', loads: [42] },
    { event: 'absent', id: undefined, screen: 'Link unavailable', loads: [] },
    { event: 'malformed', id: '42x', screen: 'Link unavailable', loads: [] },
    { event: 'multi', id: ['42', '43'], screen: 'Link unavailable', loads: [] },
  ];
  assert.deepEqual(expoEvidence(routes, displayedStates, loaderCalls), expected);
  const wrongScreen = displayedStates.map((display) =>
    display.event === 'absent' ? { ...display, screen: 'Item details' } : display);
  assert.notDeepEqual(expoEvidence(routes, wrongScreen, loaderCalls), expected);
  const forbiddenCall = [...loaderCalls, { event: 'malformed', id: 42 }];
  assert.notDeepEqual(expoEvidence(routes, displayedStates, forbiddenCall), expected);
});

function hostedTargetEvidence(targets, receipts) {
  return targets.map((target) => {
    const receipt = receipts.find((entry) => entry.target === target);
    return receipt ?? { target, status: 'unverified' };
  });
}

test('Kotlin target receipts distinguish absent jobs, missing actual declarations and complete evidence', () => {
  const procedure = section(guide, 'Review Kotlin and Swift platform boundaries');
  assert.match(procedure, /virtual time.*active state, advance through an emission, reactivate it.*cancelled work causes no UI effect/);
  assert.match(procedure, /contract in `commonMain`.*adapters in the relevant platform source sets/);
  assert.match(procedure, /compile every supported target in its configured hosted job for the change regardless of how the adapter is bound/);
  assert.match(procedure, /If a target using `expect` and `actual` reports a missing `actual` declaration, record the compile failure for that target.*iOS job never ran.*unverified/);
  assert.match(procedure, /typed route.*preview or navigation test.*state follows the declared lifetime/);

  const targets = ['android', 'ios'];
  const android = { target: 'android', status: 'pass' };
  assert.deepEqual(hostedTargetEvidence(targets, [android]), [
    { target: 'android', status: 'pass' },
    { target: 'ios', status: 'unverified' },
  ]);
  const brokenIos = { target: 'ios', status: 'fail', diagnostic: 'missing actual Preferences' };
  assert.deepEqual(hostedTargetEvidence(targets, [android, brokenIos]), [
    { target: 'android', status: 'pass' },
    { target: 'ios', status: 'fail', diagnostic: 'missing actual Preferences' },
  ]);
  const ios = { target: 'ios', status: 'pass' };
  assert.deepEqual(hostedTargetEvidence(targets, [android, ios]), [
    { target: 'android', status: 'pass' },
    { target: 'ios', status: 'pass' },
  ]);
});

function physicalVerdict(platform, candidate, observations) {
  const matches = observations.filter((receipt) =>
    receipt.platform === platform && receipt.candidate === candidate && receipt.target === 'physical');
  if (matches.some(({ result }) => result === 'fail')) return 'fail';
  return matches.some(({ result }) => result === 'pass') ? 'pass' : 'unverified';
}

function sampleMobileRelease(packet) {
  const required = [
    packet.hostedMatrix,
    physicalVerdict('ios', packet.candidate, packet.observations),
    physicalVerdict('android', packet.candidate, packet.observations),
  ];
  return required.every((result) => result === 'pass') ? 'device and CI gates satisfied' : 'hold';
}

test('release entry reaches physical coverage and holds a hosted-green mobile release without Android device evidence', () => {
  const releasePath = 'skills/operations/release.md';
  const ciPath = 'skills/ci-and-hardware/native-os-ci.md';
  assert.ok(hasLink(releasePath, read(releasePath), ciPath, undefined));
  const mergeChecks = section(read(ciPath), 'Required checks per merge kind');
  assert.ok(hasLink(ciPath, mergeChecks, guidePath, 'observe-native-accessibility-and-release-coverage'));
  assert.match(mergeChecks, /Hold the release while required device evidence is missing or failing/);

  const procedure = section(guide, 'Observe native accessibility and release coverage');
  assert.ok(hasLink(guidePath, procedure, ciPath, 'required-checks-per-merge-kind'));
  assert.match(procedure, /physical-device test evidence for both iOS and Android/);
  assert.match(procedure, /absent, simulator-only, stale or inaccessible.*gate unverified.*failures as failures/);
  assert.match(procedure, /maximum supported text scale.*touch-target requirements.*safe-area insets/);
  assert.match(procedure, /spoken outcome.*Record speech from the reader/);
  assert.match(procedure, /material and fallback paths.*supported older OS/);

  const ios = { platform: 'ios', candidate: 'current', target: 'physical', result: 'pass' };
  const android = { platform: 'android', candidate: 'current', target: 'physical', result: 'pass' };
  const packet = { candidate: 'current', hostedMatrix: 'pass', observations: [ios] };
  assert.equal(sampleMobileRelease(packet), 'hold');
  assert.equal(physicalVerdict('android', packet.candidate, packet.observations), 'unverified');
  const emulator = { ...android, target: 'emulator' };
  const stale = { ...android, candidate: 'previous' };
  assert.equal(sampleMobileRelease({ ...packet, observations: [ios, emulator, stale] }), 'hold');
  const failure = { ...android, result: 'fail' };
  assert.equal(physicalVerdict('android', packet.candidate, [ios, failure]), 'fail');
  assert.equal(sampleMobileRelease({ ...packet, observations: [ios, failure] }), 'hold');
  assert.equal(sampleMobileRelease({ ...packet, observations: [ios, android] }), 'device and CI gates satisfied');
});

test('target-specific performance, SDK and desktop observations use the owning platform', () => {
  assert.match(section(guide, 'Review Expo and HarmonyOS routes'),
    /startup and frame-time measurements.*representative device.*before changing list virtualization/);
  assert.match(section(guide, 'Review Expo and HarmonyOS routes'),
    /installed SDK target.*owners of the screen state and navigation stack.*target's checker.*explicit typed fields/);
  assert.match(section(guide, 'Walk Windows desktop with UI Automation'),
    /stable AutomationId.*enabled state.*time limit.*timeout or ambiguous selection.*automation tree/);
});

test('Kotlin null checks stay preferred and an exception requires proof at the assertion', () => {
  const conventions = section(read('skills/coding/languages/kotlin.md'), 'Conventions');
  assert.match(conventions, /Prefer `\?\.`, `\?:`, `requireNotNull` with a message, or an early return/);
  assert.match(conventions, /Allow `!!` only when a proven invariant guarantees that value is non-null at the assertion and the code explains the guarantee/);
  assert.match(conventions, /nullable platform input or mutable value that can change after a check lacks that proof/);
  assert.match(conventions, /legacy lookup.*fixed, non-null table contains every validated key.*guarantee is documented beside it/);
  assert.match(conventions, /Treat a pre-suspension check as stale when the value can change before the assertion/);
  assert.match(conventions, /After resumption, a fresh proof about the exact stable local value can justify the assertion/);
});
