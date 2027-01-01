import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { loadOrchestration } from '../../scripts/orchestrations/contracts.mjs';
import { runWorkflow } from '../../scripts/orchestrations/runtime.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { source, fixture } = loadOrchestration(root, 'implement-node');
const [writerLabel, criticLabel] = Object.keys(fixture.agents);
const writer = fixture.failures['critic-missing-findings'].agents[writerLabel];
const passed = { check: 'ok', pass: true };

const execute = async (acceptance, review, extraArgs = {}) => {
  const run = await runWorkflow({
    source,
    args: { ...fixture.args, commitOnly: false, acceptance: ['ok'], ...extraArgs, tier: 2 },
    tier: 2,
    dispatch: (prompt, { label }) => {
      if (label === writerLabel) {
        assert.match(prompt, /push only your assigned feature branch/);
        assert.match(prompt, /open a draft PR against/);
        return { ...writer, acceptance };
      }
      if (label === criticLabel) return review();
      assert.fail(label);
    },
  });
  assert.equal(run.error, null);
  assert.deepEqual(run.trace.map(({ label }) => label), [writerLabel, criticLabel]);
  return run.result;
};

const assertWrittenHandoff = (result, acceptance) => {
  const { handoff } = result;
  assert.equal(result.pushed, true);
  assert.equal(result.commit, writer.commit);
  assert.equal(handoff.head, writer.commit);
  for (const key of ['branch', 'worktree', 'pr']) {
    assert.equal(result[key], writer[key]);
    assert.equal(handoff[key], writer[key]);
  }
  assert.deepEqual(result.acceptance, acceptance);
  assert.deepEqual(handoff.reportedAcceptance, acceptance);
};

for (const [scenario, review] of [
  ['critic throws', () => { throw new Error('boom'); }],
  ['critic returns nothing', () => null],
  ['critic omits findings', () => ({})],
  ['critic returns a non-list findings field', () => ({ findings: {} })],
]) {
  test(scenario, async () => {
    const result = await execute([passed], review);
    const { handoff } = result;
    assert.equal(result.status, 'unconverged');
    assert.equal(handoff.action, 'resume-pr-review');
    assert.equal(handoff.initialReview, null);
    assert.deepEqual(result.rounds, []);
    assert.deepEqual(result.open, []);
    assertWrittenHandoff(result, [passed]);
  });
}

for (const [scenario, answers, extraArgs] of [
  ['missing answers', []],
  ['a passing answer for a different check', [{ check: 'other', pass: true }]],
  ['a negative answer', [{ check: 'ok', pass: false }]],
  ['an invalid answer', [{ check: 'ok', pass: 'yes' }]],
  ['missing writer-defined checks', [], { acceptance: [] }],
]) {
  test(scenario, async () => {
    const result = await execute(answers, () => ({ findings: [] }), extraArgs);
    assert.equal(result.status, 'unconverged');
    assert.equal(result.handoff.action, 'verify-acceptance');
    assert.deepEqual(result.handoff.initialReview, { head: writer.commit, findingCount: 0 });
    assertWrittenHandoff(result, answers);
  });
}

test('a passing acceptance check and explicit empty findings permit binding the pair', async () => {
  const result = await execute([passed], () => ({ findings: [] }));
  assert.equal(result.status, 'handoff');
  assert.equal(result.handoff.action, 'bind-reviewed-pair');
});

test('open findings go to triage before incomplete acceptance', async () => {
  const review = fixture.agents[criticLabel];
  const result = await execute([], () => review);
  assert.equal(result.status, 'unconverged');
  assert.equal(result.handoff.action, 'triage-pr-findings');
  assert.deepEqual(result.open, review.findings);
});

test('the commit-only golden retains the exact JavaScript root handoff without authorizing publication', async () => {
  const tier = 2;
  const run = await runWorkflow({ source, args: { ...fixture.args, tier }, tier, fixture });
  assert.equal(run.error, null);
  const { handoff, commit, branch, worktree, pushed, pr, open } = run.result;
  assert.equal(commit, writer.commit);
  assert.equal(pushed, false);
  assert.equal(pr, null);
  assert.equal(handoff.pr, null);
  assert.equal(handoff.repoKey, fixture.args.repoKey);
  assert.equal(handoff.base, fixture.args.base);
  assert.equal(handoff.branch, branch);
  assert.equal(handoff.worktree, worktree);
  assert.equal(handoff.head, commit);
  assert.deepEqual(handoff.workerTasks, {
    implementer: fixture.args.id,
    critic: fixture.args.id + '/gate-impl-r1',
  });
  assert.deepEqual(handoff.workerLabels, { implementer: writerLabel, critic: criticLabel });
  assert.equal(handoff.owners, null);
  assert.deepEqual(handoff.initialReview, { head: commit, findingCount: open.length });
});

