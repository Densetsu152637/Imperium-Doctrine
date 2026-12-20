// Every orchestration's contract agrees with its script (header, meta, phases, profiles), and the set of orchestrations
// matches the library in plugin.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrchestration, contractProblems, fixtureProblems, listOrchestrations, metaOf, runOrchestration, traceProblems } from '../../scripts/orchestrations/contracts.mjs';
import { parseLiteral } from '../../scripts/check-docs/workflow-scripts.mjs';
import { valueProblems } from '../../scripts/orchestrations/schema.mjs';
import { runWorkflow } from '../../scripts/orchestrations/trace.mjs';
import { copyLibrary, editCopy } from './library.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const orchestrations = listOrchestrations(root);

/**
 * The keys written twice in one JSON object. JSON.parse keeps the last of two equal keys without a word, so a second
 * definition silently replaces the first. The text must already be valid JSON.
 */
export function duplicateKeys(text) {
  const duplicates = [];
  const scopes = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      let end = i + 1;
      while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      end += 1;
      const top = scopes[scopes.length - 1];
      if (top?.object && top.expectKey) {
        const key = JSON.parse(text.slice(i, end));
        if (top.keys.has(key)) duplicates.push(key);
        top.keys.add(key);
        top.expectKey = false;
      }
      i = end;
    } else if (ch === '{') {
      scopes.push({ object: true, expectKey: true, keys: new Set() });
      i++;
    } else if (ch === '[') {
      scopes.push({ object: false, expectKey: false, keys: null });
      i++;
    } else if (ch === '}' || ch === ']') {
      scopes.pop();
      i++;
    } else {
      if (ch === ',' && scopes[scopes.length - 1]?.object) scopes[scopes.length - 1].expectKey = true;
      i++;
    }
  }
  return duplicates;
}

/** The argument names in a script's header comment (the `args (...)` block, three-space entries only), as a Result. */
export function headerArgs(source) {
  const lines = source.split('\n');
  const start = lines.findIndex((l) => /^ \* args \(/.test(l));
  if (start < 0) return { ok: false, problem: 'no `args (` block in the header' };
  const names = [];
  for (let i = start + 1; i < lines.length && !/^ \* returns/.test(lines[i]); i++) {
    const match = lines[i].match(/^ \* {3}([A-Za-z]\w*) /);
    if (match) names.push(match[1]);
  }
  return { ok: true, value: names };
}

/**
 * The tier-1 agent counts a header block states: each "tier 1 ... N agent(s)" clause within one sentence, in order. The
 * count is the number before "agent", so "at most 3 agents", "caps the whole run at 3 agents" and "is 1 agent" all read.
 */
export function statedTier1Counts(block) {
  return [...block.matchAll(/tier 1\b[^.;\n]*?\b(\d+) agents?\b/gi)].map((match) => Number(match[1]));
}

/** The text of a script's header returns block, as a Result. */
export function headerReturns(source) {
  const start = source.indexOf(' * returns {');
  if (start < 0) return { ok: false, problem: 'no `returns {` block in the header' };
  return { ok: true, value: source.slice(start, source.indexOf(' */', start)) };
}

/**
 * The top-level keys of a header returns block: a word at brace depth 1 that is followed by ':', ',' or '}' and is not
 * itself a value (a type such as `boolean`, or a word in a description). Quoted text and parenthesised prose are skipped.
 * Returns a Result.
 */
export function headerReturnKeys(source) {
  const block = headerReturns(source);
  if (!block.ok) return block;
  const text = block.value.replace(/^ \*/gm, '');
  const keys = [];
  let depth = 0;
  let inValue = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = text.indexOf(ch, i + 1);
      i = end < 0 ? text.length : end + 1;
    } else if ('{[('.includes(ch)) {
      depth++;
      i++;
    } else if ('}])'.includes(ch)) {
      depth--;
      i++;
    } else if (depth === 1 && ch === ':') {
      inValue = true;
      i++;
    } else if (depth === 1 && ch === ',') {
      inValue = false;
      i++;
    } else if (depth === 1 && !inValue && /[A-Za-z_]/.test(ch)) {
      const word = text.slice(i).match(/^\w+/)[0];
      if (/^\s*[:,}]/.test(text.slice(i + word.length))) keys.push(word);
      i += word.length;
    } else {
      i++;
    }
  }
  return { ok: true, value: keys };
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

  test(`${name}: the header comment names the contract's args and the top-level keys of its returns`, () => {
    const dir = join(root, 'orchestrations', name);
    const contract = readJson(join(dir, 'contract.json'));
    const source = readFileSync(join(root, contract.source), 'utf8');
    const args = headerArgs(source);
    assert.ok(args.ok, args.problem);
    const contractNames = Object.keys(contract.args.properties).sort();
    assert.deepEqual(contractNames, args.value.sort(), 'args: the contract and the header list the same names');
    const keys = headerReturnKeys(source);
    assert.ok(keys.ok, keys.problem);
    const expected = Object.keys(contract.returns.properties);
    assert.deepEqual([...keys.value].sort(), expected.sort(), 'returns: the header block and the contract list the same top-level keys');
    for (const key of contract.returns.required) {
      assert.ok(keys.value.includes(key), `returns: required ${key} is not in the header`);
    }
  });


  test(`${name}: the contract's phases are the script's meta phases, in order`, () => {
    const dir = join(root, 'orchestrations', name);
    const contract = readJson(join(dir, 'contract.json'));
    const source = readFileSync(join(root, contract.source), 'utf8');
    const parsed = metaOf(source);
    assert.ok(parsed.ok, parsed.problem);
    assert.deepEqual(contract.phases, parsed.value.phases.map((p) => p.title));
  });
}

