import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle as intake } from '../../scripts/hooks/intake-gate.mjs';
import { handle as codexEdit } from '../../scripts/hooks/owner-edit-gate.mjs';
import { handle as writer } from '../../scripts/hooks/writer-cap.mjs';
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
  const request = dispatch('a', 'implementer', '');
  assert.equal(await writer(request, env), null);
  const starts = Array.from({ length: 12 }, (_, index) => writer(dispatch(`parallel-${index}`), env));
  assert.deepEqual(await Promise.all(starts), Array(12).fill(null));
  await writer({
    ...request, hook_event_name: 'PostToolUse', tool_response: { status: 'completed', agentId: 'worker' },
  }, env);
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
  await writer({ ...message, hook_event_name: 'PermissionDenied' }, env);
  // Invoke the registered stop handler so result gating and release use the same stop verdict.
  const stopped = runHookScript('result-gate', {
    ...event('SubagentStop'), stop_hook_active: true, last_assistant_message: '',
  }, env);
  assert.equal(stopped.status, 0);
  assert.equal(stopped.json, null);
  assert.equal(await writer(dispatch('c', 'tester'), env), null);
  assert.match(reason(await writer({ ...message, tool_use_id: 'message-2' }, env, Date.now() + 30 * 86_400_000)), /Writer cap/);
  await writer({ ...dispatch('c', 'tester'), hook_event_name: 'PermissionDenied' }, env);
  assert.equal(await writer({ ...message, tool_use_id: 'message-3' }, env), null);
  await writer(event('SubagentStart'), env);
  assert.match(reason(await writer(dispatch('d', 'tester'), env)), /Writer cap/);
});

test('slow dispatch and long-running agents keep capacity until confirmed stop', async (t) => {
  const [env] = fixture(t, 'implementers_per_repo: 1\n');
  const now = Date.now();
  const delayed = now + 10 * 60_000;
  const tomorrow = now + 86_400_000;
  await writer(dispatch('a'), env, now);
  await writer({ ...dispatch('a'), hook_event_name: 'PostToolUseFailure' }, env, now);
  assert.match(reason(await writer(dispatch('b', 'tester'), env, delayed)), /Writer cap/);
  await writer(event('SubagentStart'), env, delayed + 1);
  assert.match(reason(await writer(dispatch('c', 'tester'), env, tomorrow)), /Writer cap/);
  await writer(event('SubagentStop'), env, tomorrow + 1);
  assert.equal(await writer(dispatch('d', 'tester'), env, tomorrow + 2), null);
});

test('offline recovery releases only the verified abandoned dispatch', async (t) => {
  const [env] = fixture(t, 'implementers_per_repo: 1\n');
  await writer(dispatch('abandoned'), env);
  await writer(dispatch('other', 'tester', 'repo: owner/elsewhere'), env);
  const listed = runHookScript('writer-cap', '', env, { args: ['list'] });
  assert.equal(listed.status, 0);
  assert.equal(listed.json.find((row) => row.call === 'abandoned')?.phase, 'pending');
  const clear = runHookScript('writer-cap', '', env, { args: ['release-verified-stopped', 'parent', 'abandoned'] });
  assert.equal(clear.status, 0);
  assert.equal(await writer(dispatch('next'), env), null);
  assert.match(reason(await writer(dispatch('elsewhere', 'implementer', 'repo: owner/elsewhere', 'another-parent'), env)), /Writer cap/);
});

