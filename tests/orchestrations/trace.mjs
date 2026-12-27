// The trace harness: golden traces hold for every orchestration and tier, a changed prompt fails its golden, and the
// barrier keeps each branch's order while the branches themselves are unordered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrchestration, listOrchestrations, loadOrchestration, observeChildren, runOrchestration, traceProblems } from '../../scripts/orchestrations/contracts.mjs';
import { formatGolden, hash, runWorkflow } from '../../scripts/orchestrations/trace.mjs';
import { valueProblems } from '../../scripts/orchestrations/schema.mjs';
import { copyLibrary, editCopy } from './library.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const orchestrations = listOrchestrations(root);

for (const name of orchestrations) {
  test(`${name}: every tier's trace equals its golden, with no missing fixture and the invariants held`, async () => {
    const { problems } = await checkOrchestration(root, name);
    assert.deepEqual(problems, []);
  });
}

test('the golden files are the current output of the harness (regenerate with --write, never by hand)', async () => {
  for (const name of orchestrations) {
    const { contract, runs } = await runOrchestration(root, name);
    const traces = Object.fromEntries(Object.entries(runs).map(([tier, run]) => [tier, run.trace]));
    const text = readFileSync(join(root, 'orchestrations', name, 'trace.golden.json'), 'utf8');
    assert.equal(text, formatGolden(traces), `${name}: trace.golden.json is not the formatted harness output`);
    assert.deepEqual(Object.keys(readJson(join(root, 'orchestrations', name, 'trace.golden.json'))).sort(), contract.tiers.map(String).sort());
  }
});

test('a deliberately changed prompt fails the check of its copy, and the unchanged copy passes', async () => {
  const name = 'review-changes';
  const library = copyLibrary();
  try {
    assert.deepEqual((await checkOrchestration(library, name)).problems, [], 'the unchanged copy passes');
    editCopy(library, `workflows/${name}.js`, 'Critic gate on', 'Independent critic gate on');
    const { problems } = await checkOrchestration(library, name);
    assert.ok(problems.some((p) => /^tier 1 event 1 differs from the golden trace/.test(p)), problems.join('\n'));
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('a changed phase, profile or schema also moves the trace, and each is the only change in its event', async () => {
  const name = 'review-changes';
  const { fixture, source } = await runOrchestration(root, name);
  const golden = readJson(join(root, 'orchestrations', name, 'trace.golden.json'));
  const first = async (from, to) => {
    const changed = source.replace(from, to);
    assert.notEqual(changed, source, `the test must change real text: ${from}`);
    const run = await runWorkflow({ source: changed, args: { ...fixture.args, tier: 1 }, tier: 1, fixture });
    assert.equal(run.error, null, run.error ?? '');
    return run.trace[0];
  };
  const want = golden['1'][0];

  const profile = await first("agentType: 'doctrine:critic' }\n  )\n  if (!one)", "agentType: 'doctrine:auditor' }\n  )\n  if (!one)");
  assert.equal(profile.profile, 'doctrine:auditor');
  assert.deepEqual({ ...profile, profile: want.profile }, want, 'only the profile moved');

  const phase = await first("{ label: 'find:all', phase: 'Find',", "{ label: 'find:all', phase: 'Scan',");
  assert.equal(phase.phase, 'Scan');
  assert.deepEqual({ ...phase, phase: want.phase }, want, 'only the phase moved');

  const schema = await first("  required: ['findings'],\n}\nconst VERDICTS = {", "  required: [],\n}\nconst VERDICTS = {");
  assert.notEqual(schema.schema, want.schema, 'a changed schema changes the schema hash');
  assert.deepEqual({ ...schema, schema: want.schema }, want, 'only the schema moved');
});

test('branches of a parallel barrier keep their own order and are listed sorted by content', async () => {
  const source = `export const meta = { name: 'order' }
const results = await parallel([
  () => agent('one', { label: 'A', phase: 'P' }),
  async () => { await agent('two', { label: 'B1', phase: 'P' }); return agent('three', { label: 'B2', phase: 'P' }) },
])
return results`;
  const fixture = { agents: { A: 'a', B1: 'b1', B2: 'b2' } };
  const run = await runWorkflow({ source, args: {}, tier: 2, fixture });
  const labels = run.trace.map((e) => e.label);
  assert.ok(labels.indexOf('B1') < labels.indexOf('B2'), `B1 before B2 inside one branch: ${labels}`);
  assert.deepEqual(run.result, ['a', 'b2']);
  assert.equal(labels.length, 3);
});

test('a pipeline keeps each item\'s stages in order', async () => {
  const source = `export const meta = { name: 'stages' }
const out = await pipeline(['x', 'y'], async (item) => agent('first ' + item, { label: 'S1:' + item, phase: 'P' }), async (value, item) => agent('second ' + item, { label: 'S2:' + item, phase: 'P' }))
return out`;
  const fixture = { agents: { 'S1:x': 1, 'S1:y': 2, 'S2:x': 3, 'S2:y': 4 } };
  const run = await runWorkflow({ source, args: {}, tier: 2, fixture });
  const labels = run.trace.map((e) => e.label);
  for (const item of ['x', 'y']) {
    assert.ok(labels.indexOf(`S1:${item}`) < labels.indexOf(`S2:${item}`), `stage order for ${item}: ${labels}`);
  }
  assert.deepEqual(run.result, [3, 4]);
});

test('a call the fixture does not hold returns null and is reported as missing', async () => {
  const source = `export const meta = { name: 'gap' }
const r = await agent('x', { label: 'absent', phase: 'P' })
return r`;
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture: { agents: {} } });
  assert.equal(run.result, null);
  assert.deepEqual(run.missing, ['agent absent']);
});

test('a fixture result that breaks the agent schema is an error, not a silent pass', async () => {
  const source = `export const meta = { name: 'schema' }
return agent('x', { label: 'bad', phase: 'P', schema: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } })`;
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture: { agents: { bad: { n: 'two' } } } });
  assert.equal(run.result, null);
  assert.match(run.error, /breaks its schema/);
});

