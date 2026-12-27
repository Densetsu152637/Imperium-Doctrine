// The swarm-roadmap train mode with canned agents: sizes and threshold, scheduling, named end states, resume, repair
// limits, security review and the refusals.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { loadOrchestration } from '../../scripts/orchestrations/contracts.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { source } = loadOrchestration(root, 'swarm-roadmap');
const script = new Function('args', 'agent', 'parallel', 'pipeline', 'phase', 'log', 'budget', 'workflow',
  `return (async () => {${source.replace('export const meta', 'const meta')}})()`);

const node = (id, extra = {}) => ({ id, title: id, repo: 'alpha', root: '/work/alpha', status: 'pending', deps: [], gated: false,
  gate: '', acceptance: [`${id} works`], brief: `Build ${id}.`, paths: [`${id}/a.js`], security: false, ...extra });
const many = (count, extra = () => ({})) => Array.from({ length: count }, (_, i) => node(`n${i + 1}`, extra(i + 1)));
const train = { branch: 'swarm/x', worktree: '/work/train', base: 'origin/main', checks: [{ name: 't', command: 'node --test' }] };
const zergArgs = { zerg: true, planReview: { revision: 'r1', result: 'passed' } };
const fault = (extra = {}) => ({ severity: 'high', where: 'a.js:1', scenario: 'empty input crashes', fix: 'guard', test: 'empty', ...extra });
const clean = { findings: [], coveredAll: true };

// `ticks` gives a label or child id a duration, so completion order is scripted rather than the call order.
async function run(args, { agents = () => undefined, child = () => undefined, ticks = () => 1 } = {}) {
  const calls = [];
  const events = [];
  let heads = 0;
  const later = async (key, value) => {
    const duration = ticks(key);
    for (let i = 0; i < duration; i++) await new Promise((resolve) => setImmediate(resolve));
    events.push(`end ${key}`);
    return value;
  };
  const agent = (prompt, options) => {
    calls.push({ prompt, ...options });
    events.push(`start ${options.label}`);
    let reply = agents(prompt, options);
    if (reply === undefined) {
      if (options.label.startsWith('merge:')) {
        const units = JSON.parse(prompt.match(/Merge these in order: (\[.*?\])\. Both/)[1]);
        reply = { status: 'done', head: `h${++heads}`, compiles: true, merged: units.map((unit) => unit.id), failures: [] };
      } else if (options.label.startsWith('verify')) reply = { verdicts: [] };
      else reply = clean;
    }
    return later(options.label, reply);
  };
  const workflow = (_, input) => {
    calls.push({ prompt: input.brief, label: `build:${input.id}`, input });
    events.push(`start build:${input.id}`);
    const built = { id: input.id, status: 'built', branch: input.branch, worktree: `/work/${input.id}`, commit: `c-${input.id}`,
      acceptance: input.acceptance.map((check) => ({ check, pass: true })) };
    const reply = child(input, built);
    return later(`build:${input.id}`, reply === undefined ? built : reply);
  };
  const result = await script({ trains: { alpha: train }, stateDir: '/state', ...args }, agent, null, null, () => {}, () => {}, {}, workflow);
  const at = (event) => events.indexOf(event);
  return { result, calls, events, at, labels: calls.map((call) => call.label) };
}
const state = (result) => Object.fromEntries(result.forests.map((row) => [row.id, row.state]));

test('one forest takes the pair path, and no trains leaves the child input unchanged', async () => {
  const one = await run({ nodes: [node('a')] }, { child: (input, built) => ({ ...built, status: 'converged' }) });
  assert.deepEqual(one.labels, ['build:a']);
  assert.equal(one.calls[0].input.buildOnly, undefined);
  const old = await run({ trains: undefined, stateDir: undefined, nodes: [node('a'), node('b')] });
  assert.ok(old.calls.every((call) => call.input.buildOnly === undefined));
  assert.equal(old.result.mode, undefined);
});

