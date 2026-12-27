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
    { args: fixture.agents.plan, directLabels: [], allowance: 3 },
  ];
  for (const { args, directLabels, allowance } of cases) {
    const { contract, run } = await runCase('swarm-roadmap', 1, { args });
    assert.deepEqual(run.trace.filter((event) => !run.childEvents.has(event)).map(({ label }) => label), directLabels);
    const dispatched = run.children.filter(({ resolved }) => resolved);
    assert.deepEqual(dispatched.map(({ input }) => [input.id, input.tier, input.agentBudget]), [['EX/1', 1, allowance]]);
    assert.equal(run.result.mode, 'single');
    assert.deepEqual(run.result.size, { ready: 2, servable: 3, width: 1, runs: 1 });
    assert.deepEqual(run.result.skippedByCap, ['EX/2', 'EX/4']);
    assert.deepEqual(run.result.blocked.map(({ id }) => id), ['EX/3']);
    assert.deepEqual(run.result.forests.map(({ id, state }) => [id, state]), [['EX/1', 'built'], ['EX/2', 'waiting'], ['EX/3', 'blocked'], ['EX/4', 'ready']]);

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