test('a script that throws returns the error as a value, and keeps the labels it reached and the gaps it hit', async () => {
  const source = `export const meta = { name: 'throws' }
const found = await agent('look', { label: 'gone', agentType: 'doctrine:explorer' })
return { findings: found.findings }`;
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture: { agents: {} } });
  assert.equal(run.result, null);
  assert.match(run.error, /Cannot read properties of null/);
  assert.deepEqual(run.trace.map((e) => e.label), ['gone']);
  assert.deepEqual(run.missing, ['agent gone']);
});

test('a null agent entry is a failed agent: the script gets null and no schema applies', async () => {
  const source = `export const meta = { name: 'failed' }
const r = await agent('x', { label: 'f', schema: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } })
return r`;
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture: { agents: { f: null } } });
  assert.equal(run.error, null);
  assert.equal(run.result, null);
  assert.deepEqual(run.missing, []);
});

test('a source without an export const meta literal is a Result problem, not a throw', async () => {
  const run = await runWorkflow({ source: 'return 1', args: {}, tier: 1, fixture: { agents: {} } });
  assert.equal(run.result, null);
  assert.match(run.error, /must begin with `export const meta = \{`/);
});

test('an agent call with no agentType is reported, because it cannot be checked against the roles', async () => {
  const contract = { roles: { explorer: { profile: 'doctrine:explorer', phases: [] } }, phases: [], returns: { type: 'object', properties: {} }, maxAgents: { 1: 3 } };
  const source = `export const meta = { name: 'untyped' }
await agent('p', { label: 'bare' })
return {}`;
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture: { agents: { bare: 'x' } } });
  const problems = traceProblems(contract, { 1: run });
  assert.ok(problems.some((p) => /agent bare has no agentType/.test(p)), problems.join('\n'));
});

function duplicateChildCritic(library) {
  editCopy(library, 'workflows/implement-node.js', 'const open = review?.findings || []',
    'await agent("duplicate review", { label: `critic:${id}:r1`, phase: "Review", model: CRITIC_MODEL, agentType: "doctrine:critic" })\nconst open = review?.findings || []');
}