// Early-return paths: a failed agent or plan read ends the script at its early return. Each failure case in a fixture's
// `failures` names the tier, the agents that fail (null), the labels the run must reach in order, and the return fields
// it must produce. The return must still conform to the contract, so a failure path cannot drift from its schema.
for (const name of orchestrations) {
  const failures = readJson(join(root, 'orchestrations', name, 'fixture.json')).failures ?? {};
  for (const [key, failure] of Object.entries(failures)) {
    test(`${name}: failure ${key} ends at its early return with a contract-valid result and the labels it names`, async () => {
      const dir = join(root, 'orchestrations', name);
      const contract = readJson(join(dir, 'contract.json'));
      const fixture = readJson(join(dir, 'fixture.json'));
      const source = readFileSync(join(root, contract.source), 'utf8');
      const run = await runWorkflow({
        source,
        args: { ...fixture.args, ...(failure.args ?? {}), tier: failure.tier },
        tier: failure.tier,
        fixture: {
          agents: { ...fixture.agents, ...failure.agents },
          workflows: { ...fixture.workflows, ...(failure.workflows ?? {}) },
          budget: fixture.budget,
        },
      });
      assert.equal(run.error, null, run.error ?? '');
      assert.deepEqual(run.missing, []);
      assert.deepEqual(valueProblems(contract.returns, run.result), []);
      assert.deepEqual(run.trace.map((e) => e.label), failure.expect.labels);
      for (const [field, value] of Object.entries(failure.expect.return ?? {})) {
        assert.deepEqual(run.result[field], value, `return.${field}`);
      }
      // The same invariants as the full run: the tier cap, agentType, phases and role phases hold on an early return too.
      assert.deepEqual(traceProblems(contract, { [failure.tier]: run }), []);
    });
  }
}

