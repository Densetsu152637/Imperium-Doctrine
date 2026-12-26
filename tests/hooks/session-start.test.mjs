import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, makeTmp, rmTmp, runHookScript } from './helpers.mjs';

describe('session-start suite', () => {
  let tmp;
  let plugin;
  let data;
  beforeEach(() => {
    tmp = makeTmp('doctrine-session-');
    plugin = path.join(tmp, 'plugin');
    data = path.join(tmp, 'data');
    fs.mkdirSync(path.join(plugin, 'personalities'), { recursive: true });
    fs.writeFileSync(path.join(plugin, 'personalities', 'alpha.md'), '# Alpha\r\nSpeak like alpha.\r\n');
    fs.writeFileSync(path.join(plugin, 'personalities', 'beta.md'), '# Beta\nSpeak like beta.\n');
    fs.writeFileSync(path.join(plugin, 'personalities', 'voice.md'), '# Voice\nKeep it light.\n');
    fs.writeFileSync(path.join(plugin, 'personalities', 'catalogue.md'), '# Catalogue\n');
    fs.writeFileSync(path.join(plugin, 'personalities', 'README.md'), '# Readme\n');
  });
  afterEach(() => rmTmp(tmp));

  const start = (input = {}, env = {}) =>
    runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', ...input }, {
      CLAUDE_PLUGIN_ROOT: plugin,
      CLAUDE_PLUGIN_DATA: data,
      CLAUDE_PLUGIN_OPTION_PERSONALITY: '',
      ...env,
    }, { args: ['--part', 'persona'] });
  const ctx = (r) => r.json?.hookSpecificOutput?.additionalContext ?? '';
  const candidates = () => path.join(data, 'lesson-candidates.jsonl');

  describe('session-start', () => {
    test('main session with a valid option gets personality, voice, root-only note and candidates path', () => {
      const r = start({}, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' });
      assert.equal(r.status, 0);
      assert.equal(r.json.hookSpecificOutput.hookEventName, 'SessionStart');
      const c = ctx(r);
      assert.match(c, /Speak like alpha\./);
      assert.match(c, /Keep it light\./);
      assert.match(c, /Root-only personality/);
      assert.ok(c.includes(candidates()), 'candidates path');
      assert.ok(!c.includes('\r'), 'CRLF normalised');
      assert.ok(c.length <= 9500);
    });

    test('a subagent (agent_id present) gets nothing', () => {
      const r = start({ agent_id: 'a1' }, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    });

    test('falls back to personality.txt when the option is empty', () => {
      fs.mkdirSync(data, { recursive: true });
      fs.writeFileSync(path.join(data, 'personality.txt'), 'beta.md\n');
      assert.match(ctx(start()), /Speak like beta\./);
    });

    test('personality.txt may carry the Personality: prefix', () => {
      fs.mkdirSync(data, { recursive: true });
      fs.writeFileSync(path.join(data, 'personality.txt'), 'Personality: beta.md\r\n');
      assert.match(ctx(start()), /Speak like beta\./);
    });

    test('the option wins over personality.txt', () => {
      fs.mkdirSync(data, { recursive: true });
      fs.writeFileSync(path.join(data, 'personality.txt'), 'beta.md\n');
      const c = ctx(start({}, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' }));
      assert.match(c, /Speak like alpha\./);
      assert.doesNotMatch(c, /Speak like beta\./);
    });

    test('no selection: only the candidates-path note is injected', () => {
      const c = ctx(start());
      assert.ok(c.includes(candidates()));
      assert.doesNotMatch(c, /Speak like|Keep it light|Root-only personality/);
    });

    for (const bad of ['gamma.md', '../alpha.md', 'ALPHA.md', 'alpha', 'alpha.md ; x', 'sub/alpha.md', 'README.md', 'voice.md', 'catalogue.md', 'alpha.txt']) {
      test(`invalid selection ${JSON.stringify(bad)} loads no personality but keeps the note`, () => {
        const c = ctx(start({}, { CLAUDE_PLUGIN_OPTION_PERSONALITY: bad }));
        assert.ok(c.includes(candidates()));
        assert.doesNotMatch(c, /Speak like|Keep it light|# Voice|# Catalogue/);
      });
    }

    test('a saved sebastian_michaelis.md selection loads Sebas Tian from the option or personality.txt', () => {
      const env = { CLAUDE_PLUGIN_ROOT: REPO_ROOT, CLAUDE_PLUGIN_DATA: data };
      const run = (extra) => ctx(runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'startup' }, { ...env, ...extra }, { args: ['--part', 'persona'] }));
      const byOption = run({ CLAUDE_PLUGIN_OPTION_PERSONALITY: 'sebastian_michaelis.md' });
      assert.match(byOption, /selected: sebas_tian\.md/);
      assert.match(byOption, /Personality Profile: Sebas Tian/);
      fs.mkdirSync(data, { recursive: true });
      fs.writeFileSync(path.join(data, 'personality.txt'), 'Personality: sebastian_michaelis.md\n');
      assert.match(run({ CLAUDE_PLUGIN_OPTION_PERSONALITY: '' }), /Personality Profile: Sebas Tian/);
    });

    test('invalid personality.txt is treated as no valid selection', () => {
      fs.mkdirSync(data, { recursive: true });
      fs.writeFileSync(path.join(data, 'personality.txt'), '../../etc/passwd\n');
      const c = ctx(start());
      assert.doesNotMatch(c, /Root-only personality/);
      assert.ok(c.includes(candidates()));
    });

    test('output stays under the size budget even for a huge personality file', () => {
      fs.writeFileSync(path.join(plugin, 'personalities', 'huge.md'), 'x'.repeat(50000));
      const c = ctx(start({}, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'huge.md' }));
      assert.ok(c.length <= 9500, `length ${c.length}`);
      assert.ok(c.includes(candidates()));
    });

    test('works with the real repository personalities', () => {
      const r = runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'startup' }, {
        CLAUDE_PLUGIN_ROOT: REPO_ROOT,
        CLAUDE_PLUGIN_DATA: data,
        CLAUDE_PLUGIN_OPTION_PERSONALITY: 'luxion.md',
      }, { args: ['--part', 'persona'] });
      const c = ctx(r);
      assert.match(c, /Luxion/);
      assert.ok(c.length <= 9500);
    });

    test('every session source produces the candidates note', () => {
      for (const source of ['startup', 'resume', 'clear', 'compact', 'fork']) {
        assert.ok(ctx(start({ source })).includes(candidates()), source);
      }
    });
  });

});
