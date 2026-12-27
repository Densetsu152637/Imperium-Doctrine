// A plan is kept as data with forests; the Markdown node table is the exception. Sessions read the older wording as
// permission to convert a project to a flat node table, so these phrases must not return.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const OWNER = 'skills/implementation-planning/SKILL.md';

test('the owner keeps a plan as data with forests and never flattens one', () => {
  const owner = read(OWNER);
  for (const phrase of [
    'Keep a plan as data with [forests](#forests) (plan tool 0.5.0 or later); a Markdown node table is only for a small plan that ends in one or two pull requests, or where the tool cannot run.',
    'Never turn a plan with forests back into plain nodes or a table, and put each new node into a forest when you add it.',
  ]) assert.ok(owner.includes(phrase), `${OWNER} lacks "${phrase}"`);
  assert.doesNotMatch(/^description: (.+)$/m.exec(owner)[1], /node table/i);
  assert.doesNotMatch(owner, /or a plan without forests|When a plan grows past a handful of nodes/);
});

test('the template and the guide point to the owner, and the command sequence ends with forests', () => {
  assert.ok(read('skills/implementation-planning/plan-template.md').includes('(SKILL.md#plans-as-data)'));
  const guide = read('guides/plan-tool.md');
  const sequence = /## Starting or converting a plan\n[\s\S]*?```\n([\s\S]*?)```/.exec(guide)?.[1] ?? '';
  assert.match(sequence, /^init [\s\S]*^import-md [\s\S]*^forest group\nrevision\nforest group --apply --if-revision <revision>\ncheck\n$/m);
});
