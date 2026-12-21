import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle as writer } from '../../scripts/hooks/writer-cap.mjs';
import { makeTmp, rmTmp, runHookScript } from './helpers.mjs';

const REPO = 'owner/project';
const PARENT = 'launch-parent';
const WORKER = 'agent-one';
const PROFILE = 'doctrine:implementer';

function fixture(t, cap = 1) {
  const dir = makeTmp();
  t.after(() => rmTmp(dir));
  mkdirSync(join(dir, 'local-paths'));
  writeFileSync(join(dir, 'local-paths', 'overrides.md'), `implementers_per_repo: ${cap}\n`);
  return { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: dir, CLAUDE_PLUGIN_DATA: dir, DOCTRINE_DATA_DIR: dir };
}

const pre = (tool, args, call, session = PARENT) => ({
  hook_event_name: 'PreToolUse', session_id: session, tool_name: tool, tool_input: args, tool_use_id: call,
});
const launch = (call = 'launch') => pre('Agent', { subagent_type: PROFILE, prompt: `repo: ${REPO}` }, call);
const send = (call, agent = WORKER) => pre('SendMessage', { to: agent, message: 'Continue' }, call);
const nativeEvent = (name) => ({
  hook_event_name: name, session_id: PARENT, agent_type: PROFILE, agent_id: WORKER,
});
const completed = (request, agent = WORKER) => ({
  ...request, hook_event_name: 'PostToolUse', tool_response: { status: 'completed', agentId: agent },
});
const denied = (request) => ({ ...request, hook_event_name: 'PermissionDenied' });
const contender = (parent = 'contender-parent', repo = REPO) =>
  pre('Agent', { subagent_type: 'doctrine:tester', prompt: `repo: ${repo}` }, 'contender', parent);

async function expectFull(env, request = contender(), now) {
  const result = await writer(request, env, now);
  assert.match(result?.hookSpecificOutput?.permissionDecisionReason ?? '', /Writer cap/);
}

function acceptStop(env) {
  const result = runHookScript('result-gate', {
    ...nativeEvent('SubagentStop'), stop_hook_active: true, last_assistant_message: '',
  }, env);
  assert.equal(result.status, 0);
  assert.equal(result.json, null);
}

test('foreground completion without SubagentStart or SubagentStop frees capacity and keeps the resume target', async (t) => {
  const env = fixture(t);
  const request = launch();
  assert.equal(await writer(request, env), null);
  await expectFull(env);

  await writer(completed(request), env);
  assert.equal(await writer(contender(), env), null);
  await writer(completed(request), env);
  await expectFull(env, contender('another-parent'));
  await expectFull(env, send('resume-while-full'));

  await writer(denied(contender()), env);
  assert.equal(await writer(send('resume'), env), null);
  await expectFull(env);
});

test('bound foreground completion accepts only the exact structured success for the original launch', async (t) => {
  const request = launch();
  const proof = completed(request);
  const invalid = [
    ['different parent', { ...proof, session_id: 'wrong-parent' }],
    ['missing parent', { ...proof, session_id: '' }],
    ['different call', { ...proof, tool_use_id: 'wrong-call' }],
    ['missing call', { ...proof, tool_use_id: undefined }],
    ['different writer profile', { ...proof, tool_input: { ...request.tool_input, subagent_type: 'doctrine:tester' } }],
    ['reader profile', { ...proof, tool_input: { ...request.tool_input, subagent_type: 'doctrine:critic' } }],
    ['different agent ID', completed(request, 'different-agent')],
    ['numeric agent ID', completed(request, 7)],
    ['padded agent ID', completed(request, ` ${WORKER} `)],
    ['missing agent ID', { ...proof, tool_response: { status: 'completed' } }],
    ['async result', { ...proof, tool_response: { ...proof.tool_response, status: 'async_launched' } }],
    ['status string', { ...proof, tool_response: 'completed' }],
    ['encoded text', { ...proof, tool_response: JSON.stringify(proof.tool_response) }],
    ['error status', { ...proof, tool_response: { ...proof.tool_response, status: 'error' } }],
    ['error marker', { ...proof, tool_response: { ...proof.tool_response, isError: true } }],
    ['tool failure', { ...proof, hook_event_name: 'PostToolUseFailure' }],
  ];
  for (const [label, event] of invalid) {
    await t.test(label, async (subtest) => {
      const env = fixture(subtest);
      assert.equal(await writer(request, env), null);
      await writer(nativeEvent('SubagentStart'), env);

      await writer(event, env);
      await expectFull(env);

      await writer(proof, env);
      assert.equal(await writer(contender(), env), null);
    });
  }
});

