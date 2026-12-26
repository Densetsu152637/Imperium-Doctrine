import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const guide = read('skills/user-journeys/SKILL.md');
const browser = read('skills/browser-verification/SKILL.md');

function assertOrder(text, expressions) {
  expressions.reduce((offset, expression) => {
    const match = expression.exec(text.slice(offset));
    assert.ok(match, `missing or out of order: ${expression}`);
    return offset + match.index + match[0].length;
  }, 0);
}

function procedure(heading) {
  const sections = guide.split(/^#{2,3} /m);
  const section = sections.find((text) => text.startsWith(`${heading}\n`) || text.startsWith(`${heading}\r\n`));
  assert.ok(section, `missing procedure: ${heading}`);
  return section;
}

test('an accessibility-only review reaches experience verification from root and leaf', () => {
  const root = read('workflows/AGENTS.root.md');
  const leaf = read('workflows/AGENTS.leaf.md');
  assert.match(root, /\| UI work \(dispatch, acceptance\) \| `doctrine:user-journeys`/);
  assert.match(root, /\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(leaf, /\| UI implementation, tweak or review; journey walks \| `doctrine:user-journeys`/);
  assert.match(leaf, /\| Interactive journeys \| `doctrine:browser-verification`/);
  assert.match(browser, /accessibility or localization review beyond functional journeys/);
  assert.match(browser, /user-journeys\/walkthrough\.md/);
  assert.match(guide, /\]\(#experience-verification\)/);
  assert.match(procedure('Experience verification'), /standalone usability, accessibility or localization walkthroughs/);
});

test('a locale-only catalog review leaves rendered verdicts open and logic-only edits need no journey', () => {
  assert.match(procedure('Experience verification'), /static catalog or Unicode fixture review.*rendered results unverified/);
  assert.match(procedure('When a journey is required'), /No UI impact \(logic behind an unchanged interface\) needs none/);
});

test('a prototype handoff and the live brief require separate observations', () => {
  assertOrder(procedure('Review a build and its visual brief'), [
    /edit and preview/, /approved export revision/, /record the pending handoff/,
    /verdict and evidence for each/, /below a sticky footer/, /journeys and users affected/,
    /bright halo/, /adjust the optical inset or crop/,
    /flags a removed outline/, /tab into the control/, /visible replacement.*clears the flag/, /missing indicator needs a fix and another walk/,
  ]);
});

test('a desktop pass or warm run cannot clear a failed responsive or cold variant', () => {
  assertOrder(procedure('Walk responsive and release variants'), [
    /supported browser engines/, /keyboard and touch/, /fail that variant/, /same device class/,
    /pin the build/, /same named states/, /incomparable and recapture/,
    /warm run under budget does not clear a failing cold-start budget/, /specified conditions/,
  ]);
});

test('a successful initial render cannot clear a late stale update', () => {
  assertOrder(procedure('Trace a late state change'), [
    /B finish first and A finish last/, /handler, store update and request completion order/,
    /still belong to B after both finish/, /B initially appears and later reverts to A/,
    /first stale write/, /same order against the repaired build/, /cause unverified/,
  ]);
});

test('native semantics and web focus require the equivalent real input and observed result', () => {
  assertOrder(procedure('Verify focus and announcements'), [
    /ui-design\.md#keyboard-and-screen-readers/, /arrows move the active option/,
    /associated with the field and announced once/, /opener was removed.*logical successor/,
    /VoiceOver and TalkBack/, /name, role, value and state/, /Activate, correct and close/,
    /label present in the tree without speech/, /replay with the same reader/,
  ]);
});

test('catalog key parity cannot clear a mismatched placeholder', () => {
  assertOrder(procedure('Verify localization and text handling'), [
    /approved and pending glossary terms/, /plural branches/, /formatter/, /including a fallback/,
    /\{name\}.*\{nombre\}/, /fail even when key counts match/, /Restore the placeholder/,
    /approval for pending terms/, /rerun catalog checks and affected views/,
  ]);
});

test('Bengali fixtures retain a conjunct and vowel sign and expose a lossy comparison', () => {
  assertOrder(procedure('Verify localization and text handling'), [
    /include ক্ষ and কি/, /caret, insert and undo/, /reload/, /canonical-equivalent pair ড় and ড় normalizes and matches/,
    /locale-aware boundaries/, /Bengali collation/, /১২ to 12 only/, /characters are dropped/,
    /repeat the edit, query and sort/,
  ]);
  const segmenter = new Intl.Segmenter('bn', { granularity: 'grapheme' });
  assert.deepEqual(Array.from(segmenter.segment('ক্ষকি'), ({ segment }) => segment), ['ক্ষ', 'কি']);
  assert.equal('ড়'.normalize('NFC'), 'ড়'.normalize('NFC'));
  assert.notEqual('কি'.normalize('NFC'), 'ক'.normalize('NFC'));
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