test('a small swarm starts a child while the parent critic is open, joins once and finishes', async () => {
  const nodes = [node('a'), node('b', { deps: ['a'] }), node('c')];
  const { result, at, labels, calls } = await run({ nodes }, { ticks: (key) => (key === 'critic:a' ? 20 : 1) });
  assert.ok(at('start build:b') < at('end critic:a'), 'the builder did not wait for the critic');
  assert.equal(labels.filter((label) => label.startsWith('merge:')).length, 1);
  assert.match(calls.find((call) => call.label === 'build:b').prompt, /Merge the parent branches first: node\/a/);
  assert.equal(result.mode, 'swarm');
  assert.equal(result.status, 'finished');
  assert.deepEqual(result.counts, { built: 3, failed: 0, skipped: 0, givenUp: 0, notStarted: 0, total: 3 });
  assert.equal(result.remoteRuns, 0);
});

test('the threshold: 23 stay a swarm on a zerg word, 24 are a zerg, and without the word 23 run and the rest are named', async () => {
  const small = await run({ ...zergArgs, nodes: [...many(23), node('gated', { gated: true, gate: 'owner' })] });
  assert.equal(small.result.mode, 'swarm');
  assert.equal(state(small.result).gated, 'not started');
  const big = await run({ ...zergArgs, nodes: many(24) });
  assert.equal(big.result.mode, 'zerg');
  assert.equal(big.result.status, 'finished');
  const unasked = await run({ nodes: many(30) });
  assert.equal(unasked.result.mode, 'swarm');
  assert.equal(unasked.result.skippedByCap.length, 7);
  assert.equal(unasked.result.counts.built, 23);
});

test('a zerg: foundations first, a child waits for its parent in a green train, at most slots - 6 builders at once', async () => {
  const nodes = many(40, (i) => (i === 1 ? { foundation: true } : i === 2 ? { deps: ['n3'] } : {}));
  const { result, at, events } = await run({ ...zergArgs, nodes }, { ticks: (key) => (key.startsWith('build:') ? 3 : key.startsWith('critic:') ? 4 : 2) });
  assert.equal(result.status, 'finished');
  assert.ok(at('end merge:alpha:w1') < at('start build:n3'), 'the foundation wave closes before the rest starts');
  const parentMerge = events.findIndex((event, i) => event.startsWith('end merge:') && i > at('end build:n3'));
  assert.ok(parentMerge >= 0 && parentMerge < at('start build:n2'));
  let builders = 0;
  let most = 0;
  let waiting = 0;
  let backlog = 0;
  for (const event of events) {
    if (event.startsWith('start build:')) most = Math.max(most, ++builders);
    if (event.startsWith('end build:')) { builders--; waiting++; }
    if (event.startsWith('start critic:')) waiting--;
    backlog = Math.max(backlog, waiting);
  }
  assert.ok(most <= 10, `${most} builders`);
  assert.ok(backlog <= 6, `critic backlog ${backlog}`);
  assert.ok(result.trains[0].waves.length > 1);
});

test('a failed parent: one retry, then given up, every descendant skipped because of its parent', async () => {
  const nodes = [node('a'), node('b', { deps: ['a'] }), node('c', { deps: ['b'] }), node('d')];
  const { result, labels } = await run({ nodes }, { child: (input) => (input.id === 'a' ? null : undefined) });
  assert.equal(labels.filter((label) => label === 'build:a').length, 2);
  assert.deepEqual(state(result), { a: 'given up', b: 'skipped', c: 'skipped', d: 'built' });
  assert.equal(result.forests.find((row) => row.id === 'c').because, 'b');
  assert.deepEqual(result.counts, { built: 1, failed: 0, skipped: 2, givenUp: 1, notStarted: 0, total: 4 });
});

test('a blocked builder is failed and is not retried', async () => {
  const { result, labels } = await run({ nodes: [node('a'), node('b')] }, { child: (input) => (input.id === 'a' ? { id: 'a', status: 'failed', why: 'blocked' } : undefined) });
  assert.equal(state(result).a, 'failed');
  assert.equal(labels.filter((label) => label === 'build:a').length, 1);
});