test('a Task result or background Agent completion cannot replace SubagentStop', async (t) => {
  for (const tool of ['Task', 'background Agent']) {
    await t.test(tool, async (subtest) => {
      const env = fixture(subtest);
      const original = launch();
      const request = tool === 'Task' ? { ...original, tool_name: tool }
        : { ...original, tool_input: { ...original.tool_input, run_in_background: true } };
      assert.equal(await writer(request, env), null);
      await writer(nativeEvent('SubagentStart'), env);

      await writer(completed(request), env);
      // A later Agent envelope claiming foreground must not change original eligibility.
      await writer(completed(original), env);
      await expectFull(env);

      acceptStop(env);
      assert.equal(await writer(contender(), env), null);
    });
  }
});

test('pending proof cannot claim an ID already known to another writer', async (t) => {
  const env = fixture(t, 2);
  const bound = launch('bound');
  const pending = {
    ...launch('pending'),
    tool_input: { subagent_type: 'doctrine:tester', prompt: `repo: ${REPO}` },
  };
  assert.equal(await writer(bound, env), null);
  await writer(nativeEvent('SubagentStart'), env);
  assert.equal(await writer(pending, env), null);

  await writer(completed(pending), env);
  await expectFull(env);

  await writer(completed(pending, 'second-agent'), env);
  assert.equal(await writer(contender(), env), null);
  await expectFull(env, contender('another-parent'));
});

test('send before completion keeps one slot through ambiguous completion and accepted stop', async (t) => {
  const env = fixture(t, 2);
  const request = launch();
  const first = send('send-first');
  const later = send('send-later');
  assert.equal(await writer(request, env), null);
  await writer(nativeEvent('SubagentStart'), env);
  assert.equal(await writer(first, env), null);
  assert.equal(await writer(later, env), null);

  assert.equal(await writer(contender(), env), null, 'the launch and both sends occupy one slot');
  await writer(completed(request), env);
  acceptStop(env);
  await expectFull(env, contender('another-parent'));

  await writer(denied(first), env);
  await writer(denied(first), env);
  await writer(completed(request), env);
  await expectFull(env, contender('another-parent'));

  await writer(denied(later), env);
  await expectFull(env, contender('another-parent'), Date.now() + 30 * 86_400_000);
  await writer(completed(request), env);
  assert.equal(await writer(contender('another-parent'), env), null);
});

test('a delayed stop cannot free a resumed writer whose launch slot was released by completion', async (t) => {
  for (const timing of ['before resumed start', 'after resumed start']) {
    await t.test(timing, async (subtest) => {
      const env = fixture(subtest);
      const request = launch();
      const resume = send('resume');
      assert.equal(await writer(request, env), null);
      await writer(nativeEvent('SubagentStart'), env);
      await writer(completed(request), env);
      assert.equal(await writer(contender(), env), null, 'completion freed the original slot without a stop');
      await writer(denied(contender()), env);
      assert.equal(await writer(resume, env), null);
      await expectFull(env);

      await writer(completed(request), env);
      await writer(completed({ ...request, tool_use_id: resume.tool_use_id }), env);
      if (timing === 'before resumed start') acceptStop(env);
      await expectFull(env);

      await writer(nativeEvent('SubagentStart'), env);
      if (timing === 'after resumed start') acceptStop(env);
      await writer(completed(request), env);
      await expectFull(env);

      const release = runHookScript('writer-cap', '', env, {
        args: ['release-verified-stopped', PARENT, resume.tool_use_id],
      });
      assert.equal(release.status, 0);
      assert.equal(await writer(contender(), env), null);
    });
  }
});

test('exact denial of a resume frees its slot and stale denial cannot undo the next resume', async (t) => {
  const env = fixture(t);
  const request = launch();
  const first = send('resume-first');
  const later = send('resume-later');
  assert.equal(await writer(request, env), null);
  await writer(completed(request), env);
  assert.equal(await writer(first, env), null);

  await writer(denied({ ...first, session_id: 'wrong-parent' }), env);
  await expectFull(env);
  await writer(denied(first), env);
  assert.equal(await writer(contender(), env), null);

  await writer(denied(contender()), env);
  assert.equal(await writer(later, env), null);
  await writer(denied(first), env);
  await expectFull(env);
  await writer(denied(later), env);
  assert.equal(await writer(contender(), env), null);
});

