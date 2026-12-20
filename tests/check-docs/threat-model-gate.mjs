// DCT-ATTACK lint: the review-gates skill names the Frontier-trigger threat model step and its two options, and the
// critic brief says to attack first and to report classes that are not on the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const gates = readFileSync(join(root, 'skills/review-gates/SKILL.md'), 'utf8');
const bullet = (lead) => gates.split('\n').find((l) => l.startsWith(`- ${lead}`)) ?? '';

test('the pre-implementation threat model names its trigger, both options and what the items become', () => {
  const b = bullet('Pre-implementation threat model:');
  assert.ok(b, 'bullet missing');
  // Directive phrases, not keywords: a reversed items rule ("the items do not become acceptance checks") must fail.
  for (const phrase of [
    'single-leaf work that hits a Frontier trigger',
    '(a) a `doctrine:auditor` threat model',
    '(b) a `doctrine:architect` smallest prototype',
    'The items the step returns become the implementer\'s acceptance checks and the tester\'s cases',
  ]) {
    assert.ok(b.includes(phrase), `threat-model bullet lacks the directive "${phrase}"`);
  }
  assert.ok(!/do not become|does not become|never become|not become acceptance/i.test(b), 'threat-model bullet reverses the items rule');
  assert.ok(gates.includes('goes straight to the implementation gate, after the pre-implementation threat model'), 'plan gate does not point to the step');
});

test('the critic brief for a Frontier-trigger task carries the items, says to attack them first, and treats the list as a floor', () => {
  const b = bullet('Attack first on a Frontier-trigger task:');
  assert.ok(b, 'critic brief bullet missing');
  // Directive phrases, not keywords: a reversed rule ("do not attack the list", "the list is a ceiling") must fail.
  for (const phrase of [
    'the brief carries its items verbatim',
    'says to attack them first, then to report each defect class that is not on the list',
    'The critic treats the list as a floor, not a ceiling.',
  ]) {
    assert.ok(b.includes(phrase), `critic brief bullet lacks the directive "${phrase}"`);
  }
  assert.ok(!/ceiling for the critic|not attack|do not attack|must not attack/i.test(b), 'critic brief bullet reverses the attack rule');
  // The attack-first rule is conditional on a threat model or prototype step (K2); an unconditional sentence widens it.
  assert.ok(!/Without such a step|regardless of|every Frontier-trigger task/i.test(b), 'critic brief bullet widens attack-first beyond K2');
});

test('the critic brief bullet names the threat-model exception to its carries-only list', () => {
  const b = bullet('The brief carries only');
  assert.ok(b, 'critic brief scope bullet missing');
  assert.ok(
    b.includes('plus, on a Frontier-trigger task with a threat-model or prototype step, that step\'s items (see Attack first below)'),
    'critic brief scope bullet does not name the threat-model items exception',
  );
});
