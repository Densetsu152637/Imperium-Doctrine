// DCT-ATTACK lint: the threat-model step, its attack-first critic brief and its eval are held, not shipped, until the
// blind-falsifier check (K3) is recorded. The review-gates skill must not carry the step, the README must record the
// hold, and the eval case must not be wired while the rule is out of the release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const gates = readFileSync(join(root, 'skills/review-gates/SKILL.md'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const bullet = (lead) => gates.split('\n').find((l) => l.startsWith(`- ${lead}`)) ?? '';

test('the shipped review-gates skill carries no pre-implementation threat-model step (K3 not recorded)', () => {
  // A shipped step would run before its blind-falsifier check, which is the unvalidated state R4-1 rejected.
  assert.equal(bullet('Pre-implementation threat model:'), '', 'the threat-model bullet is shipped');
  assert.ok(!/threat model|prototype ran|attack first/i.test(gates), 'review-gates still refers to the held threat-model step');
  assert.ok(!gates.includes('after the pre-implementation threat model'), 'plan gate still points to the held step');
});

test('the critic brief keeps its pre-DCT-ATTACK scope, with no threat-model items exception', () => {
  const b = bullet('The brief carries only');
  assert.ok(b.includes('validation evidence locators. Omit root'), 'critic brief scope bullet changed beyond the hold');
  assert.equal(bullet('Attack first on a Frontier-trigger task:'), '', 'the attack-first critic bullet is shipped while the step is held');
});

test('the README records DCT-ATTACK as held, with K3 open and the design commit named', () => {
  const entry = readme.split('\n').find((l) => l.includes('DCT-ATTACK: held')) ?? '';
  assert.ok(entry, 'README has no held DCT-ATTACK entry');
  assert.ok(entry.includes('K3') && entry.includes('has not been run'), 'held entry does not state K3 is open');
  assert.ok(entry.includes('79a3599'), 'held entry does not name the design commit');
  assert.ok(!/DCT-ATTACK: a threat model/.test(readme), 'README still describes the threat model as shipped');
});

test('the threat-model-gate eval case is not wired while the rule is held', () => {
  assert.ok(!existsSync(join(root, 'evals/threat-model-gate')), 'the eval case is present while the rule is held');
  const evalReadme = readFileSync(join(root, 'evals/README.md'), 'utf8');
  assert.ok(!evalReadme.includes('`threat-model-gate`'), 'evals/README.md still lists the held case');
});