// swarm-roadmap's contract describes the caller-supplied nodes, and the script's own NODES schema describes what the plan
// read returns. The two must not drift: every field the contract requires is one the script's schema requires, and the
// only field the script requires that the contract does not is `gate`, which the script reads only when `gated` is true.
test('swarm-roadmap: the contract requires the same node fields as the script schema, except gate (read only when gated)', () => {
  const dir = join(root, 'orchestrations', 'swarm-roadmap');
  const contract = readJson(join(dir, 'contract.json'));
  const source = readFileSync(join(root, contract.source), 'utf8');
  const at = source.indexOf('const NODES = ');
  assert.ok(at >= 0, 'the script declares NODES');
  const nodesSchema = parseLiteral(source, at + 'const NODES = '.length).value;
  const scriptRequired = nodesSchema.properties.nodes.items.required;
  const contractRequired = contract.args.properties.nodes.items.required;
  assert.deepEqual(contractRequired.filter((field) => !scriptRequired.includes(field)), [], 'the contract requires a field the script does not');
  assert.deepEqual(scriptRequired.filter((field) => !contractRequired.includes(field)), ['gate'], 'only gate may differ');
  assert.deepEqual([...contractRequired].sort(), scriptRequired.filter((field) => field !== 'gate').sort());
});

test('an agent labelled workflow:... is still an agent: it is counted against the tier cap and its missing agentType is reported', async () => {
  const source = [
    'export const meta = {}',
    "await agent('p', { label: 'workflow:x' })",
    "await agent('p', { label: 'a', agentType: 'doctrine:critic' })",
    "await agent('p', { label: 'b', agentType: 'doctrine:critic' })",
    "await agent('p', { label: 'c', agentType: 'doctrine:critic' })",
    'return {}',
  ].join('\n');
  const contract = {
    name: 'probe',
    roles: { critic: { profile: 'doctrine:critic', phases: [] } },
    phases: [],
    maxAgents: { 1: 3 },
    childBudget: {},
    returns: { type: 'object', properties: {}, required: [] },
  };
  const fixture = { agents: { 'workflow:x': {}, a: {}, b: {}, c: {} }, workflows: {}, budget: null };
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture });
  assert.equal(run.error, null, run.error ?? '');
  assert.equal(run.trace[0].label, 'workflow:x');
  const problems = traceProblems(contract, { 1: run });
  assert.ok(problems.some((p) => /agent workflow:x has no agentType/.test(p)), problems.join('\n'));
  assert.ok(problems.some((p) => /tier 1: 4 agents \(4 direct, 0 in child workflows\), the cap is 3/.test(p)), problems.join('\n'));
});

// The tier-1 cap each contract declares, pinned by name. Each equals the count the script's own tier-1 text gives: the
// header where it states one (checked below), otherwise the tier rule. innovate's header states its lenses, not an agent
// count, so its cap rests on its tier rule alone.
const TIER1_CAPS = { 'implement-node': 3, innovate: 3, research: 2, 'review-changes': 2, 'swarm-review': 3, 'swarm-roadmap': 3, 'triage-ci': 1 };

test('every contract declares its pinned tier-1 cap, read-only effects and no pushes, merges or PRs', () => {
  assert.deepEqual(orchestrations, Object.keys(TIER1_CAPS).sort(), 'every orchestration has a pinned tier-1 cap');
  for (const name of orchestrations) {
    const contract = readJson(join(root, 'orchestrations', name, 'contract.json'));
    assert.equal(contract.effects.pushes, false, name);
    assert.equal(contract.effects.merges, false, name);
    assert.equal(contract.effects.opensPrs, false, name);
    assert.equal(contract.maxAgents['1'], TIER1_CAPS[name], `${name}: tier 1 caps at ${TIER1_CAPS[name]} agents`);
  }
});

test('statedTier1Counts reads every "tier 1 ... N agent(s)" clause, in any wording, and only tier-1 counts', () => {
  assert.deepEqual(statedTier1Counts(' * Tier 1 caps the whole run at 3 agents. Commits only;'), [3]);
  assert.deepEqual(statedTier1Counts(' * tier 1 is 1 agent (classify and route, unverified)'), [1]);
  assert.deepEqual(statedTier1Counts(' * tier 1 delivers 1 node in at most 3 agents; tier 3 gives each node 5 critic rounds'), [3]);
  assert.deepEqual(statedTier1Counts(' * tier 1 default 3: implementer, critic, fixer, no verifier;'), []);
  assert.deepEqual(statedTier1Counts(' * tier 3 repeats the check (at most 3 rounds)'), []);
});

