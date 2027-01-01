// Every orchestration's contract agrees with its script (header, meta, phases, profiles), and the set of orchestrations
// matches the library in plugin.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrchestration, contractProblems, fixtureProblems, listOrchestrations, metaOf, observeChildren, phaseProblems, runOrchestration, traceProblems } from '../../scripts/orchestrations/contracts.mjs';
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
 * The families a header type column names: string, number, boolean, [] (an array) and {} (an object). A bracketed or
 * braced group counts once, whatever it holds, so "[{ name, root }] or [root, ...]" is one family, an array.
 */
export function headerTypeFamilies(type) {
  const flat = [];
  let depth = 0;
  for (const ch of type) {
    if ('[{'.includes(ch)) {
      if (depth === 0) flat.push(ch === '[' ? ' [] ' : ' {} ');
      depth++;
    } else if (']}'.includes(ch)) {
      depth--;
    } else if (depth === 0) {
      flat.push(ch);
    }
  }
  return [...new Set(flat.join('').match(/\bstring\b|\bnumber\b|\bboolean\b|\[\]|\{\}/g) ?? [])].sort();
}

/**
 * The args block of a script's header as { name, type, optional } entries, as a Result. The type is the column before the
 * first run of two spaces; an arg is optional when its text (continuation lines included) says "optional" or "default".
 */
