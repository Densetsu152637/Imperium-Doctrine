import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { resolveScope } from '../../scripts/context/policy.mjs';
import { openStore } from '../../scripts/context/store.mjs';
import { build, ledgerPath, MAX_CHARS } from '../../scripts/hooks/pre-compact.mjs';
import { makeTmp, rmTmp } from './helpers.mjs';

const ROOT = { session_id: 'session-one' };
const AGENT = { ...ROOT, agent_id: 'worker-one' };
const ROOT_ID = 'a'.repeat(64);
const AGENT_ID = 'b'.repeat(64);
const RAW_EVIDENCE = 'RAW TEXT MUST NOT ENTER THE COMPACTION PROMPT';

function setup(t) {
  const directory = makeTmp();
  t.after(() => rmTmp(directory));
  return { input: { ...ROOT, cwd: directory }, env: { DOCTRINE_DATA_DIR: directory } };
}

function save(input, env, id) {
  const scope = resolveScope(input, env, 'claude');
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
    { ...input, cwd: path.dirname(input.cwd) },
  ]) {
    assert.doesNotMatch(build(other, env), /list --scope/);
  }
});

test('empty and disabled PreCompact lookups leave storage alone', (t) => {
  const { input, env } = setup(t);
  const emptyOutput = build(input, env);
  assert.doesNotMatch(emptyOutput, /list --scope/);
  assert.deepEqual(fs.readdirSync(env.DOCTRINE_DATA_DIR), []);

  save(input, env, ROOT_ID);
  for (const disabled of [{ DOCTRINE_CONTEXT: 'off' }, { CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }]) {
    assert.equal(build(input, { ...env, ...disabled }), emptyOutput);
  }
});
