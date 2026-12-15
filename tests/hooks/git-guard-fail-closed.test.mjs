// The git guard fails closed: an analysis error, or a command past the guard's limits, is denied with a reason.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../../scripts/hooks/git-guard.mjs';
import { decisionOf, reasonOf, runHookScript } from './helpers.mjs';

const BS = String.fromCharCode(92);
const quote = (s) => `'${s.split("'").join(`'${BS}''`)}'`;
const nestBash = (cmd, levels) => Array.from({ length: levels }).reduce((s) => `bash -c ${quote(s)}`, cmd);
const bash = (command, extra = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, session_id: 's-fc', cwd: process.cwd(), ...extra });
const ENV = { CLAUDE_PLUGIN_DATA: '' };

describe('git-guard fails closed', () => {
  test('an analyser that throws denies the command with the analysis-error reason', () => {
    const out = handle(bash('echo hi', { agent_id: 'a1' }), ENV, { evaluate: () => { throw new Error('boom'); } });
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /^DOCTRINE-DENY:analysis-error: git-guard could not analyse this command safely/);
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /boom/);
  });

  test('a stack overflow in the analyser denies too', () => {
    const recurse = () => recurse();
    const out = handle(bash('echo hi', { agent_id: 'a1' }), ENV, { evaluate: recurse });
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /RangeError/);
  });

  test('root is denied as well (not only subagents)', () => {
    const out = handle(bash('git status'), { ...ENV, DOCTRINE_INTAKE_BYPASS: '1' }, { evaluate: () => { throw new Error('x'); } });
    assert.equal(out?.hookSpecificOutput?.permissionDecision, 'deny');
  });

  test('input that is not a Bash or PowerShell command is still left alone', () => {
    const thrower = { evaluate: () => { throw new Error('x'); } };
    assert.equal(handle({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: {} }, ENV, thrower), null);
    assert.equal(handle(bash('   '), ENV, thrower), null);
  });

  test('the real hook denies a command nested past the limit, with the limit named', () => {
    const r = runHookScript('git-guard', bash(nestBash('echo hi', 6), { agent_id: 'a1' }));
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /^DOCTRINE-DENY:analysis-limit: git-guard could not analyse this command safely: .*nesting limit/);
  });

  test('the real hook denies a command past the unwrap-step limit, with the limit named', () => {
    const r = runHookScript('git-guard', bash(`${'nohup '.repeat(16)}echo hi`, { agent_id: 'a1' }));
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /unwrap-step limit/);
  });

  test('the real hook denies a command whose analysis overflows the stack', () => {
    const r = runHookScript('git-guard', bash(`echo ${'$('.repeat(60000)}`, { agent_id: 'a1' }));
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /DOCTRINE-DENY:analysis-(error|limit): git-guard could not analyse this command safely/);
  });

  test('ordinary commands are unaffected', () => {
    assert.equal(runHookScript('git-guard', bash('bash -c "echo hi"', { agent_id: 'a1' })).stdout, '');
    assert.equal(runHookScript('git-guard', bash(`${'nohup '.repeat(15)}echo hi`, { agent_id: 'a1' })).stdout, '');
  });
});