test('the overall cap catches a child run that stays within its own allowance', async () => {
  const { contract, fixture, source } = await runOrchestration(root, 'swarm-roadmap');
  const fits = await runWorkflow({ source, args: { ...fixture.args, tier: 1 }, tier: 1, fixture });
  await observeChildren(root, contract, fits, 1);
  assert.deepEqual(traceProblems(contract, { 1: fits }), []);

  const library = copyLibrary();
  try {
    // The extra critic takes the full child allowance of three, which exceeds the overall cap once the plan read counts.
    duplicateChildCritic(library);
    const over = source.replace('agentBudget: a.nodes ? 3 : 2', 'agentBudget: 3');
    assert.notEqual(over, source, 'the test must change the real budget');
    const run = await runWorkflow({ source: over, args: { ...fixture.args, tier: 1 }, tier: 1, fixture });
    await observeChildren(library, contract, run, 1);
    assert.deepEqual(traceProblems(contract, { 1: run }), ['tier 1: 4 agents (1 direct, 3 in child workflows), the cap is 3']);
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('a barrier with a failed branch keeps the sibling branch events, and the error text names the failure', async () => {
  const source = [
    'export const meta = {}',
    'await parallel([',
    "  async () => agent('good prompt', { label: 'GOOD' }),",
    "  async () => agent('bad prompt', { label: 'BAD', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } }),",
    '])',
    'return {}',
  ].join('\n');
  const fixture = { agents: { GOOD: { ok: true }, BAD: {} }, workflows: {}, budget: null };
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture });
  assert.match(run.error ?? '', /fixture for BAD breaks its schema/);
  assert.deepEqual(run.trace.map((event) => event.label).sort(), ['BAD', 'GOOD'], 'the completed sibling is recorded with the failed branch');
  assert.deepEqual(run.missing, []);
});

test('a returned value that cannot be cloned is the run error, and the trace and labels reached are kept', async () => {
  const source = `export const meta = { name: 'uncloneable' }
await agent('p', { label: 'A', phase: 'P' })
return { f: () => 1 }`;
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture: { agents: { A: 'a' } } });
  assert.equal(run.result, null);
  assert.match(run.error ?? '', /could not be cloned/);
  assert.deepEqual(run.trace.map((e) => e.label), ['A']);
});

test('a branch that throws synchronously is a rejection of that branch: its sibling still starts and its events are recorded', async () => {
  const source = [
    'export const meta = {}',
    'await parallel([',
    "  () => { throw new Error('sync boom') },",
    "  () => agent('p', { label: 'B' }),",
    '])',
    'return {}',
  ].join('\n');
  const fixture = { agents: { B: 'b' }, workflows: {}, budget: null };
  const run = await runWorkflow({ source, args: {}, tier: 1, fixture });
  assert.match(run.error ?? '', /sync boom/);
  assert.deepEqual(run.trace.map((event) => event.label), ['B'], 'the later sibling started, so its agent is counted');
  assert.deepEqual(run.missing, []);
});

