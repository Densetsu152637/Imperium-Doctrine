import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { section } from '../../../scripts/check-docs/markdown.mjs';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const replay = section(read('guides/workflow-scripts.md'), 'Offline fixture replay').lines.join('\n');

test('root selects the replay revision through the existing workflow guidance', () => {
  const owners = section(read('workflows/AGENTS.root.md'), 'Owner index').lines.join('\n');
  assert.match(owners, /\| Owner says swarm[^\n]+\| `doctrine:swarm` \|/);
  assert.match(read('skills/swarm/SKILL.md'), /\[workflow scripts\]\(\.\.\/\.\.\/guides\/workflow-scripts\.md\)/);
  assert.match(replay, /Root selects the trusted case and revision/);
  assert.match(replay, /supplied plan read against the tier 1 golden call/);
  assert.match(replay, /Stop on any of them without a live fallback/);
});

test('a leaf uses shared validation and keeps successful operation evidence distinct from read-back', () => {
  const index = section(read('workflows/AGENTS.leaf.md'), 'Leaf index').lines.join('\n');
  assert.match(index, /\| Running checks or reporting results \|[^\n]+#shared-validation-rules/);
  assert.match(replay, /reference fixture and an incomplete control, keeping corpus, grader and configuration fixed/);
  assert.match(replay, /\(validation\.md#shared-validation-rules\)/);
  assert.match(replay, /Unverified provenance stays unverified/);
  assert.match(replay, /accepted but read-back failed or was unavailable, record the operation and verifier separately/);
  assert.match(replay, /retry the authorized read-only verifier before reconsidering the write/);
});
