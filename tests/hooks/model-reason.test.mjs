import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decisionOf, makeTmp, reasonOf, rmTmp, runHookScript } from './helpers.mjs';
import { guarded } from '../../scripts/hooks/pursue-policy.mjs';
import { openReservations, withWriterRegistry } from '../../scripts/hooks/lib/writer-registry.mjs';

const data = makeTmp();
after(() => rmTmp(data));

let calls = 0;
const event = (toolInput, extra = {}) => ({
  hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 's1', tool_use_id: `t${++calls}`,
  tool_input: { subagent_type: 'doctrine:explorer', prompt: 'Task.', ...toolInput }, ...extra,
});
const run = (input, env = {}) => runHookScript('pursue-policy', input, {
  DOCTRINE_DATA_DIR: data, CLAUDE_PLUGIN_DATA: data, DOCTRINE_PURSUE_POLICY: '', CLAUDE_PLUGIN_OPTION_MODELCHECK: '', DOCTRINE_MODEL_CHECK: '', ...env,
});
const dispatch = (model, prompt = 'Task.', env) => run(event({ model, prompt }), env);
const context = (r) => r.json?.hookSpecificOutput?.additionalContext ?? '';
const passes = (r) => assert.equal(r.stdout, '');
const refused = (r, pattern) => {
  assert.equal(decisionOf(r), 'deny');
  assert.match(reasonOf(r), /^DOCTRINE-DENY:model-reason: /);
  assert.match(reasonOf(r), pattern);
};

describe('model reason check', () => {
  test('a dispatch names a model, except a fork', () => {
    for (const model of [undefined, '', 'inherit']) refused(dispatch(model), /Name a model.*starting at haiku.*Model reason: /);
    passes(run(event({ subagent_type: 'fork' })));
    passes(dispatch('haiku'));
  });

  test("a missing model is refused for Doctrine's and the host's general agents, noted for other types", () => {
    for (const type of [undefined, '', 'general-purpose', 'claude', 'Explore', 'Plan', 'doctrine:critic']) {
      refused(run(event({ subagent_type: type })), /Name a model/);
    }
    for (const type of ['plugin-dev:agent-creator', 'claude-code-guide']) {
      const r = run(event({ subagent_type: type }));
      assert.equal(decisionOf(r), null);
      assert.match(context(r), new RegExp(`${type} may pin its own model`));
      refused(run(event({ subagent_type: type, model: 'opus' })), /is Frontier/);
      refused(run(event({ subagent_type: type, model: 'sonnet' })), /above Economy/);
    }
  });

  test('above Economy the brief holds a reason line, and the repeated call with one passes', () => {
    refused(dispatch('sonnet'), /sonnet is above Economy.*haiku.*Model reason: <why haiku cannot do it>/);
    refused(dispatch('sonnet', 'Task.\nThe model reason: is hard'), /above Economy/);
    refused(dispatch('sonnet', 'Task.\nModel reason: <why haiku cannot do it>'), /above Economy/);
    refused(dispatch('sonnet', 'Task.\nModel reason:   \nMore.'), /above Economy/);
    passes(dispatch('sonnet', 'Task.\nModel reason: a hook change with many conventions'));
    passes(dispatch('sonnet', 'Task.\r\n- **Model reason:** integration across hosts\r\nMore.'));
    passes(dispatch('sonnet', 'Model reason: owner order'));
    for (const line of ['**Model reason**: x', '1. Model reason: x', '2) Model reason: x', '## Model reason: x']) passes(dispatch('sonnet', `Task.\n${line}`));
    refused(dispatch('sonnet', 'Task.\n**Model reason:**'), /above Economy/);
  });

  test('Frontier names a trigger of the closed list or owner order', () => {
    for (const model of ['opus', 'fable']) {
      refused(dispatch(model), /is Frontier\. Consider sonnet.*security boundary.*owner order/);
      refused(dispatch(model, 'Model reason: it is important and large'), /is Frontier/);
    }
    for (const trigger of ['security boundary', 'public interface change', 'concurrency', 'persistence', 'migration',
      'irreversible operation', 'invention', 'a lower-tier attempt that already failed', 'a lower-tier attempt has failed',
      'public interfaces', 'security boundaries', 'two migrations', 'owner order']) {
      passes(dispatch('opus', `Task.\nModel reason: ${trigger} - detail`));
    }
  });

  test('an unknown model passes with a note', () => {
    const r = dispatch('claude-next');
    assert.equal(decisionOf(r), null);
    assert.match(context(r), /claude-next is not in the host's tier mapping/);
  });

  test('a subagent, SendMessage and a switched-off check are left alone', () => {
    passes(run(event({}, { agent_id: 'a1' })));
    passes(run(event({ to: 'a1', message: 'go' }, { tool_name: 'SendMessage' })));
    for (const env of [{ CLAUDE_PLUGIN_OPTION_MODELCHECK: 'false' }, { DOCTRINE_MODEL_CHECK: 'off' }]) passes(dispatch('opus', 'Task.', env));
  });

  test('a refused writer dispatch reserves no writer slot', async () => {
    const env = { DOCTRINE_DATA_DIR: data, CLAUDE_PLUGIN_DATA: data, CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: data };
    mkdirSync(join(data, 'local-paths'));
    writeFileSync(join(data, 'local-paths', 'overrides.md'), 'implementers_per_repo: 1\n');
    const writer = { subagent_type: 'doctrine:implementer', model: 'sonnet', prompt: 'repo: owner/repo', run_in_background: true };
    refused(run(event(writer), env), /above Economy/);
    assert.equal((await withWriterRegistry(env, openReservations)).length, 0);
    passes(run(event({ ...writer, prompt: 'repo: owner/repo\nModel reason: ordinary implementation' }), env));
    assert.equal((await withWriterRegistry(env, openReservations)).length, 1);
  });

  test('the check also runs ahead of an enabled worker policy', () => {
    refused(run(event({}), { DOCTRINE_PURSUE_POLICY: '1' }), /Name a model/);
  });

  test('a workflow script gets a reminder, never a refusal', () => {
    const workflow = (script, env) => run(event({}, { tool_name: 'Workflow', tool_input: { script } }), env);
    for (const env of [{}, { DOCTRINE_PURSUE_POLICY: '1' }]) {
      const r = workflow("await agent('a', { model: 'opus' })", env);
      assert.equal(decisionOf(r), null);
      assert.match(context(r), /sets 1 model\(s\) above Economy/);
    }
    passes(workflow("// Model reason: invention\nawait agent('a', { model: 'opus' })"));
    passes(workflow("await agent('a', { model: 'haiku' }); await agent('b', { model: SPEC.model })"));
  });

  test('a failing check lets the dispatch through with one warning', async () => {
    const next = async () => null;
    for (const load of [async () => { throw new Error('broken'); }, async () => ({ check: () => { throw new Error('broken'); } })]) {
      const out = await guarded(event({}), {}, next, load);
      assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
      assert.match(out.systemMessage, /was not checked/);
      assert.equal(out.hookSpecificOutput.additionalContext, out.systemMessage);
    }
  });
});