test('resume starts no agent for merged or reviewed forests, repairs open findings, in any completion order', async () => {
  const nodes = [node('a'), node('b'), node('c', { deps: ['a'] })];
  const resume = { mode: 'swarm', trains: { alpha: { head: 'h0' } }, forests: { a: { sha: 'c-a', merged: true, reviewed: true }, b: { sha: 'c-b', reviewed: true } },
    findings: [{ ...fault(), id: 'critic-9', forest: 'b', repo: 'alpha', status: 'open' }] };
  for (const slow of ['build:c', 'build:b']) {
    const { result, labels } = await run({ nodes, resume }, { ticks: (key) => (key === slow ? 9 : 1) });
    assert.ok(!labels.includes('build:a') && !labels.includes('critic:a') && !labels.includes('critic:b'), labels.join());
    assert.deepEqual(labels.filter((label) => label.startsWith('build:')).sort(), ['build:b', 'build:c']);
    assert.equal(result.status, 'finished');
    assert.equal(result.counts.built, 3);
  }
});

test('a persisted zerg stays a zerg on resume even below the threshold', async () => {
  const { result } = await run({ ...zergArgs, resume: { mode: 'zerg' }, nodes: many(3) });
  assert.equal(result.mode, 'zerg');
});

test('a finding without a scenario is dropped, a dead critic is unread and reaches the seam review', async () => {
  const { result, labels, calls } = await run({ nodes: [node('a'), node('b')] }, {
    agents: (_, { label }) => (label === 'critic:a' ? null : label === 'critic:b' ? { findings: [fault({ scenario: ' ' })], coveredAll: true } : undefined),
  });
  assert.equal(labels.filter((label) => label === 'critic:a').length, 2);
  assert.ok(!labels.includes('build:repair-1'));
  assert.match(calls.find((call) => call.label === 'seam:alpha:all').prompt, /Read these unread diffs in full: \["c-a"\]/);
  assert.equal(result.status, 'finished');
});

test('partial coverage counts as unread, and an unread diff with no seam reply is not finished', async () => {
  const { result } = await run({ nodes: [node('a'), node('b')] }, {
    agents: (_, { label }) => (label === 'critic:a' ? { findings: [], coveredAll: false } : label.startsWith('seam') ? null : undefined),
  });
  assert.equal(result.forests[0].review, 'unread');
  assert.equal(result.status, 'unconverged');
});

test('a disputed finding goes to a verifier, and a refuted one is not repaired again', async () => {
  const { result, labels } = await run({ nodes: [node('a'), node('b')] }, {
    agents: (prompt, { label }) => (label === 'critic:a' ? { findings: [fault()], coveredAll: true }
      : label.startsWith('verify') ? { verdicts: [{ id: 'critic-a-1', verdict: 'refuted', evidence: 'guarded at a.js:3' }] } : undefined),
    child: (input, built) => (input.acceptance[0].startsWith('critic-a-1') ? { ...built, acceptance: [{ check: input.acceptance[0], pass: false }], summary: 'no test can fail' } : undefined),
  });
  assert.ok(labels.includes('verify:disputed'));
  assert.equal(labels.filter((label) => label === 'build:a').length, 2, 'build and one repair');
  assert.deepEqual(result.disputed.map((x) => x.verdict), ['refuted']);
  assert.equal(result.status, 'finished');
});

test('a serious finding is named to a later child and the repair checks its dependants', async () => {
  const nodes = [node('a'), node('b', { deps: ['a'] }), node('c', { deps: ['a', 'x'] }), node('x')];
  let writes = 0;
  const { calls } = await run({ nodes }, {
    // The second run of a is its repair, which is still open when c starts.
    ticks: (key) => (key === 'build:x' ? 8 : key === 'build:a' && ++writes > 1 ? 20 : 1),
    agents: (_, { label }) => (label === 'critic:a' ? { findings: [fault()], coveredAll: true } : undefined),
  });
  assert.match(calls.find((call) => call.label === 'build:c').prompt, /Known serious defects in parents.*empty input crashes/);
  assert.match(calls.find((call) => call.label === 'build:a' && call.prompt.startsWith('Repair')).prompt, /Check these dependants for the same assumption: b/);
});

