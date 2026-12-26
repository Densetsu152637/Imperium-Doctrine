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

function traceOutcome(events) {
  return {
    permission: events.findLast(({ type }) => type === 'permission')?.value,
    resumed: events.findLast(({ type }) => type === 'resume')?.value,
    focus: events.findLast(({ type }) => type === 'focus')?.value,
    writes: events.filter(({ type }) => type === 'write').map(({ request }) => request),
  };
}

test('fixture reports denied permission and restored draft and focus, and exposes a late write', () => {
  const procedure = section(guide, 'Walk permission, suspension and recovery');
  assert.match(procedure, /Refuse it.*draft.*protected work stayed blocked.*focus/);
  assert.match(procedure, /resume it.*restored route, draft and focus.*Cancel.*delayed completion/);
  const denied = [
    { type: 'permission', value: 'denied' },
    { type: 'focus', value: 'Attach' },
  ];
  const deniedReport = traceOutcome(denied);
  assert.deepEqual(deniedReport, { permission: 'denied', resumed: undefined, focus: 'Attach', writes: [] });

  const resumed = { route: 'editor', draft: 'draft-7' };
  const resumedRecords = [
    { type: 'permission', value: 'granted' },
    { type: 'start', request: 'old' },
    { type: 'suspend' },
    { type: 'resume', value: resumed },
    { type: 'cancel', request: 'old' },
    { type: 'focus', value: 'Attach' },
    { type: 'complete', request: 'old' },
    { type: 'start', request: 'fresh' },
    { type: 'complete', request: 'fresh' },
    { type: 'write', request: 'fresh' },
  ];
  const expected = { permission: 'granted', resumed, focus: 'Attach', writes: ['fresh'] };
  assert.deepEqual(traceOutcome(resumedRecords), expected);
  const missingFocus = resumedRecords.filter(({ type }) => type !== 'focus');
  assert.equal(traceOutcome(missingFocus).focus, undefined);
  const staleRecords = [...resumedRecords, { type: 'write', request: 'old' }];
  assert.deepEqual(traceOutcome(staleRecords).writes, ['fresh', 'old']);
  assert.notDeepEqual(traceOutcome(staleRecords), expected);
});

test('Flutter lifecycle, semantics and spoken evidence are separately reviewable', () => {
  const procedure = section(guide, 'Review Flutter disposal and semantics');
  assert.match(procedure, /navigate away, then complete it.*disposed subscriptions.*no navigation, snackbar or widget state write/);
  assert.match(procedure, /mounted control.*expected effect occurs once/);
  assert.match(procedure, /separate widget test.*semantics.*item key.*name, role and action/);
  assert.match(procedure, /unnamed item.*fails the semantics check/);
  assert.match(procedure, /hosted widget-test results.*distinct from.*observation on the device/);
  const readWidgetRecords = (history, semantics) => {
    const completion = history.findIndex(({ type }) => type === 'complete');
    assert.ok(completion >= 0);
    return {
      effects: history.slice(completion + 1).filter(({ type }) => type === 'navigation'),
      accessibleName: semantics.find(({ key }) => key === 'draft-7')?.name,
    };
  };
  const removed = [{ type: 'dispose' }, { type: 'complete' }];
  const effect = { type: 'navigation', route: 'details' };
  const named = [{ key: 'draft-7', name: 'Open draft' }];
  const unnamed = [{ key: 'draft-7', name: '' }];
  assert.deepEqual(readWidgetRecords(removed, named), { effects: [], accessibleName: 'Open draft' });
  assert.deepEqual(readWidgetRecords([{ type: 'complete' }, effect], named).effects, [effect]);
  assert.deepEqual(readWidgetRecords([...removed, effect], named).effects, [effect]);
  assert.equal(readWidgetRecords(removed, unnamed).accessibleName, '');
});

function mockExpoRoute(rawId, load) {
  if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId)) {
    return 'fallback';
  }
  const id = Number(rawId);
  if (!Number.isSafeInteger(id)) return 'fallback';
  load(id);
  return 'item';
}

test('Expo fixture only loads a valid single ID and renders fallback on near misses', () => {
  const procedure = section(guide, 'Review Expo and HarmonyOS routes');
  assert.match(procedure, /valid deep link, an absent identifier, a malformed identifier, and a multi-valued identifier/);
  assert.match(procedure, /before selecting the screen or enabling its loader/);
  assert.match(procedure, /Only the valid input should reach the loader, once with the parsed ID.*invalid input should render.*fallback/);
  for (const input of [undefined, '42x', ['42', '43'], ['42'], '9007199254740992']) {
    const calls = [];
    assert.equal(mockExpoRoute(input, (id) => calls.push(id)), 'fallback');
    assert.deepEqual(calls, []);
  }
  const calls = [];
  assert.equal(mockExpoRoute('42', (id) => calls.push(id)), 'item');
  assert.deepEqual(calls, [42]);
});

test('Kotlin review distinguishes lifecycle effects, compile failures and unrun targets', () => {
  const procedure = section(guide, 'Review Kotlin and Swift platform boundaries');
  assert.match(procedure, /virtual time.*active state, advance through an emission, reactivate it.*cancelled work causes no UI effect/);
  assert.match(procedure, /contract in `commonMain`.*adapters in the relevant platform source sets/);
  assert.match(procedure, /compile every supported target in its configured hosted job.*missing `actual` as a compile failure.*iOS job never ran.*unverified/);
  assert.match(procedure, /typed route.*preview or navigation test.*state follows the declared lifetime/);
});

test('device gate requires both physical platforms and records unavailable evidence separately', () => {
  const procedure = section(guide, 'Observe native accessibility and release coverage');
  assert.ok(hasLink(guidePath, procedure, 'skills/ci-and-hardware/native-os-ci.md', 'required-checks-per-merge-kind'));
  assert.match(procedure, /physical-device test evidence for both iOS and Android/);
  assert.match(procedure, /absent, simulator-only, stale or inaccessible.*gate unverified.*failures as failures/);
  assert.match(procedure, /maximum supported text scale.*touch-target requirements.*safe-area insets/);
  assert.match(procedure, /spoken outcome.*Record speech from the reader/);
  assert.match(procedure, /material and fallback paths.*supported older OS/);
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
  assert.match(conventions, /Reject an assertion on a value read from a mutable property after suspension/);
});
