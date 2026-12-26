import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { roleOf, section } from '../../../scripts/check-docs/markdown.mjs';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

function sectionText(document, heading) {
  const result = section(document, heading);
  assert.ok(result, `Missing section: ${heading}`);
  return result.lines.join('\n');
}

function orderedSteps(document, steps) {
  steps.reduce((offset, step) => {
    const index = document.indexOf(step, offset);
    assert.ok(index >= offset, `Missing or out of order: ${step}`);
    return index + step.length;
  }, 0);
}

const root = read('workflows/AGENTS.root.md');
const leaf = read('workflows/AGENTS.leaf.md');
const recovery = read('skills/recovery/SKILL.md');
const stalls = read('skills/recovery/stalls.md');

function rootSection(heading) {
  assert.match(sectionText(root, 'Owner index'), /recovery before substantive execution.*doctrine:recovery.*\(Context recovery\)/);
  assert.equal(roleOf(recovery), 'root');
  return sectionText(sectionText(recovery, 'Context recovery'), heading);
}

function checkpointDisclosure(evidence) {
  orderedSteps(evidence, [
    'inspect only bounded metadata from records already authorized for this task',
    'Verify the candidate task, project, host scope and current authority',
    'Hold a mismatched, expired or stale checkpoint without displaying its metadata or opening its body.',
    'Only after those checks may you display the authorized task ID, locator, revision and last step or open its checkpoint.'
  ]);
}

function destinationPreflight(evidence) {
  orderedSteps(evidence, [
    "the user's explicit consent",
    'stop before reading content or writing to the destination.',
    'Confirm that the supported operation can write only the named destination',
    'Record the source checksum and current revision for verification.',
    'Preview the accepted records',
    'Prepare a usable destination rollback point before applying either operation.',
    'After applying, verify',
    'If verification fails, restore the destination from the rollback point'
  ]);
}

test('root recovery opens an identified current checkpoint and holds a stale or foreign-host candidate', () => {
  const evidence = rootSection('Checkpoint evidence');
  assert.match(evidence, /Use the checkpoint identified for the active task\./);
  checkpointDisclosure(evidence);
  assert.match(evidence, /task T-17.*matching Codex checkpoint.*newer Claude record.*one stale revision.*both stay unopened and undisclosed/);
  const disclose = 'Only after those checks may you display the authorized task ID, locator, revision and last step or open its checkpoint.';
  const disclosedEarly = evidence.replace(disclose, '').replace(
    'Verify the candidate task, project, host scope and current authority',
    disclose
  ).replace('Hold a mismatched, expired or stale checkpoint', 'Verify the candidate task, project, host scope and current authority. Hold a mismatched, expired or stale checkpoint');
  assert.throws(() => checkpointDisclosure(disclosedEarly), /Missing or out of order/);
});

test('root pairs checkpoint outcomes with their checked revision and compares only equivalent metrics', () => {
  const evidence = rootSection('Checkpoint evidence');
  assert.match(evidence, /assigned base.*committed.*staged.*unstaged.*untracked/);
  assert.match(evidence, /revision, command, checked scope, verdict and evidence locator/);
  assert.match(evidence, /Mark missing or stale results unverified/);
  assert.match(evidence, /coverage or test-count deltas only when their scopes match/);
});

test('a leaf with a reused PID follows the stall path and root holds retry and transfer', () => {
  assert.match(sectionText(leaf, 'Loading'), /reread this entrance, your profile and the manifest owners/);
  const stalled = sectionText(leaf, 'Execution and return');
  assert.match(stalled, /skills\/recovery\/stalls\.md.*report to root/);
  assert.equal(roleOf(stalls), 'shared');
  assert.match(sectionText(stalls, 'Stalls and recovery'), /stopping the old writer and verifying writes ceased/);
  const steps = rootSection('Interrupted processes');

  assert.match(steps, /process ID, start time and task owner/);
  assert.match(steps, /\*\*Live\*\*.*leave it and its ownership intact/);
  assert.match(steps, /\*\*Dead\*\*.*verified exit.*final effect/);
  const holdUnknown = /^- \*\*Unknown\*\* includes a PID alone, a reused PID without an exit record, or unavailable supervisor evidence\. In each case, keep the effect pending and defer retries or ownership transfer until reconciled\. Continue independent authorized work\.$/m;
  assert.match(steps, holdUnknown);
  assert.doesNotMatch(steps.replace('Continue independent authorized work.', 'Retry the same invocation immediately.'), holdUnknown);
  assert.match(steps, /If recording the outcome fails.*report the failure.*pending/);
  assert.match(steps, /task T-17.*PID 420.*different start time.*leaf reports.*Root records.*holds retry and transfer/);
});

test('root stops an in-place upgrader and prepares rollback for a failed destination verification', () => {
  const steps = rootSection('Checkpoint import and migration');
  destinationPreflight(steps);
  assert.match(steps, /Keep invalid legacy records out of the destination/);
  assert.match(steps, /in-place upgrader.*stop before running it/);
  assert.match(steps, /destination view fails to rebuild.*restore the destination.*keep the source untouched/);
  assert.throws(
    () => destinationPreflight(steps.replace('Prepare a usable destination rollback point before applying either operation.', '')),
    /Missing or out of order/
  );
});
