import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, new URL('../../../', import.meta.url)), 'utf8');
const sharedSkill = 'skills/everyday-tasks/SKILL.md';
const guidePath = 'skills/everyday-tasks/practice.md';
const guide = read(guidePath);

/** The supporting file an everyday-tasks request reaches through the leaf index, for a trigger cue. */
function supportingFileFor(cue, readFile = read) {
  const leafIndex = readFile('workflows/AGENTS.leaf.md').split('## Leaf index')[1] ?? '';
  const entry = /^\| (Non-code personal work[^|]*)\| `doctrine:everyday-tasks`/m.exec(leafIndex)?.[1];
  // A handover is neither personal nor business work by its name, so the entry row has to say it.
  if (!entry || (cue === 'shift handover' && !entry.includes(cue))) return null;
  const table = readFile(sharedSkill).split('## Supporting files')[1]?.split('\n## ')[0] ?? '';
  const rows = [...table.matchAll(/^\| \[[^\]]+\]\(([^)]+)\) \| ([^|]+)\|/gm)];
  const row = rows.find(([, , when]) => when.toLowerCase().includes(cue));
  return row ? posix.join(posix.dirname(sharedSkill), row[1]) : null;
}

test('a shift handover and a practical lesson reach the guide, for root and leaf alike', () => {
  assert.match(read('workflows/AGENTS.root.md'), /^Shared owners: .*\(AGENTS\.leaf\.md#leaf-index\)/m);
  for (const cue of ['shift handover', 'teaching a practical skill']) assert.equal(supportingFileFor(cue), guidePath, cue);
  const withoutRow = (path) => (path === sharedSkill ? read(path).replace(/^\| \[Handover and teaching\].*\n/m, '') : read(path));
  assert.equal(supportingFileFor('shift handover', withoutRow), null);
  const leafPath = 'workflows/AGENTS.leaf.md';
  const withoutEntryCue = (path) => (path === leafPath ? read(path).replace(' shift handover;', '') : read(path));
  assert.equal(supportingFileFor('shift handover', withoutEntryCue), null);
  assert.match(read(sharedSkill), /^Role: .*Load when: .*\bshift handovers\b/m);
});

test('nearby requests go elsewhere', () => {
  // Drafting a note to a colleague is Messages; a repository newcomer is coding onboarding.
  assert.equal(supportingFileFor('drafting an email'), 'skills/everyday-tasks/messages.md');
  assert.equal(supportingFileFor('first work in a new repo'), null);
  assert.match(read('workflows/AGENTS.leaf.md'), /^\| First work in a new repo[^|]*\| \[onboarding\]/m);
  // Passing an agent's unfinished work on is root coordination, not a shift handover.
  assert.doesNotMatch(guide.split('\n').find((line) => line.startsWith('Role:')), /agent|context|ownership/i);
});

test('the guide keeps checks that can fail a handover or an answer key', () => {
  assert.match(guide, /Every source item has an entry or a stated reason/);
  assert.match(guide, /fails the check/);
  assert.match(guide, /copying the example's result fails/);
  assert.match(guide, /someone who has not seen it solve the exercise/);
  assert.match(guide, /Label a key that could not be checked `unchecked`/);
});

test('a learner gets an exercise only after its key is checked', () => {
  const lesson = guide.split('## Teach a practical skill')[1];
  const steps = [...lesson.matchAll(/^\d\. (.+)$/gm)].map(([, text]) => text);
  const check = steps.findIndex((text) => /check the key independently/.test(text));
  const giveOut = steps.findIndex((text) => /Set the exercise/.test(text));
  assert.ok(check >= 0 && giveOut > check);
  assert.match(steps.at(-1), /another new exercise, put through the same check/);
});

test('the recipe example is correct and its exercise cannot be passed by copying', () => {
  const number = (pattern) => Number(pattern.exec(guide)?.[1]);
  const [base, serves, wanted, result] = /Worked: (\d+) g of flour serves (\d+)\. For (\d+),.*use .*= (\d+) g\./.exec(guide).slice(1).map(Number);
  const [amount, people, target] = /Exercise: (\d+) g of rice serves (\d+)\. How much serves (\d+)\?/.exec(guide).slice(1).map(Number);
  const key = number(/Key: (\d+) g\./);
  assert.equal(base * (wanted / serves), result);
  assert.equal((amount / people) * target, key);
  assert.notEqual(key, result);
  assert.notEqual(target / people, wanted / serves);
});