export function headerArgSpecs(source) {
  const lines = source.split('\n');
  const start = lines.findIndex((l) => /^ \* args \(/.test(l));
  if (start < 0) return { ok: false, problem: 'no `args (` block in the header' };
  const specs = [];
  for (let i = start + 1; i < lines.length && !/^ \* returns/.test(lines[i]); i++) {
    const entry = lines[i].match(/^ \* {3}([A-Za-z]\w*) +(.*)$/);
    if (entry) {
      const [type, ...rest] = entry[2].split(/\s{2,}/);
      specs.push({ name: entry[1], type: type.trim(), text: rest.join(' ') });
    } else if (specs.length > 0 && /^ \* {4,}\S/.test(lines[i])) {
      specs[specs.length - 1].text += ` ${lines[i].replace(/^ \*\s+/, '')}`;
    }
  }
  return { ok: true, value: specs.map(({ name, type, text }) => ({ name, type, optional: /\b(optional|default)\b/i.test(text) })) };
}

/** Where a header's args block and a contract's args schema disagree: type family, the element type of [string], and required. */
export function headerArgProblems(specs, args) {
  const out = [];
  const required = new Set(args.required ?? []);
  const named = (kind) => ({ integer: 'number', array: '[]', object: '{}' })[kind] ?? kind;
  for (const { name, type, optional } of specs) {
    const schema = args.properties[name];
    if (!schema) continue;
    const kinds = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter((kind) => kind !== 'null').map(named).sort();
    const families = headerTypeFamilies(type);
    if (JSON.stringify(kinds) !== JSON.stringify(families)) out.push(`${name}: the header type "${type}" is ${families.join('|')}, the contract's is ${kinds.join('|')}`);
    const element = type.match(/^\[(string|number|boolean)\]$/)?.[1];
    if (element && named(schema.items?.type) !== element) out.push(`${name}: the header lists ${element} elements, the contract's items are ${schema.items?.type}`);
    if (optional === required.has(name)) out.push(`${name}: the header says ${optional ? 'optional' : 'required'}, the contract ${required.has(name) ? 'requires' : 'does not require'} it`);
  }
  return out;
}

/**
 * The tier-1 agent counts a header block states, in order, in three wordings: "tier 1 ... N agent(s)" within one
 * sentence ("at most 3 agents", "caps the whole run at 3 agents", "is 1 agent"); "tier 1 default N" (an agent budget
 * default); and a lens panel, "tier 1: N" ... "plus one judge", which is N lenses and the judge, so N + 1 agents.
 */
export function statedTier1Counts(block) {
  const at = (pattern, count) => [...block.matchAll(pattern)].map((match) => [match.index, count(match)]);
  const found = [
    ...at(/tier 1\b[^.;\n]*?\b(\d+) agents?\b/gi, (m) => Number(m[1])),
    ...at(/tier 1 default (\d+)\b/gi, (m) => Number(m[1])),
    ...at(/tier 1: (\d+)\b[^.]*?\bplus one judge\b/gi, (m) => Number(m[1]) + 1),
  ];
  return found.sort((x, y) => x[0] - y[0]).map(([, count]) => count);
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

test('the library in plugin.json is the set of orchestrations', () => {
  const manifest = readJson(join(root, '.claude-plugin/plugin.json'));
  const fromManifest = manifest.workflows.map((p) => p.replace(/^\.\/workflows\//, '').replace(/\.js$/, '')).sort();
  assert.deepEqual(orchestrations, fromManifest);
  assert.equal(orchestrations.length, 26, 'contract inventory');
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

  test(`${name}: the header comment names the contract's args (types, required) and the top-level keys of its returns`, () => {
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
    const specs = headerArgSpecs(source);
    assert.ok(specs.ok, specs.problem);
    assert.deepEqual(headerArgProblems(specs.value, contract.args), [], 'args: the header and the contract agree on type and required');
    if (name === 'release-gates') {
      const packages = contract.args.properties.packages;
      const train = packages.items.properties.train;
      assert.ok(contract.args.required.includes('packages'), 'packages remains a required top-level argument');
      assert.ok(train, 'train is documented as a package field');
      assert.ok(!packages.items.required.includes('train'), 'train stays optional per package');
      assert.deepEqual(train.required, ['schemaVersion', 'baseTag', 'baseCommit', 'nodes']);
      assert.deepEqual(train.properties.nodes.items.required, ['id', 'commit']);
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
      await observeChildren(root, contract, run, failure.tier);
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
  // The plan read and the hand-out share one NODE schema since abf11f3.
  assert.match(source, /^const NODES = \{ type: 'object', properties: \{ nodes: \{ type: 'array', items: NODE \}/m, 'the plan read returns nodes of the NODE schema');
  const at = source.indexOf('const NODE = ');
  assert.ok(at >= 0, 'the script declares NODE');
  const scriptRequired = parseLiteral(source, at + 'const NODE = '.length).value.required;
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
const TIER1_CAPS = { 'capture-rule': 3, 'debug-failure': 2, 'digest-links': 2, 'fix-round': 3, 'implement-node': 3, 'inspect-media': 1, 'land-chain': 3, 'memory-prune': 2, migrate: 3, 'plan-check': 3, 'pr-backlog-sweep': 2, 'release-gates': 1, 'review-changes': 2, 'review-fix': 3, 'roadmap-sync': 1, 'salvage-leaf': 1, 'security-assess': 3, 'shepherd-local': 3, 'swarm-review': 3, 'swarm-roadmap': 3, 'triage-ci': 1, 'upgrade-deps': 3, 'validate-queue': 1, 'walk-journeys': 2, innovate: 3, research: 2 };

test('every contract declares its pinned tier-1 cap, read-only effects (implement-node alone pushes its feature branch and opens a draft PR) and no merges', () => {
  assert.deepEqual(orchestrations, Object.keys(TIER1_CAPS).sort(), 'every orchestration has a pinned tier-1 cap');
  for (const name of orchestrations) {
    const contract = readJson(join(root, 'orchestrations', name, 'contract.json'));
    // 0.14.0 (DCT-LEAFDRAFT/1): only implement-node's implementer pushes its own feature branch and opens a draft PR.
    const publishes = name === 'implement-node';
    assert.equal(contract.effects.pushes, publishes, name);
    assert.equal(contract.effects.merges, false, name);
    assert.equal(contract.effects.opensPrs, publishes, name);
    assert.equal(contract.maxAgents['1'], TIER1_CAPS[name], `${name}: tier 1 caps at ${TIER1_CAPS[name]} agents`);
  }
});

test('statedTier1Counts reads every tier-1 clause (N agents, default N, lenses plus one judge) and only tier-1 counts', () => {
  assert.deepEqual(statedTier1Counts(' * Tier 1 caps the whole run at 3 agents. Commits only;'), [3]);
  assert.deepEqual(statedTier1Counts(' * tier 1 is 1 agent (classify and route, unverified)'), [1]);
  assert.deepEqual(statedTier1Counts(' * tier 1 delivers 1 node in at most 3 agents; tier 3 gives each node 5 critic rounds'), [3]);
  assert.deepEqual(statedTier1Counts(' * tier 1 default 3: implementer, critic, fixer, no verifier;'), [3]);
  assert.deepEqual(statedTier1Counts(' * a panel of lenses (tier 1: 2, tier 2: 5, tier 3: 6; explicit lenses win) plus one judge.'), [3]);
  assert.deepEqual(statedTier1Counts(' * lenses (tier 1: 2, tier 2: 5) and a synthesis.'), [], 'a lens count with no judge is not an agent count');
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

// The in-workflow failure branches (a failed reviewer, scout, classifier, researcher, lens, judge or synthesizer) end in
// a result shape of their own. Each orchestration holds at least one failure case, so those branches are run and pinned.
test('every orchestration has a failure case, and swarm-review, triage-ci, research and innovate trace their in-script failure branches', () => {
  const wanted = {
    'swarm-review': ['reviewer-failed', 'scout-failed', 'tier-1-reviewer-failed'],
    'triage-ci': ['classify-failed'],
    research: ['synthesis-failed', 'tier-1-researcher-failed'],
    innovate: ['lens-failed', 'judge-failed'],
  };
  for (const name of orchestrations) {
    const failures = readJson(join(root, 'orchestrations', name, 'fixture.json')).failures ?? {};
    assert.ok(Object.keys(failures).length > 0, `${name} has no failure case`);
    for (const key of wanted[name] ?? []) assert.ok(failures[key], `${name} has no ${key} failure case`);
  }
});

test('headerTypeFamilies reads the families of a type column, one per group, and headerArgProblems compares them with the contract', () => {
  assert.deepEqual(headerTypeFamilies('string'), ['string']);
  assert.deepEqual(headerTypeFamilies('[string]'), ['[]']);
  assert.deepEqual(headerTypeFamilies('[{ name, root, ref? }] or [root, ...]'), ['[]']);
  assert.deepEqual(headerTypeFamilies('string | { scriptPath }'), ['string', '{}']);
  assert.deepEqual(headerTypeFamilies('{ name: n, default: n }'), ['{}']);
  const args = { type: 'object', properties: { id: { type: 'string' }, n: { type: 'integer' }, list: { type: 'array', items: { type: 'string' } } }, required: ['id'] };
  const spec = (name, type, optional) => ({ name, type, optional });
  assert.deepEqual(headerArgProblems([spec('id', 'string', false), spec('n', 'number', true), spec('list', '[string]', true)], args), []);
  const wrongType = headerArgProblems([spec('n', 'string', true)], args);
  assert.ok(wrongType.some((p) => /n: the header type "string" is string, the contract's is number/.test(p)), wrongType.join('\n'));
  const wrongItems = headerArgProblems([spec('list', '[number]', true)], args);
  assert.ok(wrongItems.some((p) => /list: the header lists number elements, the contract's items are string/.test(p)), wrongItems.join('\n'));
  const optionalButRequired = headerArgProblems([spec('id', 'string', true)], args);
  assert.ok(optionalButRequired.some((p) => /id: the header says optional, the contract requires it/.test(p)), optionalButRequired.join('\n'));
  const requiredButOptional = headerArgProblems([spec('n', 'number', false)], args);
  assert.ok(requiredButOptional.some((p) => /n: the header says required, the contract does not require it/.test(p)), requiredButOptional.join('\n'));
});

test('headerArgSpecs reads the type column and the optional marker, continuation lines included', () => {
  const source = [
    'export const meta = {}',
    '/*',
    ' * args (object):',
    ' *   id     string     the id',
    ' *   limit  number     how many',
    ' *                     (default 3)',
    ' *   kinds  [string]   optional list',
    ' *',
    ' * returns { id }',
    ' */',
  ].join('\n');
  assert.deepEqual(headerArgSpecs(source), {
    ok: true,
    value: [
      { name: 'id', type: 'string', optional: false },
      { name: 'limit', type: 'number', optional: true },
      { name: 'kinds', type: '[string]', optional: true },
    ],
  });
  assert.equal(headerArgSpecs('no block').ok, false);
});

test('a header whose type or optional marker differs from the contract fails the check on a copy of the library', () => {
  const library = copyLibrary();
  try {
    const contract = readJson(join(library, 'orchestrations', 'research', 'contract.json'));
    const source = editCopy(library, 'workflows/research.js', ' *   depth       number     optional:', ' *   depth       string     optional:');
    const specs = headerArgSpecs(source);
    assert.ok(specs.ok, specs.problem);
    assert.ok(headerArgProblems(specs.value, contract.args).some((p) => /depth: the header type "string" is string, the contract's is number/.test(p)));
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('phaseProblems reports a contract phase the script never enters, and a phase it enters that the contract lacks', () => {
  const source = ["export const meta = {}", "phase('One')", "await agent('p', { label: 'a', phase: 'Two' })", "phase('Four')"].join('\n');
  assert.deepEqual(phaseProblems({ phases: ['One', 'Two', 'Four'] }, source), []);
  const problems = phaseProblems({ phases: ['One', 'Two', 'Three'] }, source);
  assert.ok(problems.some((p) => /phase Three is declared but the script never enters it/.test(p)), problems.join('\n'));
  assert.ok(problems.some((p) => /the script enters phase Four, which is not a contract phase/.test(p)), problems.join('\n'));
});

test('a contract that is invalid is reported before any script runs: a missing tiers field and an unlisted tier never execute the script', async () => {
  const library = copyLibrary();
  try {
    editCopy(library, 'workflows/triage-ci.js', "const a = Array.isArray(args) ? { checks: args } : (args || {})", "globalThis.__orchestrationsEarlyRan = true\nconst a = Array.isArray(args) ? { checks: args } : (args || {})");
    editCopy(library, 'orchestrations/triage-ci/contract.json', '"tiers": [1, 2, 3],', '"tiers": [1, 2, 7],');
    const bad = await checkOrchestration(library, 'triage-ci');
    assert.ok(bad.problems.some((p) => /tiers must list 1, 2 or 3/.test(p)), bad.problems.join('\n'));
    assert.equal(globalThis.__orchestrationsEarlyRan, undefined, 'the script was not run for an invalid contract');
    editCopy(library, 'orchestrations/triage-ci/contract.json', '"tiers": [1, 2, 7],', '');
    const missing = await checkOrchestration(library, 'triage-ci');
    assert.ok(missing.problems.some((p) => /tiers must list 1, 2 or 3/.test(p)), missing.problems.join('\n'));
    assert.ok(!missing.problems.some((p) => /not iterable|the check stopped/.test(p)), missing.problems.join('\n'));
    assert.equal(globalThis.__orchestrationsEarlyRan, undefined, 'the script was not run for a contract with no tiers');
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});