test('an alias send fences terminal proof for both pending and bound foreground writers', async (t) => {
  for (const phase of ['pending', 'bound']) {
    await t.test(phase, async (subtest) => {
      const env = fixture(subtest);
      const request = launch();
      const alias = send('alias-send', 'worker-friendly-name');
      assert.equal(await writer(request, env), null);
      if (phase === 'bound') await writer(nativeEvent('SubagentStart'), env);
      assert.equal(await writer(alias, env), null);

      await writer(completed(request), env);
      if (phase === 'bound') acceptStop(env);
      const later = Date.now() + 30 * 86_400_000;
      await writer({ hook_event_name: 'Stop', session_id: PARENT }, env, later);
      await expectFull(env, contender(), later);

      await writer(denied(alias), env, later + 1);
      await writer(completed(request), env, later + 2);
      assert.equal(await writer(contender(), env, later + 3), null);
    });
  }
});

test('a stopped native writer requires an exact ID for SendMessage in its parent session', async (t) => {
  const env = fixture(t);
  const request = launch();
  const alias = send('alias-send', 'worker-friendly-name');
  assert.equal(await writer(request, env), null);
  await writer(completed(request), env);

  const deniedAlias = await writer(alias, env);
  assert.equal(deniedAlias?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(deniedAlias?.hookSpecificOutput?.permissionDecisionReason ?? '', /exact writer ID/i);
  assert.equal(await writer({ ...alias, session_id: 'another-parent' }, env), null);

  assert.equal(await writer(contender(), env), null);
  await expectFull(env, send('exact-while-full'));
  await writer(denied(contender()), env);
  assert.equal(await writer(send('exact-resume'), env), null);
  await expectFull(env);
});

test('a padded active ID cannot bypass the exact recipient requirement with a stopped writer present', async (t) => {
  const env = fixture(t);
  const stopped = launch('stopped-launch');
  const active = launch('active-launch');
  assert.equal(await writer(stopped, env), null);
  await writer(completed(stopped, 'stopped-agent'), env);
  assert.equal(await writer(active, env), null);
  await writer(nativeEvent('SubagentStart'), env);

  const padded = await writer(send('padded-recipient', ` ${WORKER} `), env);
  assert.equal(padded?.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(padded?.hookSpecificOutput?.permissionDecisionReason ?? '', /exact writer ID/i);

  const exact = send('exact-recipient');
  assert.equal(await writer(exact, env), null);
  await expectFull(env);
  await writer(denied(exact), env);
  await writer(completed(active), env);
  assert.equal(await writer(contender(), env), null);
});

test('an owner-verified stop clears an ambiguous send and allows an exact resume', async (t) => {
  const env = fixture(t);
  const request = launch();
  assert.equal(await writer(request, env), null);
  await writer(nativeEvent('SubagentStart'), env);
  assert.equal(await writer(send('overlap'), env), null);
  await writer(completed(request), env);
  await expectFull(env);

  const release = runHookScript('writer-cap', '', env, {
    args: ['release-verified-stopped', PARENT, request.tool_use_id],
  });
  assert.equal(release.status, 0);
  assert.equal(await writer(contender(), env), null);
  await writer(denied(contender()), env);
  assert.equal(await writer(send('resume-after-recovery'), env), null);
  await expectFull(env);
});

test('foreground proof leaves same-call writers in other parents and remote capacity intact', async (t) => {
  const env = fixture(t, 2);
  const request = launch();
  const parallel = { ...request, session_id: 'another-parent' };
  const remote = pre('mcp__imperium__start_session', { prompt: 'repo: owner/remote' }, 'remote', 'remote-parent');
  assert.equal(await writer(request, env), null);
  assert.equal(await writer(parallel, env), null);
  assert.equal(await writer(remote, env), null);
  await writer({
    ...remote, hook_event_name: 'PostToolUse', tool_response: { session_id: WORKER },
  }, env);
  assert.equal(await writer(contender('remote-peer', 'owner/remote'), env), null);

  await writer(completed({ ...request, session_id: remote.session_id, tool_use_id: remote.tool_use_id }), env);
  await expectFull(env, contender('remote-third', 'owner/remote'));
  await writer(completed(request), env);
  assert.equal(await writer(contender(), env), null);
  await expectFull(env, contender('third-parent'));
  await expectFull(env, contender('remote-third', 'owner/remote'));
});
