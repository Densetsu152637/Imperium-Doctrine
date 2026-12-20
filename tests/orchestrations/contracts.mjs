// Every orchestration's contract agrees with its script (header, meta, phases, profiles), and the set of orchestrations
// matches the library in plugin.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contractProblems, fixtureProblems, listOrchestrations, metaOf } from '../../scripts/orchestrations/contracts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const orchestrations = listOrchestrations(root);
// Return keys that only an early-return path carries (a failed plan read or scope agent). The 0.13.0 header comments
// do not list them, and the scripts are not edited here, so the header test names them as the known exceptions.
const EARLY_RETURN_ONLY = { 'review-changes': ['error'], 'swarm-roadmap': ['error'] };

/** The argument names in a script's header comment (the `args (...)` block, three-space entries only). */
export function headerArgs(source) {
  const lines = source.split('\n');
  const start = lines.findIndex((l) => /^ \* args \(/.test(l));
  if (start < 0) throw new Error('no `args (` block in the header');
  const names = [];
  for (let i = start + 1; i < lines.length && !/^ \* returns/.test(lines[i]); i++) {
    const match = lines[i].match(/^ \* {3}([A-Za-z]\w*) /);
    if (match) names.push(match[1]);
  }
  return names;
}

/** The text of a script's header returns block. */
export function headerReturns(source) {
  const start = source.indexOf(' * returns {');
  if (start < 0) throw new Error('no `returns {` block in the header');
  return source.slice(start, source.indexOf(' */', start));
}

test('the library in plugin.json is exactly the set of orchestrations', () => {
  const manifest = readJson(join(root, '.claude-plugin/plugin.json'));
  const fromManifest = manifest.workflows.map((p) => p.replace(/^\.\/workflows\//, '').replace(/\.js$/, '')).sort();
  assert.deepEqual(orchestrations, fromManifest);
  assert.equal(orchestrations.length, 7, 'the seven 0.13.0 scripts');
});

for (const name of orchestrations) {
  test(`${name}: contract is valid against its script, fixture and agent profiles`, () => {
    const dir = join(root, 'orchestrations', name);
    const contract = readJson(join(dir, 'contract.json'));
    const fixture = readJson(join(dir, 'fixture.json'));
    const source = readFileSync(join(root, contract.source), 'utf8');
    assert.deepEqual(contractProblems(contract, { name, source, root }), []);
    assert.deepEqual(fixtureProblems(fixture, contract), []);
    assert.equal(contract.source, `workflows/${name}.js`);
  });

  test(`${name}: the header comment names the contract's args and returns`, () => {
    const dir = join(root, 'orchestrations', name);
    const contract = readJson(join(dir, 'contract.json'));
    const source = readFileSync(join(root, contract.source), 'utf8');
    const headerNames = headerArgs(source).sort();
    const contractNames = Object.keys(contract.args.properties).sort();
    assert.deepEqual(contractNames, headerNames, 'args: the contract and the header list the same names');
    const block = headerReturns(source);
    for (const key of Object.keys(contract.returns.properties)) {
      if (EARLY_RETURN_ONLY[name]?.includes(key)) continue;
      assert.match(block, new RegExp(`\\b${key}\\b`), `returns: ${key} is in the contract but not in the header`);
    }
    for (const key of contract.returns.required) {
      assert.match(block, new RegExp(`\\b${key}\\b`), `returns: required ${key} is not in the header`);
    }
  });

  test(`${name}: the contract's phases are the script's meta phases, in order`, () => {
    const dir = join(root, 'orchestrations', name);
    const contract = readJson(join(dir, 'contract.json'));
    const source = readFileSync(join(root, contract.source), 'utf8');
    assert.deepEqual(contract.phases, metaOf(source).phases.map((p) => p.title));
  });
}

test('every contract declares tier-1 caps, read-only effects and no pushes, merges or PRs', () => {
  for (const name of orchestrations) {
    const contract = readJson(join(root, 'orchestrations', name, 'contract.json'));
    assert.equal(contract.effects.pushes, false, name);
    assert.equal(contract.effects.merges, false, name);
    assert.equal(contract.effects.opensPrs, false, name);
    if (name !== 'swarm-roadmap') assert.equal(contract.maxAgents['1'], 3, `${name}: tier 1 caps at 3 agents`);
  }
});
