import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { section } from '../../../scripts/check-docs/markdown.mjs';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const dispatch = section(read('skills/dispatch/coordination.md'), 'Swarm orchestration').lines.join('\n');
const swarm = read('skills/swarm/SKILL.md');
const startupRoutes = JSON.parse(read('tests/startup-routes.json'));

test('every declared swarm has one invocation coordinator, including small and zerg runs', () => {
  assert.match(dispatch, /exactly one `doctrine:orchestrator` context/);
  assert.match(dispatch, /one-worker swarms, zerg runs and runnerless hosts/);
  assert.match(dispatch, /Nested workflow stages share that context/);
  assert.match(swarm, /every supported swarm workflow and mode, including a one-worker swarm and zerg/);
  assert.match(swarm, /A normal procedure remains ordinary work unless the user explicitly invokes it as a swarm/);
  const swarmOwnerRoute = startupRoutes.find((route) => route.key === 'owner says swarm, zerg, cook, ultracode, go wide, fan out or slang for a task');
  assert.ok(swarmOwnerRoute?.routes.includes('skills/dispatch/coordination.md#swarm-orchestration'));
});

test('the coordinator plans only declared work and keeps ownership and authority bounded', () => {
  assert.match(dispatch, /stable task IDs, assignment order, one owner per task/);
  assert.match(dispatch, /runPortable\(name, args, \{ coordinator \}\)/);
  assert.match(dispatch, /events `plan` or `continue`/);
  assert.match(dispatch, /decision` is `assign`, `complete` or `block`/);
  assert.match(dispatch, /unique contiguous zero-based `order`/);
  assert.match(dispatch, /A plan cannot complete/);
  assert.match(dispatch, /Malformed coordinator output is retried once/);
  assert.match(dispatch, /an unavailable coordinator fails immediately/);
  assert.match(dispatch, /runner validates each assignment against the offered IDs/);
  assert.match(dispatch, /cannot add tasks, capabilities or recursive workflows/);
  assert.match(dispatch, /Root verifies evidence and alone accepts results or makes owner decisions/);
});

test('worker capacity, budgets, recovery and runnerless handoffs remain explicit', () => {
  assert.match(dispatch, /does not take a worker slot/);
  assert.match(dispatch, /usage still counts against the invocation's total budget and host limits/);
  assert.match(dispatch, /Root alone authorizes succession after the prior context is confirmed stopped/);
  assert.match(dispatch, /Without a workflow runner, root names one driver/);
});
