// Content contract for the defect-class ledger: its storage is a field of the worktree record, the gate names a
// fallback store, and publication copies it into the PR description.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

test('ledger: worktree record lists the Defect classes field', () => {
  const s = read('skills/worktrees/SKILL.md');
  assert.match(s, /Fields:[^\n]*`Defect classes` ledger/);
});

test('ledger: review gates name the record field and a fallback store', () => {
  const s = read('skills/review-gates/SKILL.md');
  assert.match(s, /`Defect classes` field of the node's \[worktree record\]/);
  assert.match(s, /no worktree record entry[^.]*review record root holds/);
});

test('ledger: fix routes close the class in the diff and the rest of the closure artifact', () => {
  const s = read('skills/review-gates/SKILL.md');
  assert.equal((s.match(/in the diff and the rest of the revised artifact under review/g) ?? []).length, 2);
});

test('ledger: publication copies the section into the PR description', () => {
  assert.match(read('skills/git-publication/SKILL.md'), /copies the gate's `Defect classes` section/);
});
