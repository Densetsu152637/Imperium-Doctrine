// The Claude-visible surface is pinned by a snapshot, including the first-class orchestrator addition. The test compares
// the live tree to surface.golden.json; the mutation tests prove that each kind of edit it guards is noticed.
import '../../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GOLDEN, computeSurface } from './surface.mjs';
import { handle as leafGuard } from '../../../scripts/hooks/leaf-guard.mjs';

const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));

/** Copy just the files the snapshot reads into a temp tree, run `mutate(dir)`, return the new surface. */
function mutated(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'xhost-surface-'));
  try {
    cpSync('.claude-plugin', join(dir, '.claude-plugin'), { recursive: true });
    cpSync('hooks/hooks.json', join(dir, 'hooks/hooks.json'));
    cpSync('agents', join(dir, 'agents'), { recursive: true });
    cpSync('skills', join(dir, 'skills'), { recursive: true, filter: (src) => !/\.md$/.test(src) || /SKILL\.md$/.test(src) });
    cpSync('AGENTS.md', join(dir, 'AGENTS.md'));
    mutate(dir);
    return computeSurface(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const edit = (dir, file, fn) => writeFileSync(join(dir, file), fn(readFileSync(join(dir, file), 'utf8')));

test('the live tree matches the Claude surface golden', () => {
  assert.deepEqual(computeSurface(), golden);
});

test('the surface covers the expected counts', () => {
  assert.equal(golden.plugin.workflows.length, 26);
  assert.equal(golden.hooks.length, 23);
  assert.equal(Object.keys(golden.agents).length, 16);
  assert.equal(Object.keys(golden.skills).length, 26);
  assert.equal(golden.skills['code-audit'].description, 'Use when auditing code.');
  assert.match(golden.agentsMdSha256, /^[0-9a-f]{64}$/);
});

test('Claude keeps Agent and Task at root while the orchestrator returns structured assignments', () => {
  const host = readFileSync('hosts/claude-code.md', 'utf8');
  assert.match(host, /orchestrator may coordinate and assign only workers authorized in the root brief/);
  assert.match(host, /returns a structured assignment batch to root/);
  assert.match(host, /root forwards each worker brief and reconciles returns/);
  assert.match(host, /orchestrator has no direct `Agent` or `Task` access/);
  assert.match(host, /Ordinary leaves also have no `Agent` or `Task` access/);
  assert.match(host, /Do not grant generic or recursive dispatch/);
  assert.match(host, /orchestrator[^\n]*does not call `Agent` or `Task`/);
  assert.match(readFileSync('hooks/hooks.json', 'utf8'), /"matcher": "Agent\|Task"[\s\S]*?leaf-guard\.mjs/);

  for (const [profile, agentId] of [['orchestrator', 'coordinator-1'], ['implementer', 'worker-1']]) {
    for (const tool_name of ['Agent', 'Task']) {
      const decision = leafGuard({
        hook_event_name: 'PreToolUse',
        tool_name,
        agent_id: agentId,
        agent_type: `doctrine:${profile}`,
      });
      assert.equal(decision?.hookSpecificOutput?.permissionDecision, 'deny', `${profile} cannot use ${tool_name}`);
    }
  }
  for (const tool_name of ['Agent', 'Task']) {
    assert.equal(leafGuard({ hook_event_name: 'PreToolUse', tool_name }), null, `root may use ${tool_name}`);
  }
});

test('an unmutated copy equals the golden (the mutation harness is sound)', () => {
  assert.deepEqual(mutated(() => {}), golden);
});

test('a plugin.json key change is detected', () => {
  const s = mutated((d) => edit(d, '.claude-plugin/plugin.json', (t) => JSON.stringify({ ...JSON.parse(t), extraKey: 1 }, null, 2)));
  assert.notDeepEqual(s.plugin, golden.plugin);
});

test('a hooks.json matcher change is detected', () => {
  const s = mutated((d) => edit(d, 'hooks/hooks.json', (t) => t.replace('Bash|PowerShell', 'Bash')));
  assert.notDeepEqual(s.hooks, golden.hooks);
});

test('a guard that loses onFailure and an advisory hook that gains it are detected', () => {
  const lost = mutated((d) => edit(d, 'hooks/hooks.json', (t) => t.replace(/(git-guard\.mjs"\], "timeout": 15), "onFailure": "block"/, '$1')));
  assert.notDeepEqual(lost.hooks, golden.hooks);
  const gained = mutated((d) => edit(d, 'hooks/hooks.json', (t) => t.replace(/(leaf-guard\.mjs"\], "timeout": 10)/, '$1, "onFailure": "block"')));
  assert.notDeepEqual(gained.hooks, golden.hooks);
});

test('an agent frontmatter key or model change is detected', () => {
  const s = mutated((d) => edit(d, 'agents/critic.md', (t) => t.replace('model: sonnet', 'model: opus')));
  assert.notDeepEqual(s.agents, golden.agents);
  const k = mutated((d) => edit(d, 'agents/critic.md', (t) => t.replace('tier: specialist\n', 'tier: specialist\nextra: x\n')));
  assert.notDeepEqual(k.agents.critic.keys, golden.agents.critic.keys);
});

test('a skill description change is detected', () => {
  const s = mutated((d) => edit(d, 'skills/coding/SKILL.md', (t) => t.replace('Use when writing', 'Use when you are writing')));
  assert.notDeepEqual(s.skills, golden.skills);
});

test('one byte of AGENTS.md is detected', () => {
  const s = mutated((d) => edit(d, 'AGENTS.md', (t) => `${t} `));
  assert.notEqual(s.agentsMdSha256, golden.agentsMdSha256);
});