test('a red cause is carried after 2 repairs: unrelated children still start, the held ones are skipped, never finished', async () => {
  const nodes = many(30, (i) => (i === 1 ? { foundation: true } : i === 2 ? { deps: ['n1'] } : i === 4 ? { deps: ['n3'] } : {}));
  const red = [{ test: 'T1', signature: 'boom', cause: 'c', forests: ['n1'] }];
  let heads = 0;
  const { result, labels } = await run({ ...zergArgs, nodes }, {
    agents: (prompt, { label }) => (label.startsWith('merge:')
      ? { status: 'done', head: `h${++heads}`, compiles: true, merged: JSON.parse(prompt.match(/in order: (\[.*?\])\. Both/)[1]).map((unit) => unit.id), failures: red }
      : undefined),
  });
  assert.ok(labels.includes('build:n4'));
  assert.equal(state(result).n2, 'skipped');
  assert.equal(result.trains[0].green, false);
  assert.equal(result.status, 'unconverged');
});

test('a train that does not compile after 2 repairs ends unconverged', async () => {
  const { result, labels } = await run({ nodes: [node('a'), node('b')] }, {
    agents: (_, { label }) => (label.startsWith('merge:') ? { status: 'done', head: 'h', compiles: false, merged: [], failures: [] } : undefined),
  });
  assert.equal(result.status, 'unconverged');
  assert.equal(labels.filter((label) => label.startsWith('build:repair-w1')).length, 2);
});

test('final rounds stop when a round does not lower the open items', async () => {
  const { result, labels } = await run({ nodes: [node('a'), node('b', { deps: ['a'] })] }, {
    agents: (_, { label }) => (label.startsWith('seam') ? { findings: [fault({ forest: 'a' })], coveredAll: true } : undefined),
    child: (input, built) => (input.id.startsWith('repair') ? { ...built, status: 'failed' } : undefined),
  });
  assert.equal(result.status, 'unconverged');
  assert.equal(labels.filter((label) => label.startsWith('build:repair-final')).length, 1);
  assert.equal(result.open.length, 1);
});

test('a merger hands over, a refused lease pauses the run', async () => {
  let merges = 0;
  const handed = await run({ nodes: [node('a'), node('b')] }, {
    agents: (_, { label }) => (label.startsWith('merge:') && ++merges === 1 ? null : undefined),
  });
  assert.equal(handed.result.status, 'finished');
  const refused = await run({ nodes: [node('a'), node('b')] }, {
    agents: (_, { label }) => (label.startsWith('merge:') ? { status: 'unproven', head: '', compiles: false, merged: [], failures: [] } : undefined),
  });
  assert.equal(refused.result.status, 'paused');
});

test('security: an auditor reads the joined head, and again after a repair; without it the run is not finished', async () => {
  const nodes = [node('a', { security: true }), node('b')];
  const { result, calls, labels } = await run({ nodes, securityModel: 'opus' }, {
    agents: (_, { label }) => (label === 'seam:alpha:all' ? { findings: [fault({ forest: 'a' })], coveredAll: true } : undefined),
  });
  assert.equal(calls.find((call) => call.label === 'critic:a').agentType, 'doctrine:auditor');
  assert.equal(calls.find((call) => call.label === 'audit:alpha').model, 'opus');
  assert.equal(result.trains[0].security, 'done');
  const dead = await run({ nodes }, { agents: (_, { label }) => (label.startsWith('audit') ? null : undefined) });
  assert.equal(dead.result.status, 'unconverged');
  assert.ok(labels.includes('audit:alpha'));
  const repaired = await run({ nodes: [node('a', { security: true }), node('b', { paths: ['a/a.js'] })] }, {
    agents: (_, { label }) => (label === 'audit:alpha' ? undefined : label === 'seam:alpha:all' ? { findings: [fault({ forest: 'a' })], coveredAll: true } : undefined),
  });
  const reads = repaired.calls.filter((call) => call.label === 'audit:alpha');
  assert.equal(reads.length, 2, 'the repaired head is read again');
  assert.match(reads[1].prompt, /git diff h1\.\.\.h2 /);
});