const handover = { finished: 'parser', left: 'wire the parser into the command', files: ['src/a.js'], head: writer.commit };
const runHandover = async (replies, args = {}, tier = 2) => {
  const prompts = [];
  const queue = [...replies];
  const run = await runWorkflow({
    source,
    args: { ...fixture.args, commitOnly: false, acceptance: ['ok'], ...args, tier },
    tier,
    dispatch: (prompt, { label }) => {
      prompts.push({ label, prompt });
      return label === criticLabel ? { findings: [] } : queue.shift();
    },
  });
  assert.equal(run.error, null);
  return { result: run.result, prompts, labels: prompts.map(({ label }) => label) };
};
const finished = { ...writer, acceptance: [passed] };
const partial = { ...writer, acceptance: [], handover };

test('a hand-over starts a fresh implementer in the same worktree before the critic', async () => {
  const { result, prompts, labels } = await runHandover([partial, finished]);
  assert.deepEqual(labels, [writerLabel, `${writerLabel}:h1`, criticLabel]);
  assert.ok(prompts[1].prompt.includes(writer.worktree));
  assert.ok(prompts[1].prompt.includes('wire the parser into the command'));
  assert.deepEqual(result.agents, { implementers: 2, critics: 1 });
  assert.equal(result.handoff.workerLabels.implementer, `${writerLabel}:h1`);
});

test('a reply of nothing is a hand-over from the branch state', async () => {
  const { labels, prompts } = await runHandover([null, finished]);
  assert.deepEqual(labels, [writerLabel, `${writerLabel}:h1`, criticLabel]);
  assert.match(prompts[1].prompt, /returned nothing: take the state from the branch/);
});

test('hand-overs stop at the limit and no critic reviews unfinished work', async () => {
  const { result, labels } = await runHandover([partial, partial, partial, partial, finished]);
  assert.equal(labels.length, 4);
  assert.equal(result.status, 'unconverged');
  assert.equal(result.handoff.action, 'recover-implementer');
  assert.deepEqual(result.handoff.handover, handover);
  assert.deepEqual(result.agents, { implementers: 4, critics: 0 });
});

test('tier 1 keeps three agents: one fresh implementer and the critic', async () => {
  assert.deepEqual((await runHandover([partial, finished], {}, 1)).labels, [writerLabel, `${writerLabel}:h1`, criticLabel]);
  const stuck = await runHandover([partial, partial, finished], {}, 1);
  assert.equal(stuck.labels.length, 2);
  assert.equal(stuck.result.handoff.action, 'recover-implementer');
});

test('a forest reports its agent counts without any hand-over', async () => {
  const { result } = await runHandover([{ ...writer, commits: ['abc N1: b'], acceptance: [{ check: 'N1: ok', pass: true }] }], { acceptance: [], forest: [{ id: 'N1', brief: 'b', acceptance: ['ok'] }] });
  assert.deepEqual(result.agents, { implementers: 1, critics: 1 });
});

const forestArgs = { acceptance: [], forest: ['N1', 'N2'].map((id) => ({ id, brief: `build ${id}`, acceptance: ['ok'] })) };
const forestHead = (...commits) => ({ ...writer, commits, acceptance: ['N1: ok', 'N2: ok'].map((check) => ({ check, pass: true })) });

test('a forest writer is required and told to report its commits', async () => {
  const writerCalls = async (args) => {
    const calls = [];
    await runWorkflow({
      source, args: { ...fixture.args, commitOnly: false, acceptance: ['ok'], ...args, tier: 2 }, tier: 2,
      dispatch: (prompt, { label, schema }) => {
        calls.push({ label, prompt, schema });
        return label === criticLabel ? { findings: [] } : forestHead('a1 N1', 'a2 N2');
      },
    });
    return calls[0];
  };
  const forest = await writerCalls(forestArgs);
  assert.ok(forest.schema.required.includes('commits'));
  assert.match(forest.prompt, /return every commit of the branch since the base in commits as "<sha> <subject>"/);
  assert.match(forest.schema.properties.handover.description, /A tool-call limit is reason limit/);
  assert.ok(!(await writerCalls({})).schema.required.includes('commits'));
  assert.match(source.toString(), /completion[\s\S]{0,200}carries commits/);
});

