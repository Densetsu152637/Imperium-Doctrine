import fs from 'node:fs';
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

describe('newer-version notice', () => {
  const version = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  const install = (installed) => {
    const config = makeTmp();
    const dir = path.join(config, 'install');
    fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
    fs.mkdirSync(path.join(config, 'plugins'));
    fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: installed }));
    fs.writeFileSync(path.join(config, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ plugins: { 'doctrine@imperium-doctrine': [{ scope: 'user', installPath: dir, version: installed }] } }));
    return config;
  };
  const prompt = (config, session) => runHookScript('prompt-reminder', input({ session_id: session, cwd: REPO_ROOT }), { CLAUDE_CONFIG_DIR: config }).json;

  test('one line, once per session, when a newer version is installed', () => {
    const config = install('999.0.0');
    const first = prompt(config, 'newer');
    const line = `Doctrine ${version} is loaded and 999.0.0 is installed: run /doctrine:refresh to load it.`;
    assert.equal(first.systemMessage, line);
    assert.ok(first.hookSpecificOutput.additionalContext.endsWith(`\n${line}`));
    assert.doesNotMatch(prompt(config, 'newer').hookSpecificOutput.additionalContext, /is installed/);
    rmTmp(config);
  });

  test('silent when the loaded version is the installed one or newer', () => {
    for (const [installed, session] of [[version, 'same'], ['0.0.1', 'older']]) {
      const config = install(installed);
      const out = prompt(config, session);
      assert.equal(out.systemMessage, undefined);
      assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /is installed/);
      rmTmp(config);
    }
  });
});
