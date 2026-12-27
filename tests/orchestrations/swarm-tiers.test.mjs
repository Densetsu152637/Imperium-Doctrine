import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { loadOrchestration, observeChildren, traceProblems } from '../../scripts/orchestrations/contracts.mjs';
import { runWorkflow } from '../../scripts/orchestrations/trace.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function runCase(name, tier, { args = {}, agents = {} } = {}) {
  const { contract, source, fixture } = loadOrchestration(root, name);
  const run = await runWorkflow({
    source,
    args: { ...fixture.args, ...args, tier },
    tier,
    fixture: { ...fixture, agents: { ...fixture.agents, ...agents } },
  });
  assert.equal(run.error, null, run.error);
  assert.deepEqual(run.missing, []);
  return { contract, run };
}

test('tier 1 review reports skipped partitions and leaves reviewed findings unverified', async () => {
  const partitions = [
    { id: 'alpha-01', repo: 'alpha', scope: 'src/lock', sec: false },
    { id: 'alpha-02', repo: 'alpha', scope: 'src/auth', sec: true },
    { id: 'beta-01', repo: 'beta', scope: 'src', sec: false },
  ];
  const { run } = await runCase('swarm-review', 1, { args: { partitions } });
  assert.deepEqual(run.trace.map(({ label }) => label).sort(), [
    'review:alpha-01', 'review:alpha-02', 'synthesize',
  ]);
  assert.equal(run.result.coverage.partitions, 3);
  assert.equal(run.result.coverage.reviewed, 2);
  assert.deepEqual(run.result.coverage.skipped, ['beta-01: tier-1 cap']);
  assert.equal(run.result.findings.length, 2);
  assert.ok(run.result.findings.every(({ verify }) => verify === 'unverified (tier 1)'));
});

test('tier 3 review stops at three completeness rounds even when every round confirms a new finding', async () => {
  const { fixture } = loadOrchestration(root, 'swarm-review');
  const [example] = fixture.agents['complete:alpha:1'].findings;
  const agents = Object.fromEntries([1, 2, 3, 4].flatMap((round) => {
    const partition = 'alpha-X' + round;
    const id = partition + '-1';
    const findings = [{ ...example, id, title: 'Cross-module defect ' + round, location: 'src/lock/protocol.mjs:' + round }];
    const verdict = { id, real: true, severity: 'medium', reason: 'Confirmed in the affected modules.' };
    return [
      ['complete:alpha:' + round, { coverage: 'Review pass ' + round, findings }],
      ['verify-correctness:' + partition, { verdicts: [verdict] }],
      ['verify-security:' + partition, { verdicts: [verdict] }],
      ['verify-does:' + partition, { verdicts: [verdict] }],
    ];
  }));
  const { run } = await runCase('swarm-review', 3, {
    args: { repos: [fixture.args.repos[0]], partitions: [{ id: 'alpha-01', repo: 'alpha', scope: 'src/lock', sec: false }] },
    agents,
  });
  assert.deepEqual(run.trace.filter(({ phase }) => phase === 'Complete').map(({ label }) => label), [
    'complete:alpha:1', 'complete:alpha:2', 'complete:alpha:3',
  ]);
  assert.deepEqual(run.result.completeness, [{ repo: 'alpha', confirmed: 3 }]);
  assert.deepEqual(run.result.findings.filter(({ id }) => id.startsWith('alpha-X')).map(({ id }) => id), [
    'alpha-X1-1', 'alpha-X2-1', 'alpha-X3-1',
  ]);
  assert.ok(run.logs.some((line) => line.includes('completeness still finding defects after 3 rounds')));
});

test('tier 1 roadmap spends at most three agents and reports a ready node left by the cap', async () => {
  const { fixture } = loadOrchestration(root, 'swarm-roadmap');
  const cases = [
    { args: {}, directLabels: ['plan'], allowance: 2 },
    { args: { nodes: fixture.agents.plan.nodes }, directLabels: [], allowance: 3 },
  ];
  for (const { args, directLabels, allowance } of cases) {
    const { contract, run } = await runCase('swarm-roadmap', 1, { args });
    assert.deepEqual(run.trace.filter((event) => !run.childEvents.has(event)).map(({ label }) => label), directLabels);
    const dispatched = run.children.filter(({ resolved }) => resolved);
    assert.deepEqual(dispatched.map(({ input }) => [input.id, input.tier, input.agentBudget]), [['EX/1', 1, allowance]]);
    assert.deepEqual(run.result.size, { ready: 2, dispatched: 1, cap: 1 });
    assert.deepEqual(run.result.skippedByCap, ['EX/4']);
    assert.deepEqual(run.result.blocked.map(({ id }) => id), ['EX/3']);
    assert.ok(run.result.readyAfterMerge.includes('EX/2'), 'the dependent still needs its input merged');

    await observeChildren(root, contract, run, 1);
    assert.deepEqual(traceProblems(contract, { 1: run }), []);
  }
});

test('tier 1 innovation runs two requested lenses and one judge and reports the unused lenses', async () => {
  const lenses = ['first principles', 'cross-domain analogy', 'inversion', 'minimal viable'];
  const { run } = await runCase('innovate', 1, { args: { lenses } });
  assert.deepEqual(run.result.lenses, ['first principles', 'cross-domain analogy']);
  assert.deepEqual(run.trace.map(({ label, profile }) => [label, profile]).sort(), [
    ['ideate:cross-domain analogy', 'doctrine:innovator'],
    ['ideate:first principles', 'doctrine:innovator'],
    ['judge', 'doctrine:critic'],
  ]);
  assert.ok(run.result.synthesis);
  assert.ok(run.logs.some((line) => /lenses not run: inversion, minimal viable/.test(line)));
});

