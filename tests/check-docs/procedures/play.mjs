import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectAnchors, LINK_RE, linkRel, parseFrontmatter } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(new URL(path, new URL('../../../', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const skillPath = 'skills/user-journeys/SKILL.md';
const walkPath = 'skills/user-journeys/walkthrough.md';
const authoringAnchor = 'create-and-playtest-an-original-game';
const skill = read(skillPath);
const walk = read(walkPath);

function hasRoute(path, line, target, anchor) {
  return [...line.matchAll(LINK_RE)].some(([, raw]) => (
    linkRel(root, path, raw) === target && raw.split('#')[1] === anchor
  ));
}

function creationRoute(text) {
  const condition = text.split('\n').find((line) => line.startsWith("For a request to make an original playable graphical game, including when no build exists yet,"));
  return Boolean(condition && hasRoute(skillPath, condition.split('. ')[0], walkPath, authoringAnchor));
}

test('PLAY: root and leaf UI entry points reach original game authoring before a build exists', () => {
  const leafPath = 'workflows/AGENTS.leaf.md';
  const rootPath = 'workflows/AGENTS.root.md';
  const leaf = read(leafPath);
  const rootGuide = read(rootPath);
  assert.ok(collectAnchors(leaf).has('leaf-index'));
  assert.match(leaf, /^\| UI implementation, tweak or review; journey walks \| `doctrine:user-journeys` \|$/m);
  assert.match(rootGuide, /^\| UI work \(dispatch, acceptance\) \| `doctrine:user-journeys` \|/m);
  assert.ok(hasRoute(rootPath, rootGuide, leafPath, 'leaf-index'));
  assert.equal(parseFrontmatter(skill)?.name, 'user-journeys');
  assert.ok(creationRoute(skill));
  assert.ok(collectAnchors(walk).has(authoringAnchor));
});

test('PLAY: existing verification, engine review and broken authoring routes do not select creation', () => {
  const procedure = skill.split('\n## Create an original playable game\n')[1]?.split('\n## ')[0];
  assert.ok(procedure);
  const [, existing, engine] = procedure.trim().split('\n\n');
  assert.match(existing, /^A request to verify an existing build/);
  assert.ok(hasRoute(skillPath, existing, walkPath, 'walk'));
  assert.match(engine, /^An isolated scene or engine code review/);
  assert.ok(hasRoute(skillPath, engine, 'skills/coding/SKILL.md', undefined));
  assert.equal(creationRoute(existing), false);
  assert.equal(creationRoute(engine), false);

  const dropLink = skill.replace(/\[Create and playtest an original game\]\(walkthrough\.md#[^)]+\)/, 'Create and playtest an original game');
  const wrongAnchor = skill.replace(`walkthrough.md#${authoringAnchor}`, 'walkthrough.md#walk');
  assert.notEqual(dropLink, skill);
  assert.notEqual(wrongAnchor, skill);
  assert.equal(creationRoute(dropLink), false);
  assert.equal(creationRoute(wrongAnchor), false);
});

const freeformHeading = 'Example of freeform play';
const relayHeading = 'Example of a short puzzle playtest';

function assertStagedExamples(examples) {
  const freeform = examples.find((example) => example.startsWith(freeformHeading + '\n'));
  const relay = examples.find((example) => example.startsWith(relayHeading + '\n'));
  assert.ok(freeform, 'missing freeform example');
  assert.ok(relay, 'missing relay example');
  assert.match(freeform, /clears the original tile and leaves play active/);
  assert.match(freeform, /can satisfy the journey without a victory or loss screen/);
  assert.match(relay, /staged rendered playtest, replay both relay endings and restart after each/);
}

test('PLAY: staged freeform goals need only applicable endings and the relay retains both replays', () => {
  const authoring = walk.split('\n## Create and playtest an original game\n')[1]?.split('\n## ')[0];
  assert.ok(authoring);
  const staged = authoring.split('\n').find((line) => line.startsWith('5. Export'));
  assert.match(staged, /actual player inputs to demonstrate the documented player goal/);
  assert.match(staged, /For games with endings, play each applicable ending/);
  assert.match(staged, /Exercise supported restart or reset paths/);

  const examples = authoring.split(/^### /m).slice(1);
  assertStagedExamples(examples);
  assertStagedExamples(examples.toReversed());
  assert.throws(
    () => assertStagedExamples(examples.filter((example) => !example.startsWith(freeformHeading + '\n'))),
    /missing freeform example/,
  );
  assert.throws(
    () => assertStagedExamples(examples.filter((example) => !example.startsWith(relayHeading + '\n'))),
    /missing relay example/,
  );
});

// The staged fixture exercises game state and asset resolution only. This command-line entry has no rendered UI.
const relayEntry = `import { readFileSync } from 'node:fs';

const board = JSON.parse(readFileSync(new URL('./board.json', import.meta.url), 'utf8'));
const initial = { selection: [], attempts: board.attempts, outcome: 'playing' };
const total = (state) => state.selection.reduce((sum, cell) => sum + cell, 0);

function act(state, action) {
  if (action === 'restart') return initial;
  if (state.outcome !== 'playing') return state;
  if (action === 'pulse') {
    if (total(state) === board.target) return { ...state, outcome: 'won' };
    const attempts = state.attempts - 1;
    return { ...state, attempts, outcome: attempts ? 'playing' : 'lost' };
  }
  const cell = Number(action);
  if (!board.cells.includes(cell)) return state;
  const selection = state.selection.includes(cell)
    ? state.selection.filter((selected) => selected !== cell)
    : [...state.selection, cell];
  return { ...state, selection };
}

function observe(state) {
  process.stdout.write(JSON.stringify([state.selection, total(state), state.attempts, state.outcome]) + '\\n');
  return state;
}

process.argv.slice(2).reduce((state, action) => observe(act(state, action)), observe(initial));
`;

function stageRelay(context) {
  const base = mkdtempSync(join(tmpdir(), 'doctrine-play-'));
  context.after(() => rmSync(base, { recursive: true, force: true }));
  const exported = join(base, 'export');
  const cleanCwd = join(base, 'player');
  mkdirSync(exported);
  mkdirSync(cleanCwd);
  const asset = join(exported, 'board.json');
  const entry = join(exported, 'relay.mjs');
  writeFileSync(asset, JSON.stringify({ cells: [1, 2, 3], target: 4, attempts: 2 }));
  writeFileSync(entry, relayEntry);
  const play = (...actions) => spawnSync(process.execPath, [entry, ...actions], {
    cwd: cleanCwd, encoding: 'utf8', timeout: 5000,
  });
  return { asset, play };
}

test('PLAY: the staged relay wins, loses and restarts from both endings', (context) => {
  const { play } = stageRelay(context);
  const run = play('1', '3', 'pulse', 'restart', '2', 'pulse', 'pulse', 'restart', '1', '3', 'pulse');
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  const states = run.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(states, [
    [[], 0, 2, 'playing'],
    [[1], 1, 2, 'playing'],
    [[1, 3], 4, 2, 'playing'],
    [[1, 3], 4, 2, 'won'],
    [[], 0, 2, 'playing'],
    [[2], 2, 2, 'playing'],
    [[2], 2, 1, 'playing'],
    [[2], 2, 0, 'lost'],
    [[], 0, 2, 'playing'],
    [[1], 1, 2, 'playing'],
    [[1, 3], 4, 2, 'playing'],
    [[1, 3], 4, 2, 'won'],
  ]);
});

test('PLAY: a missing staged board blocks play despite the entry point being present', (context) => {
  const { asset, play } = stageRelay(context);
  unlinkSync(asset);
  const run = play('1', '3', 'pulse');
  assert.ifError(run.error);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /ENOENT[\s\S]*board\.json/);
  assert.equal(run.stdout, '');
});