test('a forest with a node no commit names gets a successor with the missing ids', async () => {
  const { result, prompts, labels } = await runHandover([forestHead('a1 N1: first'), forestHead('a2 N2: second')], forestArgs);
  assert.deepEqual(labels, [writerLabel, `${writerLabel}:h1`, criticLabel]);
  assert.match(prompts[1].prompt, /No commit on the branch names these nodes of the unit: N2\./);
  assert.deepEqual(result.commits, ['a1 N1: first', 'a2 N2: second']);
  assert.deepEqual(result.agents, { implementers: 2, critics: 1 });
});

test('a longer or nested id does not name a node, and a reply without commits names none', async () => {
  const { prompts } = await runHandover([forestHead('a N10: x', 'b N2/T1: y', 'c N1.5: z'), forestHead('d N1 and N2.')], forestArgs);
  assert.match(prompts[1].prompt, /nodes of the unit: N1, N2\./);
  const silent = await runHandover([{ ...forestHead(), commits: undefined }, forestHead('N1, N2: both')], forestArgs);
  assert.equal(silent.labels.length, 3);
});

test('a forest still unnamed at the limit is not reviewed and reports the missing ids', async () => {
  const first = forestHead('a1 N1: first');
  const { result, labels } = await runHandover([first, first, first, first], forestArgs);
  assert.equal(labels.length, 4);
  assert.equal(result.status, 'unconverged');
  assert.equal(result.handoff.action, 'recover-implementer');
  assert.deepEqual(result.handoff.missing, ['N2']);
});

test('a blocked forest is not respawned for its missing ids', async () => {
  const stop = { reason: 'blocked', resume_when: 'the field exists' };
  const { result, labels } = await runHandover([{ ...forestHead('a1 N1: first'), handover: { ...unfinished, stop } }, forestHead()], forestArgs);
  assert.deepEqual(labels, [writerLabel]);
  assert.deepEqual(result.handoff.missing, ['N2']);
});

test('a recorded completion of a forest must name every node', async () => {
  const sha = 'd'.repeat(40);
  const done = { branch: fixture.args.branch, baseRef: fixture.args.base || 'origin/main', base: sha, reviewedBase: sha, head: sha, reviewedHead: sha, worktree: '/w/f', open: [], acceptance: forestHead().acceptance };
  const args = { ...forestArgs, owners: { implementer: 'writer-1', critic: 'critic-1' } };
  const short = (await runHandover([], { ...args, completion: { ...done, commits: ['a1 N1: first'] } })).result;
  assert.equal(short.handoff.action, 'resume-implementer');
  assert.deepEqual(short.handoff.missing, ['N2']);
  const whole = (await runHandover([], { ...args, completion: { ...done, commits: ['a1 N1', 'a2 N2'] } })).result;
  assert.equal(whole.status, 'converged');
});

const chainArgs = (extra = {}) => ({ chains: [[{
  id: 'C1', brief: 'do it', branch: 'node/c1', worktree: '/w/c1', repoKey: 'o/r', baseSha: 'b'.repeat(40), acceptance: ['ok'], ...extra,
}]] });
const chainHead = { worktree: '/w/c1', branch: 'node/c1', commit: 'c'.repeat(40), pr: '', summary: 's', acceptance: [passed] };
const runChainOnce = async (replies, args) => {
  const queue = [...replies];
  const run = await runWorkflow({
    source, args: { ...args, commitOnly: true, tier: 2 }, tier: 2,
    dispatch: (prompt, { label }) => (label.startsWith('critic:') ? { findings: [] } : queue.shift()),
  });
  assert.equal(run.error, null);
  return { node: run.result.chains[0].nodes[0], labels: run.trace.map(({ label }) => label) };
};

test('a chain node continues after a hand-over and names the last writer', async () => {
  const { node, labels } = await runChainOnce([{ ...chainHead, handover }, chainHead], chainArgs({ start: true }));
  assert.deepEqual(labels, ['implement:C1', 'implement:C1:h1', 'critic:C1:r1']);
  assert.deepEqual(node.agents, { implementers: 2, critics: 1 });
  assert.equal(node.handoff.workerLabels.implementer, 'implement:C1:h1');
});

