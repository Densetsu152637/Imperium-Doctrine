import path from 'node:path';
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTmp, REPO_ROOT, rmTmp, runHookScript as run } from './helpers.mjs';

// Recording writes to the data folder, so the tests never use the real one.
const data = makeTmp();
after(() => rmTmp(data));
const runHookScript = (name, stdin, env = {}) => run(name, stdin, { CLAUDE_PLUGIN_DATA: data, ...env });

const fwd = (p) => p.split('\\').join('/');
const input = (over = {}) => ({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'do the thing', ...over });
const ctx = (r) => (r.json?.hookSpecificOutput?.additionalContext ?? '').split('\nOwner queue: ')[0];

describe('prompt-reminder', () => {
  test('root gets the intake reminder with the absolute delegation path', () => {
    const r = runHookScript('prompt-reminder', input());
    assert.equal(r.status, 0);
    assert.equal(r.json.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    const c = ctx(r);
    assert.ok(c.includes(`${fwd(REPO_ROOT)}/workflows/root-delegation.md`), c);
    assert.match(c, /Delegation default/);
    assert.match(c, /every directory, added too/);
    assert.match(c, /Work the owner queue/);
    assert.match(c, /alongside, not instead/);
    assert.match(c, /Keep persona voice; styles set length, not voice/);
    assert.ok(c.length <= 400, `length ${c.length}`);
  });

  test('a subagent gets nothing', () => {
    const r = runHookScript('prompt-reminder', input({ agent_id: 'a1' }));
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), '');
  });

  test('other events and garbage give nothing', () => {
    assert.equal(runHookScript('prompt-reminder', input({ hook_event_name: 'PreToolUse' })).stdout.trim(), '');
    const r = runHookScript('prompt-reminder', 'not json');
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), '');
  });

  test('stays within 400 characters at a 120-character install path (workflowDir)', () => {
    const base = fwd(path.resolve('/'));
    const long = base + 'a'.repeat(120 - base.length);
    const r = runHookScript('prompt-reminder', input(), { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: long });
    const c = ctx(r);
    assert.ok(c.includes(`${long}/workflows/root-delegation.md`));
    // The margin is the 120-character path itself: a typical plugin-cache install path has about 72 characters.
    assert.ok(c.length <= 400, `length ${c.length} at a 120-character install path (cap 400)`);
  });

  test('resolves the path from the workflowDir option like the loader', () => {
    const dir = path.resolve(REPO_ROOT, '..');
    const c = ctx(runHookScript('prompt-reminder', input(), { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: dir }));
    assert.ok(c.includes(`${fwd(dir)}/workflows/root-delegation.md`));
  });
});
