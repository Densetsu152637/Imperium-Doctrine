import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { collectAnchors, LINK_RE, linkRel, section } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const guide = 'skills/coding/languages/README.md';
const codingOwner = 'skills/coding/SKILL.md';
const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const links = (text) => Array.from(text.matchAll(LINK_RE), (match) => match[1]);

function follow(source, href, load) {
  const path = linkRel(root, source, href);
  assert.ok(path, 'unresolved local link: ' + href);
  const anchor = href.split('#')[1];
  if (anchor) assert.ok(collectAnchors(load(path)).has(anchor), 'unresolved anchor: ' + href);
  return path;
}

function subsection(path, heading, load) {
  const selected = section(load(path), heading);
  assert.ok(selected, 'missing section: ' + heading + ' in ' + path);
  return selected.lines.join('\n');
}

function routeTask(role, trigger, load = read) {
  const direct = role === 'root' ? 'workflows/AGENTS.root.md' : 'workflows/AGENTS.leaf.md';
  const start = follow('AGENTS.md', links(load('AGENTS.md')).find((href) => href === direct), load);
  const index = role === 'root'
    ? follow(start, links(subsection(start, 'Owner index', load)).find((href) => href.endsWith('#leaf-index')), load)
    : start;
  const rule = subsection(index, 'Leaf index', load).split(/\r?\n/).find((line) => line.startsWith('| ' + trigger));
  assert.ok(rule, 'missing trigger: ' + trigger);
  const routeCell = rule.split('|')[2];
  const directLinks = links(routeCell).map((href) => follow(index, href, load));
  const coding = routeCell.match(/`doctrine:coding` \(([^)]+)\)/);
  if (!coding) return directLinks;
  const sections = coding[1].split(/;\s*/);
  const standards = sections.filter((heading) => heading === 'Apply these rules').map((heading) => subsection(codingOwner, heading, load));
  return [...directLinks, ...standards.flatMap((text) => links(text).map((href) => follow(codingOwner, href, load)))];
}

function chooseLanguage(name, load = read) {
  const steps = subsection(guide, 'Choose the review check', load).split(/\r?\n/);
  const selection = links(steps.find((line) => /^2\. /.test(line)));
  assert.deepEqual(selection, ['#index'], 'language selection must route through the index alone');
  const index = follow(guide, selection[0], load);
  const row = subsection(index, 'Index', load).split(/\r?\n/).find((line) => line.startsWith('| ' + name + ' |'));
  assert.ok(row, 'missing language: ' + name);
  return links(row).map((href) => follow(guide, href, load)).toSorted();
}

function chooseScriptGuides(file, isReact, load = read) {
  const role = load(guide).split(/\r?\n/).find((line) => line.startsWith('Role:'));
  const clauses = role.match(/A React file \(([^)]+)\) loads both ([^;]+); plain (.+?) loads only (.+)/);
  assert.ok(clauses, 'React and plain script routes must both be stated');
  const [, reactInputs, reactGuides, plainInputs, plainGuides] = clauses;
  const extension = file.slice(file.lastIndexOf('.'));
  const hasExtension = (inputs) => Array.from(inputs.matchAll(/\x60(\.[a-z]+)\x60/g), (match) => match[1]).includes(extension);
  const react = hasExtension(reactInputs) && (isReact || !hasExtension(plainInputs));
  assert.ok(react || hasExtension(plainInputs), 'script extension has no declared route: ' + extension);
  const declared = Array.from((react ? reactGuides : plainGuides).matchAll(/[a-z0-9-]+\.md/g), (match) => follow(guide, match[0], load)).toSorted();
  const selected = chooseLanguage(react ? 'React (JSX, TSX)' : 'TypeScript, JavaScript', load);
  assert.deepEqual(selected, declared, 'Role line and index disagree on guide selection for ' + file);
  return selected;
}

const sourceReview = 'Changing or reviewing code';
const docsReview = 'Docs, specs, reports';
const leafIndex = 'workflows/AGENTS.leaf.md';

for (const role of ['root', 'leaf']) {
  test(role + ' routes a Go contract review to Go conventions and excludes a prose edit', () => {
    assert.ok(routeTask(role, sourceReview).includes(guide));
    const selected = chooseLanguage('Go');
    assert.deepEqual(selected, ['skills/coding/languages/go.md']);
    assert.ok(collectAnchors(read(selected[0])).has('conventions'));
    assert.ok(!routeTask(role, docsReview).includes(guide));
  });

  test(role + ' route test catches a docs-only task incorrectly loading language rules', () => {
    const changed = (path) => path === leafIndex
      ? read(path).replace('(writing; onboarding)', '(writing; onboarding; Apply these rules)')
      : read(path);
    assert.ok(routeTask(role, docsReview, changed).includes(guide));
  });
}

