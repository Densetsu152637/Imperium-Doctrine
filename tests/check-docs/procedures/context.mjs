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

const root = read('workflows/AGENTS.root.md');
const leaf = read('workflows/AGENTS.leaf.md');
const recovery = read('skills/recovery/SKILL.md');
const stalls = read('skills/recovery/stalls.md');

test('the root recovery route contains checkpoint evidence and the leaf reports through its own entrance', () => {
  assert.match(root, /recovery before substantive execution.*doctrine:recovery.*\(Context recovery\)/);
  assert.equal(roleOf(recovery), 'root');
  assert.match(sectionText(recovery, 'Context recovery'), /^### Checkpoint evidence$/m);

  assert.match(sectionText(leaf, 'Loading'), /reread this entrance, your profile and the manifest owners/);
  assert.match(sectionText(leaf, 'Execution and return'), /skills\/recovery\/stalls\.md/);
  assert.equal(roleOf(stalls), 'shared');
  assert.match(sectionText(stalls, 'Stalls and recovery'), /stopping the old writer and verifying writes ceased/);
  assert.match(sectionText(recovery, 'Interrupted processes'), /a leaf reports evidence about its own task to root/);
});

test('an identified checkpoint takes precedence over candidate metadata and stale history', () => {
  const selection = sectionText(recovery, 'Checkpoint evidence');
  assert.match(selection, /Use the checkpoint identified for the active task/);
  assert.match(selection, /If the reference is missing, inspect only bounded metadata/);
  assert.match(selection, /verify the task, project, host scope and current authority before reading a candidate/);
  assert.match(selection, /Hold a mismatched, expired or stale checkpoint/);
});

test('checkpoint comparisons attach outcomes to the checked revision and separate incomparable metrics', () => {
  const evidence = sectionText(recovery, 'Checkpoint evidence');
  assert.match(evidence, /assigned base.*committed.*staged.*unstaged.*untracked/);
  assert.match(evidence, /revision, command, checked scope, verdict and evidence locator/);
  assert.match(evidence, /Mark missing or stale results unverified/);
  assert.match(evidence, /coverage or test-count deltas only when their scopes match/);
});

test('an interrupted process stays pending when the original instance cannot be verified', () => {
  const recoverySteps = sectionText(recovery, 'Interrupted processes');
  assert.match(recoverySteps, /process ID, start time and task owner/);
  assert.match(recoverySteps, /\*\*Live\*\*.*leave it and its ownership intact/);
  assert.match(recoverySteps, /\*\*Dead\*\*.*verified exit.*final effect/);
  assert.match(recoverySteps, /\*\*Unknown\*\*.*PID alone.*keep the effect pending/);
  assert.match(recoverySteps, /If recording the outcome fails.*report the failure.*pending/);
});

test('an import requires recorded consent and a supported, reversible destination preview', () => {
  const importSteps = sectionText(recovery, 'Checkpoint import and migration');
  assert.match(importSteps, /explicit consent.*source.*destination.*allowed fields/);
  assert.match(importSteps, /If consent, scope or a supported operation is missing, stop before reading content/);
  assert.match(importSteps, /Preview.*before applying/);
  assert.match(importSteps, /source bytes and repository revision are unchanged/);
  assert.match(importSteps, /Keep invalid legacy records out of the destination/);
  assert.match(importSteps, /If verification fails, use the destination rollback/);
});
