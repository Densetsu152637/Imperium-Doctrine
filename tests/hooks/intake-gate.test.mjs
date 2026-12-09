import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REPO_ROOT, decisionOf, makeTmp, reasonOf, readJsonl, rmTmp, runHookScript,
} from './helpers.mjs';

const fwd = (p) => p.split('\\').join('/');
const DELEGATION = `${fwd(REPO_ROOT)}/workflows/root-delegation.md`;

describe('intake gate', () => {
  let data;
  beforeEach(() => {
    data = makeTmp('doctrine-intake-');
  });
  afterEach(() => rmTmp(data));

  const env = (extra = {}) => ({ CLAUDE_PLUGIN_DATA: data, ...extra });
  const pre = (tool, over = {}, e = env()) =>
    runHookScript('intake-gate', { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: 'x.txt' }, session_id: 's1', ...over }, e, { args: ['--mode', 'pre'] });
  const post = (tool, tool_input, over = {}, e = env()) =>
    runHookScript('intake-gate', { hook_event_name: 'PostToolUse', tool_name: tool, tool_input, session_id: 's1', ...over }, e, { args: ['--mode', 'post'] });
  const marker = (s = 's1') => path.join(data, 'state', s, 'intake-done');
  const errors = () => readJsonl(path.join(data, 'hook-errors.jsonl'));

  for (const tool of ['Edit', 'Write', 'NotebookEdit']) {
    test(`${tool} before intake is denied and names the file`, () => {
      const r = pre(tool);
      assert.equal(decisionOf(r), 'deny');
      assert.ok(reasonOf(r).startsWith('DOCTRINE-DENY:intake:'), reasonOf(r));
      assert.ok(reasonOf(r).includes(DELEGATION));
      assert.match(reasonOf(r), /Delegation default/);
      assert.match(reasonOf(r), /skills/);
    });
  }

  test('other tools are never gated', () => {
    assert.equal(pre('Bash').stdout.trim(), '');
    assert.equal(pre('Read').stdout.trim(), '');
  });

  test('a Read of root-delegation.md opens the gate for that session only', () => {
    assert.equal(post('Read', { file_path: DELEGATION }).stdout.trim(), '');
    assert.ok(fs.existsSync(marker()));
    assert.equal(pre('Edit').stdout.trim(), '');
    assert.equal(decisionOf(pre('Edit', { session_id: 's2' })), 'deny');
  });

  test('Windows-style paths count', () => {
    post('Read', { file_path: 'D:\\Git Repositories\\Imperium-Doctrine\\workflows\\root-delegation.md' });
    assert.ok(fs.existsSync(marker()));
  });

  test('a Grep with that file as path counts', () => {
    post('Grep', { pattern: 'Delegation default', path: DELEGATION });
    assert.ok(fs.existsSync(marker()));
    assert.equal(pre('Write').stdout.trim(), '');
  });

  test('reading other files or grepping a directory does not open the gate', () => {
    post('Read', { file_path: `${fwd(REPO_ROOT)}/workflows/AGENTS.root.md` });
    post('Grep', { pattern: 'x', path: `${fwd(REPO_ROOT)}/workflows` });
    post('Read', { file_path: `${fwd(REPO_ROOT)}/workflows/not-root-delegation.md` });
    assert.ok(!fs.existsSync(marker()));
    assert.equal(decisionOf(pre('Edit')), 'deny');
  });

  test('a subagent is never gated and its reads set no marker', () => {
    assert.equal(pre('Edit', { agent_id: 'a1' }).stdout.trim(), '');
    post('Read', { file_path: DELEGATION }, { agent_id: 'a1' });
    assert.ok(!fs.existsSync(marker()));
  });

  test('session id is made path-safe', () => {
    post('Read', { file_path: DELEGATION }, { session_id: '../evil/id' });
    assert.ok(fs.existsSync(path.join(data, 'state', '.._evil_id', 'intake-done')));
    assert.ok(!fs.existsSync(path.join(data, 'evil')));
  });

  test('session start with compact, clear or resume resets intake; startup does not', () => {
    for (const source of ['compact', 'clear', 'resume']) {
      post('Read', { file_path: DELEGATION });
      assert.equal(pre('Edit').stdout.trim(), '');
      const s = runHookScript('session-start', { hook_event_name: 'SessionStart', source, session_id: 's1' }, env(), { args: ['--part', 'workflow'] });
      assert.equal(s.status, 0);
      assert.equal(decisionOf(pre('Edit')), 'deny', source);
      post('Read', { file_path: DELEGATION });
      assert.equal(pre('Edit').stdout.trim(), '', `re-read after ${source}`);
    }
    runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 's1' }, env(), { args: ['--part', 'workflow'] });
    assert.ok(fs.existsSync(marker()));
  });

  test('a subagent session start does not reset root intake', () => {
    post('Read', { file_path: DELEGATION });
    runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'compact', session_id: 's1', agent_id: 'a1' }, env(), { args: ['--part', 'workflow'] });
    assert.ok(fs.existsSync(marker()));
  });

  test('old session state is pruned on the next marker write', () => {
    const old = path.join(data, 'state', 'old-session');
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, 'intake-done'), 'x');
    const t = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    fs.utimesSync(old, t, t);
    post('Read', { file_path: DELEGATION });
    assert.ok(!fs.existsSync(old));
    assert.ok(fs.existsSync(marker()));
  });

  describe('fails open', () => {
    test('unparseable input allows and is logged', () => {
      const r = runHookScript('intake-gate', 'not json', env(), { args: ['--mode', 'pre'] });
      assert.equal(r.status, 0);
      assert.equal(r.stdout.trim(), '');
      assert.match(errors()[0]?.reason ?? '', /unparseable/);
    });

    test('missing session_id allows and is logged', () => {
      const r = pre('Edit', { session_id: undefined });
      assert.equal(r.status, 0);
      assert.equal(r.stdout.trim(), '');
      assert.match(errors()[0]?.reason ?? '', /session_id/);
    });

    test('missing CLAUDE_PLUGIN_DATA allows', () => {
      const r = pre('Edit', {}, { CLAUDE_PLUGIN_DATA: '' });
      assert.equal(r.status, 0);
      assert.equal(r.stdout.trim(), '');
    });

    test('pre mode with an unwritable state dir allows and logs instead of denying forever', () => {
      fs.writeFileSync(path.join(data, 'state'), 'a file where the directory should be');
      const r = pre('Edit');
      assert.equal(r.status, 0);
      assert.equal(r.stdout.trim(), '');
      assert.match(errors()[0]?.reason ?? '', /state dir unwritable/);
    });

    test('an unwritable state dir logs and allows', () => {
      fs.writeFileSync(path.join(data, 'state'), 'a file where the directory should be');
      const r = post('Read', { file_path: DELEGATION });
      assert.equal(r.status, 0);
      assert.match(errors()[0]?.reason ?? '', /marker write failed/);
    });
  });
});
