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

test('every contract declares tier-1 caps, read-only effects and no pushes, merges or PRs', () => {
  for (const name of orchestrations) {
    const contract = readJson(join(root, 'orchestrations', name, 'contract.json'));
    assert.equal(contract.effects.pushes, false, name);
    assert.equal(contract.effects.merges, false, name);
    assert.equal(contract.effects.opensPrs, false, name);
    assert.equal(contract.maxAgents['1'], 3, `${name}: tier 1 caps at 3 agents`);
  }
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

// The header's tier-1 cap, where a header states one in words ("tier 1 ... at most N agents"), must equal the contract's
// tier-1 cap. Headers that state no such cap are not compared; the contract's maxAgents is still checked by the trace.
for (const name of orchestrations) {
  test(`${name}: a tier-1 "at most N agents" in the header is the contract's tier-1 cap`, () => {
    const contract = readJson(join(root, 'orchestrations', name, 'contract.json'));
    const source = readFileSync(join(root, contract.source), 'utf8');
    const start = source.search(/^ \* args \(/m);
    const end = source.indexOf(' * returns {');
    assert.ok(start >= 0 && end > start, `${name}: the header has an args block before returns`);
    const block = source.slice(start, end);
    const stated = block.match(/tier 1[^.;\n]*?at most (\d+) agents?/i);
    if (stated) {
      assert.equal(Number(stated[1]), contract.maxAgents['1'], `${name}: the header says tier 1 is at most ${stated[1]} agents, the contract caps it at ${contract.maxAgents['1']}`);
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
