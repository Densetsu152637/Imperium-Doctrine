import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LINK_RE, linkRel, slugify } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const guidePath = 'skills/user-journeys/SKILL.md';
const walkPath = 'skills/user-journeys/walkthrough.md';
const browserPath = 'skills/browser-verification/SKILL.md';
const guide = read(guidePath);

function assertOrder(text, expressions) {
  expressions.reduce((offset, expression) => {
    const match = expression.exec(text.slice(offset));
    assert.ok(match, `missing or out of order: ${expression}`);
    return offset + match.index + match[0].length;
  }, 0);
}

function section(text, anchor) {
  return text.split(/^#{2,3} /m).find((part) => slugify(part.split('\n', 1)[0]) === anchor);
}

function procedure(heading) {
  const content = section(guide, slugify(heading));
  assert.ok(content, `missing procedure: ${heading}`);
  return content;
}

function routeLink(sourcePath, text, targetPath, anchor) {
  return Array.from(text.matchAll(LINK_RE), ([, raw]) => ({
    path: linkRel(root, sourcePath, raw),
    anchor: raw.split('#')[1],
  })).find((link) => link.path === targetPath && link.anchor === anchor);
}

function routeFromWalk(text) {
  const scopedInstruction = section(text, 'walk')?.split('\n')
    .find((line) => /standalone usability, accessibility or localization walkthrough/.test(line));
  return scopedInstruction && routeLink(walkPath, scopedInstruction, guidePath, 'experience-verification');
}

test('standalone accessibility walks have a resolvable route from browser and navigator callers', () => {
  const leaf = read('workflows/AGENTS.leaf.md');
  const rootGuide = read('workflows/AGENTS.root.md');
  assert.match(leaf, /\| Interactive journeys \| `doctrine:browser-verification`/);
  assert.match(leaf, /\| UI implementation, tweak or review; journey walks \| `doctrine:user-journeys`/);
  assert.match(rootGuide, /\| UI work \(dispatch, acceptance\) \| `doctrine:user-journeys`/);
  assert.ok(routeLink('workflows/AGENTS.root.md', rootGuide, 'workflows/AGENTS.leaf.md', 'leaf-index'));
  assert.ok(routeLink(guidePath, guide, guidePath, 'experience-verification'));

  const browserReview = section(read(browserPath), 'ux-review');
  assert.ok(routeLink(browserPath, browserReview, walkPath));
  const navigatorPath = 'agents/navigator.md';
  assert.ok(routeLink(navigatorPath, read(navigatorPath), walkPath));
  const target = routeFromWalk(read(walkPath));
  assert.ok(target, 'direct walkthrough callers need an experience review edge');
  assert.match(section(read(target.path), target.anchor), /existing.*journey walk/);
});

test('logic-only changes and a dropped or misdirected link cannot route as standalone walks', () => {
  const nonUi = procedure('When a journey is required').split('\n').find((line) => /No UI impact.*needs none/.test(line));
  assert.ok(nonUi, 'the actual guide must exempt a logic-only change');
  assert.equal(routeFromWalk(`## Walk\n\n${nonUi}`), undefined);
  const walk = read(walkPath);
  const unlinked = walk.replace(/\[experience verification\]\(SKILL\.md#experience-verification\)/, 'experience verification');
  const misdirected = walk.replace('SKILL.md#experience-verification', 'SKILL.md#implementer-duties');
  assert.notEqual(unlinked, walk);
  assert.notEqual(misdirected, walk);
  assert.equal(routeFromWalk(unlinked), undefined);
  assert.equal(routeFromWalk(misdirected), undefined);
});

const productionMutationRule = /Run a production mutation only if existing authorization covers the specific action and the production environment\./;
const productionLoginRule = /Production login requires separate authorization and an authorized test identity\./;

test('authenticated or mutating journeys default to staging under the existing action authority', () => {
  const entry = procedure('Experience verification');
  assert.ok(routeLink(guidePath, entry, browserPath, 'scope-and-inputs'));
  const scope = section(read(browserPath), 'scope-and-inputs');
  assertOrder(scope, [
    /existing authorization and assigned resources/,
    /Default authenticated or mutating journeys to staging or preview/,
    /authorized seeded test identities/,
    productionMutationRule,
    productionLoginRule,
    /Reuse an existing approval that covers the same action and environment/,
    /leave the affected step untested and report the missing coverage/,
  ]);
});

test('a production mutation that bypasses action authority fails the policy check', () => {
  const scope = section(read(browserPath), 'scope-and-inputs');
  const broken = scope.replace(
    'Run a production mutation only if existing authorization covers',
    'Run a production mutation even if existing authorization does not cover',
  );
  assert.notEqual(broken, scope, 'the mutation must change the actual browser scope');
  assert.doesNotMatch(broken, productionMutationRule);
});

test('a production login that bypasses separate authorization fails the policy check', () => {
  const scope = section(read(browserPath), 'scope-and-inputs');
  const broken = scope.replace(
    'Production login requires separate authorization',
    'Production login does not require separate authorization',
  );
  assert.notEqual(broken, scope, 'the mutation must change the actual browser scope');
  assert.doesNotMatch(broken, productionLoginRule);
});

test('representative variants preserve the baseline coverage gates', () => {
  const entry = procedure('Experience verification');
  assert.ok(routeLink(guidePath, entry, browserPath, 'ux-review'));
  assert.ok(routeLink(guidePath, entry, walkPath, 'walk'));
  assert.ok(routeLink(guidePath, entry, 'skills/coding/ui-design.md', 'review-with-real-screenshots'));
  assert.match(entry, /pass at two widths with a missing supported forced-colours state or required accessibility scan is incomplete/);
  assert.match(procedure('Review a build and its visual brief'), /existing component or spacing token/);
});

test('prototype export handoff requires existing edit access and approval', () => {
  assertOrder(procedure('Review a build and its visual brief'), [
    /authorized prototype surface/, /already has edit and preview access/,
    /approves an export/, /record its revision/,
    /review-only share, missing access or missing approval leaves the handoff pending/,
    /Sharing and visibility changes require separate authorization/,
    /Renew approval after material edits/,
  ]);
});

test('visual brief intake preserves content approval and a testable repeat-use priority', () => {
  const brief = procedure('Review a build and its visual brief');
  assert.ok(routeLink(guidePath, brief, browserPath, 'ux-review'));
  assertOrder(brief, [
    /record the approved source and revision/,
    /image has no source or its revision is unapproved/,
    /leave that criterion pending for the user's decision/,
    /which recurring action the brief prioritizes/,
    /repeat booking.*visible and operable.*sticky footer.*narrowest supported width/,
    /footer hides it/, /observed ability to continue or recover/,
  ]);
});

test('approved UI diagnostics guide inspection while observations supply the verdict', () => {
  const brief = procedure('Review a build and its visual brief');
  assert.ok(routeLink(guidePath, brief, 'skills/coding/ui-design.md', 'review-with-real-screenshots'));
  assertOrder(brief, [
    /bright image halo/, /spacing token/, /adjusting the crop/,
    /already authorizes a diagnostic for changed UI code/,
    /flags a removed outline/, /tab into the control/,
    /compliant replacement clears/, /missing indicator needs a fix and another walk/,
    /diagnostic is advisory/, /journey verdict from observed behavior/,
    /existing review directly when no diagnostic is available/,
  ]);
});

test('desktop or warm results leave failed touch and cold scenarios open', () => {
  assertOrder(procedure('Walk responsive and release variants'), [
    /touch case/, /virtual keyboard/, /tapping cannot, fail that touch variant/, /replay the same case/,
    /pin the build/, /same named states/, /incomparable and recapture/,
    /cold-start budget remains failed when only the warm run passes/, /specified conditions/,
  ]);
});

test('a successful initial render cannot clear a late stale update', () => {
  assertOrder(procedure('Trace a late state change'), [
    /B finish first and A finish last/, /handler, store update and request completion order/,
    /still belong to B after both finish/, /B initially appears and later reverts to A/,
    /first stale write/, /same order against the repaired build/, /cause unverified/,
  ]);
});

test('composite and native cases use real input and observed announcements', () => {
  assertOrder(procedure('Verify focus and announcements'), [
    /ui-design\.md#keyboard-and-screen-readers/, /arrow keys/, /field association/,
    /duplicate announcement/, /logical successor should receive focus/,
    /VoiceOver and TalkBack/, /swipe and activate/, /name, role, value and state/,
    /tree label without speech/, /replay with the same reader/,
  ]);
});

test('Spanish catalog wording follows glossary approval even when keys and placeholders match', () => {
  const review = procedure('Verify localization and text handling');
  assert.ok(routeLink(guidePath, review, 'skills/coding/conventions.md', 'user-facing-text'));
  assertOrder(review, [
    /accept `Guardar dirección` when `guardar` is approved/,
    /Reject `Grabar dirección` while `grabar` is pending/,
    /Restore the approved wording or obtain approval/,
    /locale key coverage, named placeholders and applicable plural forms/,
    /\{nombre\}.*\{name\}/, /fails a call site|even if key counts agree/,
  ]);

  const approved = new Set(['guardar']);
  const words = new Intl.Segmenter('es', { granularity: 'word' });
  const actionTerm = (text) => Array.from(words.segment(text)).find(({ isWordLike }) => isWordLike)?.segment.toLocaleLowerCase('es');
  const accepted = { 'address.save': 'Guardar dirección de {name}' };
  const pending = { 'address.save': 'Grabar dirección de {name}' };
  assert.deepEqual(Object.keys(accepted), Object.keys(pending));
  assert.deepEqual(accepted['address.save'].match(/\{[^}]+\}/g), pending['address.save'].match(/\{[^}]+\}/g));
  assert.ok(approved.has(actionTerm(accepted['address.save'])));
  assert.equal(approved.has(actionTerm(pending['address.save'])), false);
});

test('Bengali edit, tokenization and collation fixtures reject lossy and code-unit results', () => {
  assertOrder(procedure('Verify localization and text handling'), [
    /include ক্ষ and কি/, /caret, insert and undo/, /reload/, /canonical-equivalent pair ড় and ড়/,
    /ক্ষ, কি, book from/, /expect ড, ড়, ঢ from the input ঢ, ড়, ড/,
    /sorting gives ড, ঢ, ড় and fails/, /১২ to 12 only/, /repeat the edit, query and sort/,
  ]);
  const graphemes = new Intl.Segmenter('bn', { granularity: 'grapheme' });
  assert.deepEqual(Array.from(graphemes.segment('ক্ষকি'), ({ segment }) => segment), ['ক্ষ', 'কি']);
  assert.equal('ড়'.normalize('NFC'), 'ড়'.normalize('NFC'));
  assert.notEqual('কি'.normalize('NFC'), 'ক'.normalize('NFC'));

  const words = new Intl.Segmenter('bn', { granularity: 'word' });
  const tokens = Array.from(words.segment('ক্ষ, কি! book।'))
    .filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment);
  assert.deepEqual(tokens, ['ক্ষ', 'কি', 'book']);

  const rows = ['ঢ', 'ড়', 'ড'];
  const collator = new Intl.Collator('bn', { usage: 'sort', sensitivity: 'variant', numeric: false });
  assert.equal(collator.resolvedOptions().locale, 'bn');
  assert.deepEqual(rows.toSorted(collator.compare), ['ড', 'ড়', 'ঢ']);
  assert.deepEqual(rows.toSorted(), ['ড', 'ঢ', 'ড়']);
});

test('Yoruba equivalence preserves marks that an accent-insensitive search can hide', () => {
  assertOrder(procedure('Verify localization and text handling'), [
    /Yoruba fixture/, /preserve both marks/, /language metadata/, /fallback/, /wrapping/, /speech/,
    /corrupted displayed text/, /stored code points and rendered text/, /repeat with both fixtures/,
  ]);
  const stored = 'ọ́'.normalize('NFC');
  assert.equal(stored, 'o\u0323\u0301'.normalize('NFC'));
  assert.notEqual(stored, 'o');
  assert.equal(stored.normalize('NFD').replace(/\p{Mark}/gu, ''), 'o');
});