test('metaOf takes a pure literal only: a variable or call in meta is a problem, not an evaluated value', () => {
  const literal = "export const meta = {\n  name: 'x',\n  phases: [{ title: 'P', detail: 'd' }],\n}\nreturn 1";
  assert.deepEqual(metaOf(literal), { ok: true, value: { name: 'x', phases: [{ title: 'P', detail: 'd' }] } });
  const computed = "export const meta = {\n  name: process.env.NAME,\n}\nreturn 1";
  const parsed = metaOf(computed);
  assert.equal(parsed.ok, false);
  assert.match(parsed.problem, /variable or call|not a literal/);
  assert.equal(metaOf('return 1').ok, false, 'no meta literal at all');
});

test('the header parsers return a Result for a script without the block, and do not throw', () => {
  assert.equal(headerArgs('no header here').ok, false);
  assert.equal(headerReturns('no header here').ok, false);
});

test('headerReturnKeys reads the top-level shape only: prose in quotes or parentheses is not a key', () => {
  const source = [
    'export const meta = {}',
    '/*',
    ' * returns {',
    " *   range, verdict: 'no-findings' | 'findings' (a failed batch: re-run before trusting it),",
    ' *   findings: [{ id, title, severity: string }],',
    ' *   rejected: number, coverage: { files: number, failedDimensions: [string] },',
    ' * }',
    ' */',
  ].join('\n');
  const keys = headerReturnKeys(source);
  assert.deepEqual(keys, { ok: true, value: ['range', 'verdict', 'findings', 'rejected', 'coverage'] });
  assert.equal(headerReturnKeys('no block').ok, false);
});

test('duplicateKeys reports a key written twice in one object, and not the same key in a nested or sibling object', () => {
  assert.deepEqual(duplicateKeys('{"a":1,"a":2}'), ['a']);
  assert.deepEqual(duplicateKeys('{"x":{"a":1},"a":[{"a":1}],"b":"a"}'), []);
  assert.deepEqual(duplicateKeys('{"n":{"gated":{"type":"boolean"},"gate":1},"gated":2,"gated":3}'), ['gated']);
});

test('no contract or fixture repeats a key in one object: JSON.parse would keep the last definition and drop the rest', () => {
  for (const name of orchestrations) {
    for (const file of ['contract.json', 'fixture.json']) {
      const text = readFileSync(join(root, 'orchestrations', name, file), 'utf8');
      assert.deepEqual(duplicateKeys(text), [], `${name}/${file}`);
    }
  }
});

// Every tier-1 agent count a header states must equal the contract's tier-1 cap. The header is the whole /* ... */ comment
// after the meta literal, description paragraph included (implement-node states its cap there). A header states its count
// in several wordings ("at most 3 agents", "caps the whole run at 3 agents", "is 2 agents"), so each clause is read.
// innovate's header states none, and its cap is pinned by TIER1_CAPS above.
for (const name of orchestrations) {
  test(`${name}: every tier-1 agent count in the header is the contract's tier-1 cap`, () => {
    const contract = readJson(join(root, 'orchestrations', name, 'contract.json'));
    const source = readFileSync(join(root, contract.source), 'utf8');
    const start = source.indexOf('\n/*');
    const end = source.indexOf(' */', start);
    assert.ok(start >= 0 && end > start, `${name}: the script has a header comment after its meta`);
    for (const count of statedTier1Counts(source.slice(start, end))) {
      assert.equal(count, contract.maxAgents['1'], `${name}: the header says tier 1 is ${count} agents, the contract caps it at ${contract.maxAgents['1']}`);
    }
  });
}

