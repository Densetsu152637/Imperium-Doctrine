import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { decisionOf, reasonOf, runHookScript } from './helpers.mjs';

const run = (tool, extra = {}) => runHookScript('leaf-guard', { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { prompt: 'x' }, session_id: 's1', ...extra });

describe('leaf-guard', () => {
  for (const tool of ['Agent', 'Task']) {
    test(`${tool} from a subagent is denied`, () => {
      const r = run(tool, { agent_id: 'a1', agent_type: 'general-purpose' });
      assert.equal(r.status, 0);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /^DOCTRINE-DENY:leaf-spawn: /);
    });
    test(`${tool} from root (no agent_id) is allowed`, () => {
      const r = run(tool);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    });
  }
  test('root with agent_type but no agent_id (--agent session) is allowed', () => {
    assert.equal(run('Agent', { agent_type: 'reviewer' }).stdout, '');
  });
  test('empty or null agent_id counts as root', () => {
    assert.equal(run('Agent', { agent_id: '' }).stdout, '');
    assert.equal(run('Agent', { agent_id: null }).stdout, '');
    assert.equal(run('Agent', { agent_id: '   ' }).stdout, '');
  });
  test('other tools are untouched for subagents', () => {
    for (const t of ['Read', 'Bash', 'TaskCreate', 'SendMessage']) assert.equal(run(t, { agent_id: 'a1' }).stdout, '', t);
  });
});