const typescript = 'skills/coding/languages/typescript-javascript.md';
const react = 'skills/coding/languages/react.md';
const scriptReviews = [
  ['tools/queue.ts', false, [typescript]],
  ['tools/queue.js', false, [typescript]],
  ['components/useQueue.ts', true, [react, typescript]],
  ['components/useQueue.js', true, [react, typescript]],
  ['components/Queue.tsx', false, [react, typescript]],
  ['components/Queue.jsx', false, [react, typescript]],
];

for (const role of ['root', 'leaf']) {
  test(role + ' selects the complete plain script and React guide sets', () => {
    assert.ok(routeTask(role, sourceReview).includes(guide));
    for (const [file, isReact, expected] of scriptReviews) {
      assert.deepEqual(chooseScriptGuides(file, isReact), expected, file);
    }
  });
}

test('an additional live guide link in the Go row is observed as an incorrect selection', () => {
  const changed = (path) => path === guide
    ? read(path).replace('| Go | [go.md](go.md) |', '| Go | [go.md](go.md), [c.md](c.md) |')
    : read(path);
  assert.deepEqual(chooseLanguage('Go', changed), ['skills/coding/languages/c.md', 'skills/coding/languages/go.md']);
});

test('a valid React link in the plain script row violates the plain script contract', () => {
  const changed = (path) => path === guide
    ? read(path).replace('[typescript-javascript.md](typescript-javascript.md) |', '[typescript-javascript.md](typescript-javascript.md), [react.md](react.md) |')
    : read(path);
  assert.throws(() => chooseScriptGuides('tools/queue.ts', false, changed), /Role line and index disagree/);
});

test('removing either script condition breaks agreement with the declared guide set', () => {
  const lostReactGuide = (path) => path === guide
    ? read(path).replace('loads both react.md and typescript-javascript.md;', 'loads both typescript-javascript.md;')
    : read(path);
  const lostPlainRule = (path) => path === guide
    ? read(path).replace(/; plain [^\r\n]*/, '.')
    : read(path);
  assert.throws(() => chooseScriptGuides('components/useQueue.ts', true, lostReactGuide), /Role line and index disagree/);
  assert.throws(() => chooseScriptGuides('tools/queue.ts', false, lostPlainRule), /React and plain script routes must both be stated/);
});

test('an unconditional extra guide in the selector changes the review decision', () => {
  const changed = (path) => path === guide
    ? read(path).replace('Use the [Index](#index)', 'Use the [Index](#index) and [C++](cpp.md)')
    : read(path);
  assert.throws(() => chooseLanguage('Go', changed), /language selection must route through the index alone/);
});

test('the review role reaches the C++ guide through the critic profile', () => {
  const profile = 'agents/critic.md';
  const href = links(read(profile)).find((target) => target.endsWith('/languages/README.md'));
  assert.equal(follow(profile, href, read), guide);
  assert.deepEqual(chooseLanguage('C++'), ['skills/coding/languages/cpp.md']);
});

function assetFixtures() {
  const rows = subsection(guide, 'Check failure behavior', read).split(/\r?\n/);
  return rows.filter((line) => /^ {2}\| [AB] \|/.test(line)).map((line) => {
    const [, chain, precision, raw, display] = line.split('|').map((cell) => cell.trim());
    return { chain, precision: Number(precision), raw, display };
  });
}

// Evaluate the documented sample by scaling digit strings using fixture metadata.
// The deliberately faulty modes model the two mistakes the procedure asks reviewers to seed.
function displayFixture(fixtures, cacheKey, rawDigits) {
  const cache = new Map();
  return fixtures.map(({ chain, precision, raw }) => {
    const key = cacheKey(chain, 'same-offline-contract');
    if (!cache.has(key)) cache.set(key, precision);
    const places = cache.get(key);
    const digits = rawDigits(raw).padStart(places + 1, '0');
    return digits.slice(0, -places) + '.' + digits.slice(-places);
  });
}

test('token display controls distinguish chain mix-ups from precision loss', () => {
  const cases = assetFixtures();
  assert.equal(cases.length, 2);
  const byChainAndContract = (chain, contract) => chain + '/' + contract;
  const byContract = (_chain, contract) => contract;
  for (const ordered of [cases, cases.toReversed()]) {
    const expected = ordered.map(({ display }) => display);
    assert.deepEqual(displayFixture(ordered, byChainAndContract, String), expected);
    const [first, second] = displayFixture(ordered, byContract, String);
    assert.equal(first, expected[0]);
    assert.notEqual(second, expected[1]);
    const [rounded] = displayFixture(ordered, byChainAndContract, (raw) => String(Number(raw)));
    assert.notEqual(rounded, expected[0]);
  }
});
