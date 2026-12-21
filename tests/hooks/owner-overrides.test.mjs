import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle as intake } from '../../scripts/hooks/intake-gate.mjs';
import { handle as codexEdit } from '../../scripts/hooks/owner-edit-gate.mjs';
import { handle as writer } from '../../scripts/hooks/writer-cap.mjs';
import { PENDING_MS, LIVE_MS } from '../../scripts/hooks/lib/writer-registry.mjs';
import { makeTmp, rmTmp, runHookScript } from './helpers.mjs';

function fixture(t, rules) {
  const dir = makeTmp();
  t.after(() => rmTmp(dir));
  const env = { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: dir, CLAUDE_PLUGIN_DATA: dir, DOCTRINE_DATA_DIR: dir };
  if (rules) {
    mkdirSync(join(dir, 'local-paths'));
    writeFileSync(join(dir, 'local-paths', 'overrides.md'), rules);
  }
  return [env, dir];
}

const reason = (result) => result?.hookSpecificOutput?.permissionDecisionReason;
const pre = (tool, args, call = 'call', parent = 'parent') => ({
  hook_event_name: 'PreToolUse', session_id: parent, tool_name: tool, tool_input: args, tool_use_id: call,
});
const dispatch = (call, profile = 'implementer', prompt = 'repo: owner/project', parent) =>
  pre('Agent', { subagent_type: 'doctrine:' + profile, prompt }, call, parent);
const event = (name, id = 'worker') => ({
  hook_event_name: name, session_id: 'parent', agent_type: 'doctrine:implementer', agent_id: id,
});

test('no overrides preserves intake and creates no writer state', async (t) => {
  const [env, dir] = fixture(t);
  assert.equal(await writer(dispatch('a', 'implementer', ''), env), null);
  assert.equal(existsSync(join(dir, 'writer-registry.sqlite')), false);
  assert.match(reason(intake(pre('Edit', { file_path: 'src/index.ts' }), env)), /DOCTRINE-DENY:intake/);
});

test('root can update the roadmap after intake while code edits route to a leaf', (t) => {
  const [env] = fixture(t, 'root_edits_code: false\n');
  const edit = pre('Edit', { file_path: 'src/index.ts' });
  const road = pre('Write', { file_path: 'docs/plans/ecosystem-roadmap.md' });
  assert.match(reason(intake(road, env)), /DOCTRINE-DENY:intake/);
  intake({ ...pre('Read', { file_path: 'workflows/root-delegation.md' }), hook_event_name: 'PostToolUse' }, env, 'post');
  assert.match(reason(intake(edit, env)), /local mechanical fixer/);
  assert.equal(intake(road, env), null);
  assert.equal(intake({ ...edit, agent_id: 'worker' }, env), null);
});

test('Codex checks every patch target, including rename destinations', (t) => {
  const [env] = fixture(t, 'root_edits_code: false\n');
  const patch = pre('apply_patch', { command: '*** Begin Patch\n*** Update File: docs/roadmap.md\n*** End Patch' });
  assert.equal(codexEdit(patch, env), null);
  patch.tool_input.command += '\n*** Move to: docs/program.js';
  assert.match(reason(codexEdit(patch, env)), /root_edits_code is false/);
  assert.equal(codexEdit({ ...patch, agent_id: 'worker' }, env), null);
});

test('writer cap admits only one concurrent writer and requires repo for writing profiles', async (t) => {
  const [env] = fixture(t, 'implementers_per_repo: 1\n');
  assert.match(reason(await writer(dispatch('missing', 'tester', ''), env)), /add repo:/);
  assert.match(reason(await writer(dispatch('fixer', 'local-fixer', ''), env)), /add repo:/);
  assert.equal(await writer(dispatch('critic', 'critic', ''), env), null);
  const concurrent = await Promise.all([
    writer(dispatch('a'), env),
    writer(dispatch('b', 'tester', 'repo: OWNER/PROJECT', 'other-parent'), env),
  ]);
  const denied = concurrent.map(reason).filter(Boolean);
  assert.equal(denied.length, 1);
  assert.match(denied[0], /Writer cap of 1 reached/);
  assert.equal(await writer(dispatch('other', 'tester', 'repo: owner/elsewhere'), env), null);
});

test('Claude start binds the reservation and stop frees the slot, with one slot on resume', async (t) => {
  const [env] = fixture(t, 'implementers_per_repo: 1\n');
  await writer(dispatch('a'), env);
  await writer(event('SubagentStart'), env);
  const message = pre('SendMessage', { to: 'worker', message: 'Resume' }, 'message-1');
  assert.equal(await writer(message, env), null);
  assert.match(reason(await writer(dispatch('b', 'tester'), env)), /Writer cap/);
  // Invoke the registered stop handler so result gating and release use the same stop verdict.
  const stopped = runHookScript('result-gate', {
    ...event('SubagentStop'), stop_hook_active: true, last_assistant_message: '',
  }, env);
  assert.equal(stopped.status, 0);
  assert.equal(stopped.json, null);
  assert.equal(await writer(dispatch('c', 'tester'), env), null);
  assert.match(reason(await writer({ ...message, tool_use_id: 'message-2' }, env)), /Writer cap/);
  await writer({ ...dispatch('c', 'tester'), hook_event_name: 'PostToolUseFailure' }, env);
  assert.equal(await writer({ ...message, tool_use_id: 'message-3' }, env), null);
  await writer(event('SubagentStart'), env);
  assert.match(reason(await writer(dispatch('d', 'tester'), env)), /Writer cap/);
});

test('a failed preflight and expired reservations free capacity', async (t) => {
  const [env] = fixture(t, 'implementers_per_repo: 1\n');
  const now = Date.now();
  await writer(dispatch('a'), env, now);
  await writer({ ...dispatch('a'), hook_event_name: 'PermissionDenied' }, env, now);
  assert.equal(await writer(dispatch('b'), env, now), null);
  assert.equal(await writer(dispatch('c'), env, now + PENDING_MS + 1), null);
  await writer(event('SubagentStart'), env, now + PENDING_MS + 2);
  assert.equal(await writer(dispatch('d'), env, now + PENDING_MS + LIVE_MS + 3), null);
});

test('write-enabled Imperium sessions share the writer cap and stop releases it', async (t) => {
  const [env] = fixture(t, 'implementers_per_repo: 1\n');
  const start = pre('mcp__imperium__start_session', { prompt: 'repo: owner/project' }, 'remote');
  assert.match(reason(await writer({ ...start, tool_input: {} }, env)), /add repo:/);
  assert.equal(await writer({ ...start, tool_input: { read_only: true } }, env), null);
  assert.equal(await writer(start, env), null);
  const started = { ...start, hook_event_name: 'PostToolUse', tool_response: [{ type: 'text', text: '{"session_id":"remote-id"}' }] };
  await writer(started, env);
  assert.match(reason(await writer(dispatch('a'), env)), /Writer cap/);
  const stop = { ...pre('mcp__imperium__stop_session', { session_id: 'remote-id' }), hook_event_name: 'PostToolUse' };
  await writer({ ...stop, tool_response: { isError: true } }, env);
  assert.match(reason(await writer(dispatch('a'), env)), /Writer cap/);
  await writer({ ...stop, tool_response: { session_id: 'remote-id', stopped: true } }, env);
  assert.equal(await writer(dispatch('b'), env), null);
});
