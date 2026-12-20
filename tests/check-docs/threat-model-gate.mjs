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
  for (const term of ['Frontier trigger', 'security boundary', '`doctrine:auditor`', '`doctrine:architect`', 'smallest prototype', 'acceptance checks', 'tester']) {
    assert.ok(b.includes(term), `threat-model bullet lacks "${term}"`);
  }
  assert.ok(gates.includes('goes straight to the implementation gate, after the pre-implementation threat model'), 'plan gate does not point to the step');
});

test('the critic brief for a Frontier-trigger task says to attack first and to report classes not on the list', () => {
  const b = bullet('Attack first on a Frontier-trigger task:');
  assert.ok(b, 'critic brief bullet missing');
  for (const term of ['attack', 'verbatim', 'not on the list', 'floor']) {
    assert.ok(b.includes(term), `critic brief bullet lacks "${term}"`);
  }
});
