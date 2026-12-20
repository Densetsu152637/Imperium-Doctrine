// Agent tiers and their Claude models: every shipped agent declares a canonical `tier:` (economy or specialist, never
// frontier as a default) and a `model:` that scripts/agent-models.mjs derives from it through the Claude tier map.
// The repo test reads the real agents/*.md files; the fixture tests pin each rule the script enforces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTierMap, syncAgentModels } from '../../scripts/agent-models.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAP_LINE = 'Claude tier map: Economy `haiku`, Specialist `sonnet`, Frontier `opus`;\n';

const agent = (name, tier, model) => [
  '---', `name: ${name}`, 'description: "Doctrine leaf: does work; returns x."',
  ...(tier === undefined ? [] : [`tier: ${tier}`]), ...(model === undefined ? [] : [`model: ${model}`]),
  '---', '# Agent', '', 'Role: leaf. Load when: x.', '',
].join('\n');

/** A temporary repository with the Claude tier map and the given agent files; removed after `fn` runs. */
function withFixture(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-models-'));
  try {
    mkdirSync(join(dir, 'guides'), { recursive: true });
    mkdirSync(join(dir, 'agents'), { recursive: true });
    writeFileSync(join(dir, 'guides/host-adapters.md'), `# H\n\n${MAP_LINE}`);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'agents', name), text);
    return fn(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('the Claude tier map is read from guides/host-adapters.md', () => {
  assert.deepEqual(readTierMap(root), { economy: 'haiku', specialist: 'sonnet', frontier: 'opus' });
});

test('every shipped agent has a canonical tier and a model derived from it', () => {
  const { problems } = syncAgentModels(root);
  assert.deepEqual(problems, []);
});

test('the shipped agents never default to frontier or opus', () => {
  const files = readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md'));
  assert.notEqual(files.length, 0);
  for (const f of files) {
    const text = readFileSync(join(root, 'agents', f), 'utf8');
    assert.doesNotMatch(text, /^tier: frontier$/m, f);
    assert.doesNotMatch(text, /^model: opus$/m, f);
  }
});

test('the economy agents are the haiku ones; the specialist agents are the sonnet ones', () => {
  const economy = ['explorer', 'validator', 'documenter', 'inspector', 'navigator', 'tester', 'model-scout'];
  const specialist = ['implementer', 'critic', 'debugger', 'researcher', 'analyst', 'architect', 'auditor', 'innovator'];
  for (const f of economy) assert.match(readFileSync(join(root, 'agents', `${f}.md`), 'utf8'), /^tier: economy\nmodel: haiku$/m, f);
  for (const f of specialist) assert.match(readFileSync(join(root, 'agents', `${f}.md`), 'utf8'), /^tier: specialist\nmodel: sonnet$/m, f);
});

test('a model that disagrees with its tier is reported, and --write fixes it', () => {
  withFixture({ 'implementer.md': agent('implementer', 'specialist', 'opus') }, (dir) => {
    const check = syncAgentModels(dir);
    assert.equal(check.problems.length, 1);
    assert.match(check.problems[0], /agents\/implementer\.md: `model: opus` disagrees with tier specialist, which maps to sonnet/);
    const fixed = syncAgentModels(dir, { write: true });
    assert.deepEqual(fixed.problems, []);
    assert.deepEqual(fixed.changed, ['agents/implementer.md']);
    assert.match(readFileSync(join(dir, 'agents/implementer.md'), 'utf8'), /^model: sonnet$/m);
  });
});

test('a missing model line is reported, and --write inserts it under the tier', () => {
  withFixture({ 'explorer.md': agent('explorer', 'economy') }, (dir) => {
    assert.match(syncAgentModels(dir).problems[0], /`model:` missing; tier economy maps to haiku/);
    syncAgentModels(dir, { write: true });
    const text = readFileSync(join(dir, 'agents/explorer.md'), 'utf8');
    assert.match(text, /^tier: economy\nmodel: haiku\n/m);
  });
});

test('a missing tier is reported and not fixed by --write', () => {
  withFixture({ 'critic.md': agent('critic', undefined, 'sonnet') }, (dir) => {
    const r = syncAgentModels(dir, { write: true });
    assert.deepEqual(r.changed, []);
    assert.match(r.problems[0], /`tier` missing \(must be economy or specialist\)/);
  });
});

test('a frontier default is reported, never written', () => {
  withFixture({ 'architect.md': agent('architect', 'frontier', 'opus') }, (dir) => {
    const r = syncAgentModels(dir, { write: true });
    assert.deepEqual(r.changed, []);
    assert.match(r.problems[0], /`tier: frontier` is not allowed as a default/);
  });
});

test('an unknown tier value is reported', () => {
  withFixture({ 'tester.md': agent('tester', 'fable', 'haiku') }, (dir) => {
    assert.match(syncAgentModels(dir).problems[0], /`tier: fable` is not economy or specialist/);
  });
});
