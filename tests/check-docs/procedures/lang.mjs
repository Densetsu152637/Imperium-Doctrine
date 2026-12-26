import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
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

function routeRow(index, trigger, load) {
  const rows = subsection(index, 'Leaf index', load).split(/\r?\n/).filter((line) => line.startsWith('| ' + trigger));
  assert.equal(rows.length, 1, 'expected one row for trigger: ' + trigger);
  return rows[0];
}

function routeTask(role, trigger, load = read) {
  const direct = role === 'root' ? 'workflows/AGENTS.root.md' : 'workflows/AGENTS.leaf.md';
  const start = follow('AGENTS.md', links(load('AGENTS.md')).find((href) => href === direct), load);
  const index = role === 'root'
    ? follow(start, links(subsection(start, 'Owner index', load)).find((href) => href.endsWith('#leaf-index')), load)
    : start;
  const routeCell = routeRow(index, trigger, load).split('|')[2];
  const directLinks = links(routeCell).map((href) => follow(index, href, load));
  const coding = routeCell.match(/`doctrine:coding` \(([^)]+)\)/);
  if (!coding) return directLinks;
  const sections = coding[1].split(/;\s*/);
  const standards = sections.includes('Apply these rules') ? links(subsection(codingOwner, 'Apply these rules', load)) : [];
  const support = links(load(codingOwner)).filter((href) => sections.some((name) => href === name + '.md'));
  return [...directLinks, ...[...standards, ...support].map((href) => follow(codingOwner, href, load))];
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
    const writing = 'skills/coding/writing.md';
    const original = routeTask(role, docsReview);
    assert.ok(original.includes(writing), 'the Docs row must load writing');
    assert.ok(!original.includes(guide), 'the Docs row must exclude the language guide');

    const row = routeRow(leafIndex, docsReview, read);
    const mutated = row.replace(/\s*\|$/, ' and [language review](../skills/coding/languages/README.md) |');
    assert.notEqual(mutated, row, 'the intended Docs row must change');
    const changed = (path) => path === leafIndex ? read(path).replace(row, mutated) : read(path);
    assert.equal(routeRow(leafIndex, docsReview, changed), mutated, 'the mutation must target the loaded Docs row');

    const selected = routeTask(role, docsReview, changed);
    assert.ok(selected.includes(writing), 'the mutation must keep writing');
    assert.ok(selected.includes(guide), 'the mutation must reveal an erroneous language load');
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
  return rows.filter((line) => /^ {2}\| [A-D] \|/.test(line)).map((line) => {
    const [, chain, precision, raw, display] = line.split('|').map((cell) => cell.trim());
    return { chain, precision, raw, display };
  });
}

function exampleSource(path, heading) {
  const text = subsection(path, heading, read);
  const source = text.match(/\x60\x60\x60typescript\s+([\s\S]*?)\x60\x60\x60/)?.[1];
  assert.ok(source, 'missing TypeScript example in ' + path);
  return source;
}

function loadTypeScriptExample(source) {
  const js = stripTypeScriptTypes(source);
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}

const tokenGuide = 'skills/coding/languages/solidity.md';
const tokenSource = exampleSource(tokenGuide, 'Token balance display');
const { formatTokenBalance } = await loadTypeScriptExample(tokenSource);
const byChainAndContract = (chain, contract) => chain + '/' + contract;
const byContract = (_chain, contract) => contract;

function displaysFor(fixtures, format, cacheKey, rawValue, lookupFailure) {
  const cache = new Map();
  return fixtures.map((fixture) => {
    const key = cacheKey(fixture.chain, 'same-offline-contract');
    const found = fixture.precision === 'lookup failed'
      ? { ok: false, failure: lookupFailure }
      : { ok: true, decimals: Number(fixture.precision) };
    const precision = cache.get(key) ?? found;
    const result = format(rawValue(fixture.raw), precision);
    if (result.status === 'available') cache.set(key, precision);
    return result;
  });
}

