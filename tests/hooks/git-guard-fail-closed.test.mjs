// The git guard fails closed: an analysis error, or a command past the guard's limits, is denied with a reason.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { handle } from '../../scripts/hooks/git-guard.mjs';
import { HOOKS_DIR, decisionOf, makeTmp, reasonOf, rmTmp, runHookScript } from './helpers.mjs';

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

/** Run the real git guard asynchronously; `feed` writes its stdin. */
function runLive(feed, nodeArgs = []) {
  const child = spawn(process.execPath, [...nodeArgs, path.join(HOOKS_DIR, 'git-guard.mjs')], {
    env: { ...process.env, DOCTRINE_HOST: '', DOCTRINE_HOOK_TRACE: '' },
  });
  const limit = setTimeout(() => child.kill(), 30000);
  let stdout = '';
  let stdinError;
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stdin.on('error', (error) => { stdinError = error; });
  const started = performance.now();
  feed(child.stdin);
  return new Promise((resolve) => child.once('close', (status) => {
    clearTimeout(limit);
    child.stdin.destroy();
    resolve({ status, stdout, stdinError, ms: performance.now() - started, json: stdout.trim() ? JSON.parse(stdout) : null });
  }));
}

// Exit 0 without output is an allow for Claude Code, and `onFailure` does not apply to it.
describe('the native git guard denies an event it could not read', () => {
  const EVENT = JSON.stringify(bash('git push --force origin main', { agent_id: 'a1' }));
  const denied = (r, reason) => {
    assert.equal(r.status, 0);
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), reason);
  };

  test('empty, cut-off and non-object input', () => {
    for (const text of ['', '   \n', 'not json', '{', '[]', 'null', '123', EVENT.slice(0, -1)]) {
      denied(runHookScript('git-guard', text, { DOCTRINE_HOST: '' }), /^DOCTRINE-DENY:guard-error: Hook input was empty or not a JSON object/);
    }
  });

  test('an oversized event, after the host could write all of it', async () => {
    const r = await runLive((stdin) => stdin.end(JSON.stringify(bash(`echo ${'x'.repeat(24 * 1024 * 1024)}`))));
    denied(r, /^DOCTRINE-DENY:guard-error: Hook input exceeded the byte limit/);
    assert.equal(r.stdinError, undefined);
  });

  test('a late event, and a process stalled past the read deadline', async () => {
    const tmp = makeTmp();
    try {
      const stall = (ms) => `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms})`;
      const preload = (name, source) => {
        const file = path.join(tmp, name);
        fs.writeFileSync(file, source);
        return ['--import', pathToFileURL(file).href];
      };
      const whole = (stdin) => stdin.end(EVENT);
      const [late, reading, starting] = await Promise.all([
        runLive((stdin) => stdin.write(EVENT.slice(0, -1))),
        // The event waits in the pipe while the process stands still just after it began to read.
        runLive(whole, preload('reading.mjs', `process.stdin.on('newListener', (event) => { if (event === 'data') process.nextTick(() => ${stall(10500)}); });`)),
        runLive(whole, preload('starting.mjs', `${stall(12100)};`)),
      ]);
      for (const r of [late, reading, starting]) {
        denied(r, /^DOCTRINE-DENY:guard-error: Hook input exceeded the total read deadline/);
        assert.ok(r.ms < 15000, `answered after ${r.ms} ms, past the 15 s host limit`);
      }
    } finally {
      rmTmp(tmp);
    }
  });

  test('the guard limits point to this behaviour and do not claim the opposite', () => {
    const limits = fs.readFileSync(new URL('../../hooks/git-guard-limits.md', import.meta.url), 'utf8');
    assert.match(limits, /\(guard-failure\.md#hook-event-input\)/);
    assert.doesNotMatch(limits, /unreadable or malformed input to the host|Only the portable Git guard checks/);
  });

  test('a complete event in a pipe that stays open is judged, not refused', async () => {
    const r = await runLive((stdin) => stdin.write(JSON.stringify(bash('echo hi', { agent_id: 'a1' }))));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  });
});
