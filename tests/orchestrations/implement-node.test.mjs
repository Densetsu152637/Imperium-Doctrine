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
        assert.match(prompt, /push your feature branch only/);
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