test('the linked token display example distinguishes chain mix-ups from precision loss', () => {
  const target = links(subsection(guide, 'Check failure behavior', read))
    .find((href) => href === 'solidity.md#token-balance-display');
  assert.ok(target, 'the language fixture must route to the token display example');
  assert.equal(follow(guide, target, read), tokenGuide);

  const cases = assetFixtures().filter(({ chain }) => chain === 'A' || chain === 'B');
  assert.equal(cases.length, 2);
  for (const ordered of [cases, cases.toReversed()]) {
    const expected = ordered.map(({ display }) => ({ status: 'available', display }));
    assert.deepEqual(displaysFor(ordered, formatTokenBalance, byChainAndContract, BigInt), expected);
    const [first, second] = displaysFor(ordered, formatTokenBalance, byContract, BigInt);
    assert.deepEqual(first, expected[0]);
    assert.notDeepEqual(second, expected[1]);
    const [rounded] = displaysFor(ordered, formatTokenBalance, byChainAndContract, (raw) => BigInt(Number(raw)));
    assert.notDeepEqual(rounded, expected[0]);
  }
});

function assertWithheldDisplay(format) {
  const cases = assetFixtures().filter(({ chain }) => chain !== 'B');
  assert.deepEqual(cases.map(({ chain }) => chain), ['A', 'C', 'D']);
  const lookupFailure = new Error('offline metadata clock expired');
  const [valid, missing, invalid] = displaysFor(cases, format, byChainAndContract, BigInt, lookupFailure);
  assert.equal(valid.display, cases[0].display);
  assert.equal(missing.status, cases[1].display, 'missing metadata must withhold display');
  assert.equal(missing.failure, lookupFailure, 'the original lookup failure must be carried by identity');
  assert.ok(!Object.hasOwn(missing, 'display'), 'missing metadata must not emit a scaled amount');
  assert.equal(invalid.status, cases[2].display, 'invalid scale must withhold display');
  assert.ok(invalid.failure instanceof RangeError, 'invalid scale must carry a validation failure');
  assert.ok(!Object.hasOwn(invalid, 'display'), 'invalid scale must not emit a scaled amount');
}

test('the documented token example withholds scaled output after lookup or validation failure', () => {
  assertWithheldDisplay(formatTokenBalance);
});

test('changing the documented token example to guess or discard the cause fails its trace', async () => {
  const branch = "if (!precision.ok) return { status: 'withheld', failure: precision.failure };";
  assert.ok(tokenSource.includes(branch), 'expected metadata failure branch');
  const guessing = tokenSource.replace(branch, "if (!precision.ok) return { status: 'available', display: (raw / 10n ** 18n).toString() };");
  const discarding = tokenSource.replace(branch, "if (!precision.ok) return { status: 'withheld', failure: new Error('precision unavailable') };");
  const guessed = await loadTypeScriptExample(guessing);
  const discarded = await loadTypeScriptExample(discarding);
  assert.throws(() => assertWithheldDisplay(guessed.formatTokenBalance), /missing metadata must withhold display/);
  assert.throws(() => assertWithheldDisplay(discarded.formatTokenBalance), /original lookup failure must be carried by identity/);
});

const scriptGuide = 'skills/coding/languages/typescript-javascript.md';
const { ReportLoadError, InvalidReportId, assertReportId, loadReport } = await loadTypeScriptExample(
  exampleSource(scriptGuide, 'Failure contracts')
);

test('the documented TypeScript service fulfills on success and rejects with a typed cause', async () => {
  assert.equal(await loadReport('Q1', async (id) => 'report ' + id), 'report Q1');
  const unknown = { kind: 'offline' };
  await assert.rejects(loadReport('Q1', () => Promise.reject(unknown)), (error) => {
    assert.ok(error instanceof ReportLoadError);
    assert.equal(error.cause, unknown);
    return true;
  });
  const known = new ReportLoadError('already classified');
  await assert.rejects(loadReport('Q1', () => Promise.reject(known)), (error) => error === known);
});

