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
  assert.match(replay, /Root pins a trusted case and revision/);
  assert.match(replay, /Match the tier 1 golden plan read and verify that `plan-check` pickup uses the fixture table/);
  assert.match(replay, /Reject missing, incompatible, extra or out-of-scope events without live fallback/);
});

test('a leaf uses shared validation and keeps successful operation evidence distinct from read-back', () => {
  const index = section(read('workflows/AGENTS.leaf.md'), 'Leaf index').lines.join('\n');
  assert.match(index, /\| Running checks or reporting results \|[^\n]+#shared-validation-rules/);
  assert.match(replay, /supplies reference and incomplete controls with fixed corpus, grader and configuration/);
  assert.match(replay, /\(validation\.md#shared-validation-rules\)/);
  assert.match(replay, /Leave unknown provenance unverified/);
  assert.match(replay, /Record acceptance and read-back separately/);
  assert.match(replay, /Retry or repair the authorized read-only verifier before reconsidering an accepted write/);
});