test('a child that makes more agents than its allowance is seen by running it, not by reading the allowance', async () => {
  const library = copyLibrary();
  try {
    const clean = await checkOrchestration(library, 'swarm-roadmap');
    assert.deepEqual(clean.problems, []);
    duplicateChildCritic(library);
    const { problems } = await checkOrchestration(library, 'swarm-roadmap');
    assert.ok(problems.some((p) => /child implement-node made 3 agents, its agentBudget was 2/.test(p)), problems.join('\n'));
    assert.ok(problems.some((p) => /tier 1: 4 agents \(1 direct, 3 in child workflows\), the cap is 3/.test(p)), problems.join('\n'));
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
});

test('a child whose run stops, or that was never run, is a problem rather than a zero count', async () => {
  const contract = JSON.parse(readFileSync(join(root, 'orchestrations', 'swarm-roadmap', 'contract.json'), 'utf8'));
  const { fixture, source } = await runOrchestration(root, 'swarm-roadmap');
  const run = await runWorkflow({ source, args: { ...fixture.args, tier: 1 }, tier: 1, fixture });
  const library = copyLibrary();
  try {
    editCopy(library, 'workflows/implement-node.js', 'const input = args || {}', "const input = args || {}\nthrow new Error('child boom')");
    await observeChildren(library, contract, run, 1);
    const problems = traceProblems(contract, { 1: run });
    assert.ok(problems.some((p) => /child implement-node: the child run stopped with an error: child boom/.test(p)), problems.join('\n'));
  } finally {
    rmSync(library, { recursive: true, force: true });
  }
  const unobserved = await runWorkflow({ source, args: { ...fixture.args, tier: 1 }, tier: 1, fixture });
  const missing = traceProblems(contract, { 1: unobserved });
  assert.ok(missing.some((p) => /child implement-node was not run, so its agents are not counted/.test(p)), missing.join('\n'));
});

async function replayPlanRead({ changeArgs, records } = {}) {
  const name = 'plan-check';
  const { fixture, source } = loadOrchestration(root, name);
  const golden = readJson(join(root, 'orchestrations', name, 'trace.golden.json'));
  const replies = records ?? [{ call: golden[1][0], value: fixture.agents.read }];
  const args = changeArgs?.(fixture) ?? fixture.args;
  let consumed = 0;

  const run = await runWorkflow({
    source, args: { ...args, tier: 1 }, tier: 1,
    dispatch: async (prompt, options) => {
      const { phase, label, agentType: profile, isolation = null, schema } = options;
      if (phase !== 'Read' || label !== 'read' || profile !== 'doctrine:explorer') {
        throw new Error('outside the recorded plan read');
      }
      const reply = replies[consumed];
      if (!reply) throw new Error('missing recorded plan read');
      const call = {
        phase, label, profile, tier: 1, isolation,
        schema: hash(JSON.stringify(schema), 12), promptHash: hash(prompt),
      };
      if (!isDeepStrictEqual(call, reply.call)) throw new Error('incompatible recorded plan read arguments');
      if (valueProblems(schema, reply.value).length) throw new Error('incompatible recorded plan read result');
      consumed++;
      return structuredClone(reply.value);
    },
  });

  const replayError = run.error ?? (consumed === replies.length ? null : 'unused recorded plan read');
  return { ...run, replayError };
}

test('the supplied plan read produces the real pickup result without a live provider', async () => {
  const run = await replayPlanRead();
  assert.equal(run.error, null);
  assert.equal(run.replayError, null);
  assert.deepEqual(run.missing, []);
  assert.deepEqual(run.children, []);
  assert.deepEqual(run.trace.map(({ label }) => label), ['read']);
  assert.equal(run.result.status, 'ok');
  assert.deepEqual(run.result.ready, ['EX/3']);
  assert.equal(run.result.wrote, false);
});

test('pickup depends on the recorded result for the same plan call', async () => {
  const name = 'plan-check';
  const { fixture } = loadOrchestration(root, name);
  const { 1: [call] } = readJson(join(root, 'orchestrations', name, 'trace.golden.json'));
  const read = fixture.agents.read;
  const value = { ...read, table: read.table.replace('| EX/3 | pending |', '| EX/3 | owner-deferred |') };
  assert.notEqual(value.table, read.table);

  const run = await replayPlanRead({ records: [{ call, value }] });
  assert.equal(run.replayError, null);
  assert.equal(run.result.status, 'ok');
  assert.deepEqual(run.result.ready, []);
});

test('the plan read replay reports exhausted recordings and rejects a different plan argument', async () => {
  const missing = await replayPlanRead({ records: [] });
  assert.equal(missing.error, 'missing recorded plan read');
  assert.equal(missing.result, null);

  const incompatible = await replayPlanRead({
    changeArgs: ({ args }) => ({ ...args, plan: '/example/other.md' }),
  });
  assert.equal(incompatible.error, 'incompatible recorded plan read arguments');
  assert.equal(incompatible.result, null);
});

test('the plan read replay detects a wrong result, an unused read and a different operation', async () => {
  const golden = readJson(join(root, 'orchestrations', 'plan-check', 'trace.golden.json'));
  const badReply = await replayPlanRead({ records: [{ call: golden[1][0], value: { table: '' } }] });
  assert.equal(badReply.error, 'incompatible recorded plan read result');
  assert.equal(badReply.result, null);

  const unused = await replayPlanRead({
    changeArgs: ({ args, agents }) => ({ ...args, table: agents.read.table, acceptance: agents.read.acceptance }),
  });
  assert.equal(unused.error, null);
  assert.equal(unused.result.status, 'ok');
  assert.equal(unused.replayError, 'unused recorded plan read');

  const blocked = await replayPlanRead({ changeArgs: ({ args }) => ({ ...args, mode: 'consolidate' }) });
  assert.equal(blocked.error, 'outside the recorded plan read');
  assert.equal(blocked.result, null);
});