test('the documented TypeScript assertion accepts valid input and throws the documented error for invalid input', () => {
  assert.doesNotThrow(() => assertReportId('Q1'));
  assert.throws(() => assertReportId(''), InvalidReportId);
  assert.throws(() => assertReportId(42), InvalidReportId);
});

function elmishCase() {
  const [fsharp] = chooseLanguage('F#');
  const workload = subsection(fsharp, 'Workloads', read);
  const procedure = subsection(fsharp, 'Fable and Elmish', read);
  assert.ok(workload.includes(procedure), 'the Elmish path must stay within F# workloads');
  assert.match(procedure, /when the affected project uses Fable and Elmish for its client/);
  assert.match(procedure, /Server-only F# uses/);
  assert.match(workload, /Giraffe, Saturn or Falco on ASP\.NET Core/);
  const source = procedure.match(/\x60\x60\x60fsharp\s+([\s\S]*?)\x60\x60\x60/)?.[1];
  assert.ok(source, 'missing Elmish source example');
  return { source, procedure };
}

// These checks read the actual guide example and trace. The target project
// owns compilation, update behavior, render spies and browser scheduling.
function checkElmishBoundaries(source) {
  const [update, view] = source.split(/^let view /m);
  assert.ok(view, 'expected a view after update');
  assert.match(update, /\| OpenDetails ->\s+let token = model\.NextTimer\s+\{ Page = Details; NextTimer = token \+ 1; PendingTimer = Some token; Ready = false \},\s+startTimer token/);
  assert.match(update, /\| NavigateAway ->\s+\{ model with Page = Summary; PendingTimer = None; Ready = false \}, Cmd\.none/);
  assert.match(update, /\| TimerElapsed token when model\.Page = Details && model\.PendingTimer = Some token ->/, 'late completion must match the active identity');
  assert.match(update, /\{ model with PendingTimer = None; Ready = true \}, Cmd\.none\s+\| TimerElapsed _ ->\s+model, Cmd\.none/);
  assert.doesNotMatch(view, /\b(?:startTimer|Cmd\.|Async\.Start)\b/, 'rendering must not start timer work');
  assert.match(view, /render label \(fun \(\) -> dispatch NavigateAway\)\s*$/);
  assert.equal([...view.matchAll(/\bdispatch\b/g)].length, 2, 'view may dispatch only from the registered event handler');
}

test('the F# guide opts Elmish clients into a guarded update and an effect-free view', () => {
  const { source } = elmishCase();
  checkElmishBoundaries(source);
  const stale = source.replace(' && model.PendingTimer = Some token', '');
  assert.notEqual(stale, source);
  assert.throws(() => checkElmishBoundaries(stale), /late completion must match the active identity/);
  const eager = source.replace('    render label', '    startTimer 1 |> ignore\n    render label');
  assert.notEqual(eager, source);
  assert.throws(() => checkElmishBoundaries(eager), /rendering must not start timer work/);
  const automatic = source.replace('    render label', '    dispatch NavigateAway\n    render label');
  assert.notEqual(automatic, source);
  assert.throws(() => checkElmishBoundaries(automatic), /only from the registered event handler/);
});

test('the documented Elmish trace separates late completion after navigation from current completion', () => {
  const { procedure } = elmishCase();
  const rows = procedure.split(/\r?\n/).filter((line) => /^\| (?:OpenDetails|NavigateAway|TimerElapsed \d+) \|/.test(line));
  const trace = rows.map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
  assert.deepEqual(trace, [
    ['OpenDetails', 'Waiting', '1', '1'],
    ['NavigateAway', 'Summary', 'none', 'none'],
    ['TimerElapsed 1', 'Summary', 'none', 'none'],
    ['OpenDetails', 'Waiting', '2', '2'],
    ['TimerElapsed 1', 'Waiting', '2', 'none'],
    ['TimerElapsed 2', 'Ready', 'none', 'none'],
  ]);
});
