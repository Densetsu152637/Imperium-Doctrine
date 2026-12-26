import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runChecks, validateGoal, verdict } from '../../../scripts/pursue/goal.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8').replaceAll('\r\n', '\n');
const guide = read('skills/pursue/check-in.md').replaceAll(/\s+/g, ' ');

function assertCurrentBatchPending(text) {
  assert.match(
    text,
    /a batch for r17 with two undelivered comments is pending while r17 is current\./,
    'Current r17 batch must remain pending',
  );
}

test('root reaches the artifact review procedure from the pursued-goal check-in', () => {
  assert.match(read('skills/pursue/SKILL.md'), /\[check-in snapshot\]\(check-in\.md\)/);
  assert.match(guide, /Role: root\./);
  assert.match(guide, /## Artifact feedback at check-in Before closing an explicitly opened artifact review/);
  assertCurrentBatchPending(guide);
  assert.match(guide, /r17 when r18 is current.*stale/);
});

test('the pending assertion rejects a resolved current batch even with later pending receipt text', () => {
  const reversed = guide.replace(
    'is pending while r17 is current.',
    'is resolved while r17 is current.',
  );
  assert.notEqual(reversed, guide);
  assert.match(reversed, /A batch for r17 when r18 is current is stale and needs a fresh decision\./);
  assert.match(reversed, /confirmed receipt resolves the pending batch once\./);
  assert.throws(() => assertCurrentBatchPending(reversed), /Current r17 batch must remain pending/);
});

test('root distinguishes a duplicate receipt, a changed revision, and uncertain delivery', () => {
  assert.match(guide, /same receipt.*already reconciled/);
  assert.match(guide, /new snapshot.*fresh decision/);
  assert.match(guide, /unreadable or disagrees.*pending/);
  assert.match(guide, /Receipt comparison authorizes no resend/);
  assert.match(guide, /current revision or delivery evidence is unavailable, record it as unknown/);
});

test('critic gets scoped evidence and can challenge the completion observation', () => {
  assert.match(guide, /Give the independent critic.*revision and evidence locators/);
  assert.match(guide, /\[review brief\]\(\.\.\/review-gates\/SKILL\.md#critic-brief\)/);
  assert.match(guide, /critic can verify.*without opening the payload/);
  assert.match(guide, /Check for the actual completion observation/);
  assert.match(guide, /Keep independent authorized work moving/);
});

test('pursue refuses completion when a command succeeds without the expected observation', async () => {
  const goal = validateGoal({
    schema: 'doctrine-goal/1',
    id: 'artifact-check-in',
    text: 'The supplied completion observation names the reviewed revision',
    checks: [{
      id: 'current-observation',
      cmd: 'read the supplied completion observation',
      expect: { stdout: 'verified r17' },
      timeoutSec: 1,
    }],
  });
  assert.equal(goal.ok, true);

  const completed = await runChecks(goal.value, {
    run: async () => ({ exit: 0, stdout: 'verified r17' }),
  });
  assert.equal(verdict(completed).line, 'done');

  const missing = await runChecks(goal.value, {
    run: async () => ({ exit: 0, stdout: 'review command finished' }),
  });
  assert.equal(verdict(missing).line, 'not done: current-observation');
  assert.match(missing[0].reason, /expected "verified r17"/);

  const stale = await runChecks(goal.value, {
    run: async () => ({ exit: 0, stdout: 'verified r16' }),
  });
  assert.equal(verdict(stale).line, 'not done: current-observation');
});