test('a diff that a critic says touches a security boundary gets an auditor', async () => {
  const { calls } = await run({ nodes: [node('a'), node('b')] }, {
    agents: (_, { label, agentType }) => (label === 'critic:a' && agentType === 'doctrine:critic' ? { findings: [], coveredAll: true, securityTouched: true } : undefined),
  });
  assert.ok(calls.some((call) => call.label === 'critic:a' && call.agentType === 'doctrine:auditor'));
  assert.ok(calls.some((call) => call.label === 'audit:alpha'));
});

test('the agent limit pauses the run and names what did not start', async () => {
  const { result } = await run({ nodes: many(20), agentLimit: 5 });
  assert.equal(result.status, 'paused');
  assert.ok(result.counts.notStarted > 0);
  assert.equal(result.counts.total, 20);
});

test('refusals happen before any agent starts', async () => {
  const cases = [
    [{ trains: undefined, zerg: true, nodes: many(30) }, /needs trains/],
    [{ trains: {}, nodes: many(3) }, /no entry for alpha/],
    [{ trains: { alpha: { ...train, branch: 'train/x' } }, nodes: many(3) }, /starts CI/],
    [{ trains: { alpha: { ...train, checks: [] } }, nodes: many(3) }, /no checks/],
    [{ stateDir: 'relative', nodes: many(3) }, /stateDir/],
    [{ handoffOnly: true, nodes: many(3) }, /does not combine/],
    [{ zerg: true, nodes: many(24) }, /planReview/],
    [{ nodes: [node('a'), node('b', { security: undefined })] }, /security true or false: b/],
    [{ ...zergArgs, nodes: many(24, () => ({ paths: ['one.js'] })) }, /shareLimit/],
  ];
  for (const [args, error] of cases) {
    const { result, calls } = await run(args);
    assert.match(result.error, error);
    assert.equal(calls.length, 0);
  }
});

test('every builder, merger and repair prompt holds the lease, no-push and strictness rules; every agent has a model', async () => {
  const { calls } = await run({ ...zergArgs, nodes: many(24) }, { agents: (_, { label }) => (label === 'critic:n1' ? { findings: [fault()], coveredAll: true } : undefined) });
  for (const call of calls) {
    if (call.label.startsWith('build:') || call.label.startsWith('merge:')) {
      assert.match(call.prompt, /Never push.*hardware lock lease.*never delete, skip or loosen a test/s);
    }
    if (!call.label.startsWith('build:')) assert.ok(call.model, call.label);
  }
  assert.equal(calls.find((call) => call.label === 'build:n2').input.model, 'sonnet');
  assert.equal(calls.find((call) => call.label === 'build:n2').input.effort, 'medium');
});

test('agents for independent forests: the pair path for 1, then builders, critics and one join, half with a repair', async () => {
  const single = await run({ nodes: [node('n1')] }, { child: (input, built) => ({ ...built, status: 'converged' }) });
  assert.equal(single.calls.length, 1, 'one implement-node run, which holds its own critic');
  for (const [count, plain, repaired] of [[4, 9, 11], [12, 25, 31]]) {
    assert.equal((await run({ nodes: many(count) })).calls.length, plain);
    const half = await run({ nodes: many(count) }, {
      agents: (_, { label }) => (/^critic:n\d*[02468]$/.test(label) ? { findings: [fault()], coveredAll: true } : undefined),
    });
    // A medium or higher repair adds the one seam critic.
    assert.equal(half.calls.length, repaired + 1);
  }
});