const forestNode = (id, extra = {}) => ({ id, title: id, repo: 'alpha', root: '/work/alpha', status: 'pending', deps: [],
  gated: false, gate: '', acceptance: [`${id} works`], brief: `Build ${id}.`, paths: ['src/shared.js'], ...extra });
// handoffOnly: the child inputs show what each unit got, with no agent run.
async function roadmapUnits(args) {
  const { source } = loadOrchestration(root, 'swarm-roadmap');
  const inputs = [];
  const run = new Function('args', 'agent', 'parallel', 'pipeline', 'phase', 'log', 'budget', 'workflow',
    `return (async () => {${source.replace('export const meta', 'const meta')}})()`);
  const result = await run({ handoffOnly: true, ...args }, null, null, null, () => {}, () => {}, {}, async (_, input) => {
    inputs.push(input);
    return { id: input.id, status: 'handoff', handoff: {} };
  });
  return { inputs, result };
}

test('swarm-roadmap runs the nodes of one forest as one unit in build order', async () => {
  const nodes = [
    forestNode('a2', { forest: 'F', deps: ['a1'] }), forestNode('a1', { forest: 'F' }),
    forestNode('b', { deps: ['a2'], paths: ['src/b.js'] }),
  ];
  const { inputs, result } = await roadmapUnits({ nodes });
  assert.deepEqual(inputs.map(({ id }) => id), ['F']);
  assert.deepEqual(inputs[0].forest.map(({ id }) => id), ['a1', 'a2']);
  assert.deepEqual(inputs[0].acceptance, ['a1: a1 works', 'a2: a2 works']);
  assert.equal(result.size.ready, 1);
});

test('forests share a file up to shareLimit; lone nodes do not share', async () => {
  const forests = ['A', 'B', 'C', 'D'].map((name) => forestNode(name.toLowerCase(), { forest: name }));
  assert.equal((await roadmapUnits({ nodes: forests })).inputs.length, 3);
  assert.equal((await roadmapUnits({ nodes: forests, shareLimit: 1 })).inputs.length, 1);
  assert.equal((await roadmapUnits({ nodes: [forestNode('x'), forestNode('y')] })).inputs.length, 1);
});

// Runs swarm-roadmap over one forest whose child claims done with the given commit lines, one list per child run.
async function roadmapForest(replies, args = {}) {
  const { source } = loadOrchestration(root, 'swarm-roadmap');
  const inputs = [];
  const run = new Function('args', 'agent', 'parallel', 'pipeline', 'phase', 'log', 'budget', 'workflow',
    `return (async () => {${source.replace('export const meta', 'const meta')}})()`);
  const nodes = [forestNode('a1', { forest: 'F' }), forestNode('a2', { forest: 'F' })];
  const result = await run({ nodes, ...args }, null, null, null, () => {}, () => {}, {}, async (_, input) => {
    inputs.push(input);
    const reply = replies[inputs.length - 1];
    return { id: input.id, status: 'converged', worktree: '/w/F', commit: 'c'.repeat(40), acceptance: input.forest.flatMap(({ id, acceptance }) => acceptance.map((check) => ({ check: `${id}: ${check}`, pass: true }))), ...reply };
  });
  return { inputs, result };
}

test('swarm-roadmap sends a successor with the missing ids and accepts the forest only when all are named', async () => {
  const { inputs, result } = await roadmapForest([{ commits: ['x a1: one'] }, { commits: ['y a2: two'] }]);
  assert.equal(inputs.length, 2);
  assert.deepEqual(inputs[1].forest.map(({ id }) => id), ['a2']);
  assert.equal(inputs[1].worktree, '/w/F');
  assert.match(inputs[1].brief, /No commit names a2:/);
  const [done] = result.delivered;
  assert.equal(done.status, 'converged');
  assert.deepEqual(done.commits, ['x a1: one', 'y a2: two']);
  assert.deepEqual(done.acceptance.map(({ check }) => check), ['a1: a1 works', 'a2: a2 works']);
  assert.deepEqual(result.failed, []);
});

test('swarm-roadmap does not accept a forest that stays unnamed', async () => {
  const some = { commits: ['x a1: one'] };
  const { inputs, result } = await roadmapForest([some, some, some, some]);
  assert.equal(inputs.length, 4);
  assert.equal(result.delivered[0].status, 'unconverged');
  assert.deepEqual(result.delivered[0].handoff.missing, ['a2']);
  const tight = await roadmapForest([some], { tier: 1 });
  assert.equal(tight.inputs.length, 1);
  assert.deepEqual(tight.result.delivered[0].handoff.missing, ['a2']);
});

test('swarm-roadmap sends no successor when the child did not claim the forest done', async () => {
  const { inputs } = await roadmapForest([{ status: 'unconverged', handoff: { action: 'recover-implementer' } }]);
  assert.equal(inputs.length, 1);
});

test('implement-node starts one implementer for a whole forest', async () => {
  const { source } = loadOrchestration(root, 'implement-node');
  const run = new Function('args', 'agent', 'parallel', 'pipeline', 'phase', 'log', 'budget', 'workflow',
    `return (async () => {${source.replace('export const meta', 'const meta')}})()`);
  const forest = [{ id: 'a1', brief: 'First.', acceptance: ['one'] }, { id: 'a2', brief: 'Second.', acceptance: ['two'] }];
  const prompts = [];
  await run({ id: 'F', forest, branch: 'node/f' }, async (prompt) => { prompts.push(prompt); return {}; }, null, null, () => {}, () => {}, {}, null);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Node a1: First\./);
  assert.match(prompts[0], /a2: two/);
});
