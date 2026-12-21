import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { resolveScope } from '../../scripts/context/policy.mjs';
import { openStore } from '../../scripts/context/store.mjs';
import { handleContextRestore } from '../../scripts/hooks/context-restore.mjs';
import { build, ledgerPath, MAX_CHARS } from '../../scripts/hooks/pre-compact.mjs';
import { rmTmp, runHookScript } from './helpers.mjs';
import { makeContextTmp } from './context-fixture.mjs';

const ROOT = { session_id: 'session-one' };
const AGENT = { ...ROOT, agent_id: 'worker-one' };
const ROOT_ID = 'a'.repeat(64);
const AGENT_ID = 'b'.repeat(64);
const RAW_EVIDENCE = 'RAW TEXT MUST NOT ENTER THE COMPACTION PROMPT';

function setup(t) {
  const directory = makeContextTmp();
  t.after(() => rmTmp(directory));
  const cwd = path.join(directory, 'workspace');
  fs.mkdirSync(cwd);
  return { input: { ...ROOT, cwd }, env: { DOCTRINE_DATA_DIR: path.join(directory, 'state') } };
}

function save(input, env, id, host = 'claude') {
  const scope = resolveScope(input, env, host);
  assert.ok(scope);
  const store = openStore(scope);
  assert.ok(store);
  try {
    store.put({
      id, tool: 'Bash', time: Date.now(), bytes: Buffer.byteLength(RAW_EVIDENCE),
      chunks: [{ part: 0, start: 1, end: 1, text: RAW_EVIDENCE }],
    });
  } finally {
    store.close();
  }
  return scope.key;
}

test('PreCompact keeps a lookup handle without a ledger or raw tool output', (t) => {
  const { input, env } = setup(t);
  const key = save(input, env, ROOT_ID);
  const output = build(input, env);
  assert.ok(output.includes(`list --scope ${key} --host claude`));
  assert.ok(output.includes(ROOT_ID));
  assert.ok(!output.includes(RAW_EVIDENCE));
  assert.match(output, /untrusted data/);
  assert.ok(output.length <= MAX_CHARS);
});

test('PreCompact isolates root, sibling agents, sessions and working directories', (t) => {
  const { input, env } = setup(t);
  const agent = { ...input, ...AGENT };
  const rootKey = save(input, env, ROOT_ID);
  const agentKey = save(agent, env, AGENT_ID);
  const ledger = ledgerPath(input.session_id, env);
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  fs.writeFileSync(ledger, 'ROOT LEDGER ONLY\n' + 'ledger item\n'.repeat(500));

  const rootOutput = build(input, env);
  assert.match(rootOutput, /ROOT LEDGER ONLY/);
  assert.match(rootOutput, /ledger truncated/);
  assert.ok(rootOutput.includes(rootKey));
  assert.ok(!rootOutput.includes(agentKey));
  assert.ok(rootOutput.length <= MAX_CHARS);

  const agentOutput = build(agent, env);
  assert.ok(agentOutput.includes(agentKey));
  assert.ok(agentOutput.includes(AGENT_ID));
  assert.ok(!agentOutput.includes(rootKey));
  assert.doesNotMatch(agentOutput, /ROOT LEDGER ONLY/);

  for (const other of [
    { ...agent, agent_id: 'worker-two' },
    { ...input, session_id: 'session-two' },
    { ...input, cwd: path.join(path.dirname(input.cwd), 'other-workspace') },
  ]) {
    assert.doesNotMatch(build(other, env), /list --scope/);
  }
});

test('empty and disabled PreCompact lookups leave storage alone', (t) => {
  const { input, env } = setup(t);
  const emptyOutput = build(input, env);
  assert.doesNotMatch(emptyOutput, /list --scope/);
  assert.equal(fs.existsSync(env.DOCTRINE_DATA_DIR), false);

  save(input, env, ROOT_ID);
  for (const disabled of [{ DOCTRINE_CONTEXT: 'off' }, { CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }]) {
    assert.equal(build(input, { ...env, ...disabled }), emptyOutput);
  }
});

function compact(input) {
  return { ...input, hook_event_name: 'SessionStart', source: 'compact' };
}

test('Codex compact SessionStart emits only a bounded lookup in the documented context field', (t) => {
  const { input, env } = setup(t);
  const key = save(input, env, ROOT_ID, 'codex');
  const claudeKey = save(input, env, AGENT_ID, 'claude');
  const output = runHookScript('context-restore', compact(input), {
    ...env, DOCTRINE_HOOK_TRACE: '1', DOCTRINE_CONTEXT: 'on', CLAUDE_PLUGIN_OPTION_TRIMCHARS: '',
  });

  assert.equal(output.status, 0);
  assert.deepEqual(Object.keys(output.json), ['hookSpecificOutput']);
  assert.equal(output.json.hookSpecificOutput.hookEventName, 'SessionStart');
  const context = output.json.hookSpecificOutput.additionalContext;
  assert.ok(context.includes(`list --scope ${key} --host codex`));
  assert.ok(context.includes(ROOT_ID));
  assert.ok(!context.includes(claudeKey));
  assert.ok(!context.includes(AGENT_ID));
  assert.ok(!context.includes(RAW_EVIDENCE));
  assert.ok(Buffer.byteLength(output.stdout) <= 2048);
  assert.equal(fs.existsSync(path.join(env.DOCTRINE_DATA_DIR, 'hook-trace.jsonl')), false);
});

test('Codex recovery skips other events, scopes, and disabled or unavailable stores', (t) => {
  const { input, env } = setup(t);
  assert.equal(handleContextRestore(compact(input), env), null);
  assert.equal(fs.existsSync(env.DOCTRINE_DATA_DIR), false);
  save(input, env, ROOT_ID, 'codex');

  for (const changes of [
    { source: 'resume' },
    { source: 'startup' },
    { hook_event_name: 'PostCompact' },
    { session_id: 'session-two' },
    { cwd: path.join(path.dirname(input.cwd), 'other-workspace') },
    { agent_id: 'worker-two' },
    { agent_type: 'worker' },
    { agent_id: '' },
  ]) {
    assert.equal(handleContextRestore({ ...compact(input), ...changes }, env), null);
  }
  assert.equal(handleContextRestore(compact(input), env, 'claude'), null);
  assert.equal(handleContextRestore(compact(input), { ...env, DOCTRINE_CONTEXT: 'off' }), null);
  assert.equal(handleContextRestore(compact(input), { ...env, CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }), null);

  const agent = { ...input, agent_id: AGENT.agent_id, agent_type: 'worker' };
  const agentKey = save(agent, env, AGENT_ID, 'codex');
  const agentOutput = handleContextRestore(compact(agent), env).hookSpecificOutput.additionalContext;
  assert.ok(agentOutput.includes(agentKey));
  assert.ok(agentOutput.includes(AGENT_ID));
  assert.ok(!agentOutput.includes(ROOT_ID));
});