test('swarm-roadmap: each child allowance a tier-1 run gives is within the child contract\'s tier-1 cap (declared, not observed)', async () => {
  const contract = readJson(join(root, 'orchestrations', 'swarm-roadmap', 'contract.json'));
  const { fixture, source } = await runOrchestration(root, 'swarm-roadmap');
  const run = await runWorkflow({ source, args: { ...fixture.args, tier: 1 }, tier: 1, fixture });
  const resolved = run.children.filter((child) => child.resolved);
  assert.ok(resolved.length > 0, 'the tier-1 run calls a child workflow');
  for (const child of resolved) {
    const bare = child.name.replace(/^doctrine:/, '');
    const field = contract.childBudget[bare];
    const childContract = readJson(join(root, 'orchestrations', bare, 'contract.json'));
    const allowance = child.input[field];
    assert.ok(
      Number.isInteger(allowance) && allowance >= 1 && allowance <= childContract.maxAgents['1'],
      `${bare}: the allowance ${allowance} is not within its tier-1 cap ${childContract.maxAgents['1']}`,
    );
  }
});

test('a contract whose source is outside the library is refused before its file is read or run', async () => {
  const library = copyLibrary();
  try {
    writeFileSync(join(library, 'evil.js'), "export const meta = { name: 'evil' }\nglobalThis.__orchestrationsEvilRan = true\nreturn {}\n");
    editCopy(library, 'orchestrations/triage-ci/contract.json', '"source": "workflows/triage-ci.js"', '"source": "evil.js"');
    const { problems } = await checkOrchestration(library, 'triage-ci');
    assert.ok(problems.some((p) => /must be workflows\/triage-ci\.js, so the file is not read or run/.test(p)), problems.join('\n'));
    assert.ok(!problems.some((p) => /ENOENT/.test(p)), problems.join('\n'));
    assert.equal(globalThis.__orchestrationsEvilRan, undefined, 'the file outside the library was not executed');
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('a non-literal meta is refused before the script runs: its code is never executed', async () => {
  const library = copyLibrary();
  try {
    editCopy(library, 'workflows/triage-ci.js', 'export const meta = {', "export const meta = { probe: (globalThis.__orchestrationsMetaRan = 'yes'),");
    const { problems } = await checkOrchestration(library, 'triage-ci');
    assert.ok(problems.some((p) => /meta is not a pure literal, so the script is not run/.test(p)), problems.join('\n'));
    assert.equal(globalThis.__orchestrationsMetaRan, undefined, 'the script body, meta included, was not executed');
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('an agent call in a phase its role does not run in is reported, and so is an agent call with no phase', async () => {
  const phased = [
    'export const meta = {}',
    "phase('Find')",
    "await agent('p', { label: 'A', agentType: 'doctrine:critic' })",
    'return {}',
  ].join('\n');
  const unphased = [
    'export const meta = {}',
    "await agent('p', { label: 'B', agentType: 'doctrine:critic' })",
    'return {}',
  ].join('\n');
  const contract = {
    name: 'probe',
    roles: { critic: { profile: 'doctrine:critic', phases: ['Review'] } },
    phases: ['Find', 'Review'],
    maxAgents: { 1: 3 },
    childBudget: {},
    returns: { type: 'object', properties: {}, required: [] },
  };
  const fixture = { agents: { A: {}, B: {} }, workflows: {}, budget: null };
  const inFind = await runWorkflow({ source: phased, args: {}, tier: 1, fixture });
  assert.equal(inFind.error, null, inFind.error ?? '');
  const problems = traceProblems(contract, { 1: inFind });
  assert.ok(problems.some((p) => /agent A runs doctrine:critic in phase Find, which no role of the contract lists/.test(p)), problems.join('\n'));

  const reviewed = { ...contract, roles: { critic: { profile: 'doctrine:critic', phases: ['Find', 'Review'] } } };
  assert.deepEqual(traceProblems(reviewed, { 1: inFind }), [], 'a role that lists the phase accepts the call');

  const noPhase = await runWorkflow({ source: unphased, args: {}, tier: 1, fixture });
  const noPhaseProblems = traceProblems(contract, { 1: noPhase });
  assert.ok(noPhaseProblems.some((p) => /B has no phase, but the script declares phases/.test(p)), noPhaseProblems.join('\n'));
});