test('Imperium stop acknowledgement retains capacity, and resuming a verified stopped writer reacquires it', async (t) => {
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
  assert.match(reason(await writer(dispatch('b'), env)), /Writer cap/);
  const release = runHookScript('writer-cap', '', env, { args: ['release-verified-stopped', 'parent', 'remote'] });
  assert.equal(release.status, 0);
  assert.equal(await writer(dispatch('c'), env), null);
  const resume = pre('mcp__imperium__send_message', { session_id: 'remote-id', text: 'Resume' }, 'resume', 'different-parent');
  assert.match(reason(await writer(resume, env)), /Writer cap/);
  await writer({ ...dispatch('c'), hook_event_name: 'PermissionDenied' }, env);
  assert.equal(await writer(resume, env), null);
  assert.equal(await writer(resume, env), null, 'the same tool-use can retry');
  const second = { ...resume, tool_use_id: 'second-send' };
  assert.match(reason(await writer(second, env)), /unresolved resume/);
  assert.match(reason(await writer({ ...resume, session_id: 'another-parent' }, env)), /unresolved resume/);
  await writer({ ...second, hook_event_name: 'PermissionDenied' }, env);
  assert.match(reason(await writer(second, env)), /unresolved resume/, 'the second call cannot release the first');
  assert.match(reason(await writer(dispatch('d'), env)), /Writer cap/);
  await writer({ ...resume, hook_event_name: 'PermissionDenied' }, env);
  assert.equal(await writer(second, env), null, 'a confirmed denial allows a new attempt');
});

test('migration retains old reservations whose time limit had passed', async (t) => {
  const [env, dir] = fixture(t, 'implementers_per_repo: 1\n');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(dir, 'writer-registry.sqlite'));
  db.exec(`
    CREATE TABLE writers (
      parent TEXT, profile TEXT, repo TEXT, call TEXT, agent TEXT, live_until INTEGER, forget_after INTEGER
    );
    INSERT INTO writers VALUES
      ('parent', 'implementer', 'owner/project', 'original', 'worker', 1, 2),
      ('parent', 'aedile', 'owner/remote', 'old-stop-ack', 'remote-worker', 0, 2),
      ('parent', 'implementer', 'owner/native-stopped', 'native-stop', 'old-native', 0, 2)
  `);
  db.close();
  assert.match(reason(await writer(dispatch('a', 'tester'), env)), /Writer cap/);
  await writer({
    ...dispatch('original'), hook_event_name: 'PostToolUse', tool_response: { status: 'completed', agentId: 'worker' },
  }, env);
  assert.match(reason(await writer(dispatch('a', 'tester'), env)), /Writer cap/);
  await writer(event('SubagentStop'), env);
  assert.equal(await writer(dispatch('b', 'tester'), env), null);
  assert.match(reason(await writer(dispatch('remote', 'local-fixer', 'repo: owner/remote'), env)), /Writer cap/);
  assert.equal(await writer(dispatch('native', 'local-fixer', 'repo: owner/native-stopped'), env), null);
  const release = runHookScript('writer-cap', '', env, { args: ['release-verified-stopped', 'parent', 'old-stop-ack'] });
  assert.equal(release.status, 0);
  assert.equal(await writer(dispatch('remote-after-release', 'local-fixer', 'repo: owner/remote', 'other-parent'), env), null);
});

test('adding completion proof does not grant eligibility to pre-existing native reservations', async (t) => {
  const [env, dir] = fixture(t, 'implementers_per_repo: 1\n');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(dir, 'writer-registry.sqlite'));
  db.exec(`
    CREATE TABLE writers (
      parent TEXT NOT NULL, profile TEXT NOT NULL, repo TEXT NOT NULL, call TEXT NOT NULL,
      agent TEXT NOT NULL DEFAULT '', phase TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (parent, call)
    );
    INSERT INTO writers VALUES ('parent', 'implementer', 'owner/project', 'before-upgrade', 'worker', 'active', 0)
  `);
  db.close();

  const request = dispatch('before-upgrade');
  assert.equal(await writer(request, env), null, 'a repeated PreToolUse must not upgrade the row');
  await writer({
    ...request, hook_event_name: 'PostToolUse', tool_response: { status: 'completed', agentId: 'worker' },
  }, env);
  assert.match(reason(await writer(dispatch('contender', 'tester'), env)), /Writer cap/);

  await writer(event('SubagentStop'), env);
  const resume = pre('SendMessage', { to: 'worker', message: 'Resume' }, 'legacy-resume');
  assert.equal(await writer(resume, env), null);
  await writer(event('SubagentStart'), env);
  assert.match(reason(await writer(dispatch('contender', 'tester'), env)), /Writer cap/);
  await writer(event('SubagentStop'), env);
  assert.equal(await writer(dispatch('contender', 'tester'), env), null);
});