test('a fix round moves to a fresh implementer by a handover transition, at most three times', async () => {
  const owners = { implementer: 'writer-1', critic: 'critic-1' };
  let { node } = await runChainOnce([], chainArgs({ owners, checkpoint: undefined }));
  const step = async (checkpoint, transition, ownersNow) => (await runChainOnce([], chainArgs({ owners: ownersNow, checkpoint, transition }))).node;
  let cp = node.checkpoint;
  const fresh = { id: 'R1-1', severity: 'high', title: 't', location: 'a:1', evidence: 'e', fix: 'f', class: 'c' };
  cp = (await step(cp, { kind: 'implement', head: null, worker: 'writer-1', written: chainHead }, owners)).checkpoint;
  cp = (await step(cp, { kind: 'review', head: cp.head, base: cp.base, worker: 'critic-1', findings: [fresh], withdrawn: [] }, owners)).checkpoint;
  cp = (await step(cp, { kind: 'triage', head: cp.head, accepted: ['R1-1'] }, owners)).checkpoint;
  assert.equal(cp.stage, 'fix');
  let current = owners;
  for (const n of [2, 3, 4]) {
    node = await step(cp, { kind: 'handover', head: cp.head, worker: current.implementer, successor: `writer-${n}` }, current);
    current = { implementer: `writer-${n}`, critic: 'critic-1' };
    cp = node.checkpoint;
    assert.equal(node.handoff.action, 'resume-implementer');
    assert.deepEqual(cp.owners, current);
  }
  node = await step(cp, { kind: 'handover', head: cp.head, worker: current.implementer, successor: 'writer-5' }, current);
  assert.equal(node.handoff.action, 'verify-transition');
});

const unfinished = { open: [{ item: 'wire', do: 'wire the parser' }], next: 'edit src/a.js:10', stop: { reason: 'limit' }, dead_ends: ['a regex parser'] };

test('the successor gets the hand-over whole, with the continuing rules', async () => {
  const { prompts, labels } = await runHandover([{ ...partial, handover: unfinished }, finished]);
  assert.deepEqual(labels, [writerLabel, `${writerLabel}:h1`, criticLabel]);
  assert.ok(prompts[1].prompt.includes(JSON.stringify(unfinished)));
  assert.match(prompts[1].prompt, /check state\.sha .*start at next .*add to this hand-over/);
});

test('an empty reply keeps the last hand-over', async () => {
  const { prompts } = await runHandover([{ ...partial, handover: unfinished }, null, finished]);
  assert.ok(prompts[2].prompt.includes(JSON.stringify(unfinished)));
});

test('a blocked hand-over goes back to root without a fresh implementer or a critic', async () => {
  const blocked = { ...unfinished, stop: { reason: 'blocked', resume_when: 'the field exists' } };
  const { result, labels } = await runHandover([{ ...partial, handover: blocked }, finished]);
  assert.deepEqual(labels, [writerLabel]);
  assert.equal(result.handoff.action, 'recover-implementer');
  assert.deepEqual(result.handoff.handover, blocked);
});

const buildOnly = async (reply) => runWorkflow({
  // The fixture's run is CPU-bound, which has its own text.

  source, args: { ...fixture.args, noBuilds: false, buildOnly: true, effort: 'medium', acceptance: ['ok'], tier: 2 }, tier: 2, dispatch: reply,
});

test('build-only starts no critic, publishes nothing and returns built', async () => {
  const run = await buildOnly((prompt) => {
    assert.match(prompt, /never acquire a hardware lock, start no compile, build, test suite or benchmark, and never wait or sleep/);
    assert.match(prompt, /Name every new or changed test in tests, .* or give the reason in noTests/);
    assert.doesNotMatch(prompt, /\blease|local-proof\.mjs/);
    assert.doesNotMatch(prompt, /merge-evidence run/);
    assert.doesNotMatch(prompt, /open a draft PR against/);
    return { ...writer, acceptance: [passed], tests: [{ name: 't', item: 'ok' }], noTests: 'none' };
  });
  assert.equal(run.error, null);
  assert.deepEqual(run.trace.map(({ label }) => label), [writerLabel]);
  assert.deepEqual([run.result.tests, run.result.noTests], [[{ name: 't', item: 'ok' }], 'none']);
  assert.equal(run.result.status, 'built');
  assert.equal(run.result.pr, null);
  assert.equal(run.result.pushed, false);
});

test('build-only hands over to a fresh implementer and reports a writer that never finishes as failed', async () => {
  const run = await buildOnly((_, { label }) => ({ ...writer, handover: { open: [label], next: 'go on' } }));
  assert.equal(run.error, null);
  assert.equal(run.trace.length, 4);
  assert.equal(run.result.status, 'failed');
  assert.equal(run.result.why, 'unfinished');
});
