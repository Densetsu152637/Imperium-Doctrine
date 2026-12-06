import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, makeTmp, rmTmp, runHookScript } from './helpers.mjs';

const fwd = (p) => p.split('\\').join('/');
const SOURCES = ['startup', 'clear', 'compact', 'resume', 'fork'];
const CAP = 9500;

function makeWorkflow(dir, { rootText } = {}) {
  fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'personalities'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'workflows', 'AGENTS.root.md'), rootText ?? '# Root workflow\n\nLoad [delegation](root-delegation.md#delegation-default) and [host](../guides/host-adapters.md).\n');
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n\nAdapter note with [link](guides/host-adapters.md#claude-code).\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Agent instructions\n\nSee [root](workflows/AGENTS.root.md).\n');
  fs.writeFileSync(path.join(dir, 'personalities', 'alpha.md'), '# Alpha\nSpeak like alpha.\n');
  fs.writeFileSync(path.join(dir, 'personalities', 'voice.md'), '# Voice\nKeep it light.\n');
}

describe('session-start workflow loader', () => {
  let tmp;
  let plugin;
  let data;
  let config;
  beforeEach(() => {
    tmp = makeTmp('doctrine-loader-');
    plugin = path.join(tmp, 'plug in', 'plugin');
    data = path.join(tmp, 'data');
    config = path.join(tmp, 'claude-config');
    fs.mkdirSync(config, { recursive: true });
    makeWorkflow(plugin);
  });
  afterEach(() => rmTmp(tmp));

  const run = (part, input = {}, env = {}) =>
    runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 's1', ...input }, {
      CLAUDE_PLUGIN_ROOT: plugin,
      CLAUDE_PLUGIN_DATA: data,
      CLAUDE_CONFIG_DIR: config,
      CLAUDE_PLUGIN_OPTION_PERSONALITY: '',
      CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: '',
      ...env,
    }, { args: part ? ['--part', part] : [] });
  const ctx = (r) => r.json?.hookSpecificOutput?.additionalContext ?? '';
  const root = () => fwd(plugin);

  describe('workflow part', () => {
    for (const source of SOURCES) {
      test(`source=${source} injects the root workflow and the directive`, () => {
        const r = run('workflow', { source });
        assert.equal(r.status, 0);
        assert.equal(r.json.hookSpecificOutput.hookEventName, 'SessionStart');
        const c = ctx(r);
        assert.match(c, new RegExp(`source=${source}`));
        assert.ok(c.includes('# Root workflow'));
        assert.ok(c.includes('[delegation](root-delegation.md#delegation-default)'), 'text is injected unchanged');
        assert.ok(c.includes(`relative links resolve from ${root()}/workflows/`), 'directive says where links resolve');
        assert.match(c, /subagents ignore this message/);
        assert.match(c, /intake owners named in its owner index/);
        const resumed = source === 'compact' || source === 'resume' || source === 'fork';
        assert.equal(/summaries are pointers, not rules/.test(c), resumed);
        assert.equal(c.includes('doctrine:recovery'), resumed);
        assert.equal(/re-read the intake owners/.test(c), resumed);
        assert.ok(c.length <= CAP);
      });
    }

    test('an unknown or missing source is treated as startup', () => {
      assert.match(ctx(run('workflow', { source: 'weird' })), /source=startup/);
      assert.match(ctx(run('workflow', { source: undefined })), /source=startup/);
    });

    test('the workflow part never mentions AGENTS.md or CLAUDE.md contents', () => {
      assert.doesNotMatch(ctx(run('workflow')), /Agent instructions|Adapter note/);
    });
  });

  describe('agent_id silence', () => {
    for (const part of ['workflow', 'instructions', 'persona', undefined]) {
      for (const source of SOURCES) {
        test(`part=${part ?? 'all'} source=${source}`, () => {
          const r = run(part, { source, agent_id: 'a1' }, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' });
          assert.equal(r.status, 0);
          assert.equal(r.stdout, '');
        });
      }
    }
  });

  describe('instructions part: the user import is detected or not', () => {
    const writeUser = (line) => fs.writeFileSync(path.join(config, 'CLAUDE.md'), `Personal rules.\n\n${line}\n`);

    test('no user CLAUDE.md: the workflow CLAUDE.md is injected with @AGENTS.md expanded and links absolute', () => {
      const c = ctx(run('instructions'));
      assert.ok(c.includes(`${root()}/CLAUDE.md`));
      assert.match(c, /# Agent instructions/);
      assert.ok(!/^@AGENTS\.md/m.test(c), 'import line replaced');
      assert.ok(c.includes(`[link](${root()}/guides/host-adapters.md#claude-code)`));
      assert.ok(c.includes(`[root](${root()}/workflows/AGENTS.root.md)`), 'imported file links are absolute from its folder');
    });

    test('user CLAUDE.md that imports another file: still injected', () => {
      writeUser('@/some/other/CLAUDE.md');
      assert.match(ctx(run('instructions')), /# Agent instructions/);
    });

    for (const [label, make] of [
      ['forward slashes with escaped spaces', (r) => `@${r.split(' ').join('\\ ')}/CLAUDE.md`],
      ['backslashes with escaped spaces', (r) => `@${r.split('/').join('\\').split(' ').join('\\ ')}\\CLAUDE.md`],
      ['upper-case path', (r) => `@${r.toUpperCase().split(' ').join('\\ ')}/CLAUDE.md`],
      ['indented import line', (r) => `   @${r.split(' ').join('\\ ')}/CLAUDE.md`],
    ]) {
      test(`import detected (${label}): silent, no AGENTS.md or CLAUDE.md injection`, () => {
        writeUser(make(root()));
        const r = run('instructions');
        assert.equal(r.status, 0);
        assert.equal(r.stdout, '');
      });
    }

    test('import detected: the all-parts output has the workflow and persona but no AGENTS.md or CLAUDE.md text', () => {
      writeUser(`@${root().split(' ').join('\\ ')}/CLAUDE.md`);
      const c = ctx(run(undefined, {}, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' }));
      assert.match(c, /# Root workflow/);
      assert.match(c, /Speak like alpha\./);
      assert.doesNotMatch(c, /Agent instructions|Adapter note/);
    });

    test('an import of a different checkout does not count', () => {
      const other = path.join(tmp, 'other');
      makeWorkflow(other);
      writeUser(`@${fwd(other)}/CLAUDE.md`);
      assert.match(ctx(run('instructions')), /# Agent instructions/);
    });

    test('an unreadable import inside CLAUDE.md is named, not fatal', () => {
      fs.writeFileSync(path.join(plugin, 'CLAUDE.md'), '@missing/file.md\n\nTail.\n');
      const c = ctx(run('instructions'));
      assert.match(c, /could not be read here: read .*missing\/file\.md yourself/);
      assert.match(c, /Tail\./);
    });
  });

  describe('workflowDir override', () => {
    test('workflowDir (option env) wins over the plugin root for the workflow and the instructions', () => {
      const local = path.join(tmp, 'local checkout');
      makeWorkflow(local, { rootText: '# Local root workflow\n' });
      fs.writeFileSync(path.join(local, 'AGENTS.md'), '# Local agent instructions\n');
      const env = { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: local };
      const w = ctx(run('workflow', {}, env));
      assert.match(w, /# Local root workflow/);
      assert.ok(w.includes(`${fwd(local)}/workflows/AGENTS.root.md`));
      assert.doesNotMatch(w, /^# Root workflow/m);
      assert.match(ctx(run('instructions', {}, env)), /# Local agent instructions/);
    });

    test('an empty workflowDir uses the plugin root', () => {
      assert.match(ctx(run('workflow', {}, { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: '   ' })), /# Root workflow/);
    });

    test('the import check follows workflowDir', () => {
      const local = path.join(tmp, 'local');
      makeWorkflow(local);
      fs.writeFileSync(path.join(config, 'CLAUDE.md'), `@${fwd(local)}/CLAUDE.md\n`);
      assert.equal(run('instructions', {}, { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: local }).stdout, '');
      assert.match(ctx(run('instructions')), /# Agent instructions/);
    });

    test('the personality still comes from the plugin root when workflowDir is set', () => {
      const local = path.join(tmp, 'local');
      makeWorkflow(local, { rootText: '# Local root workflow\n' });
      const c = ctx(run(undefined, {}, { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: local, CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' }));
      assert.match(c, /# Local root workflow/);
      assert.match(c, /Speak like alpha\./);
    });
  });

  describe('fail open', () => {
    const missing = () => path.join(tmp, 'does', 'not', 'exist');

    test('an unreadable workflowDir gives one note naming the path, and the persona part still works', () => {
      const env = { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: missing(), CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' };
      const w = run('workflow', {}, env);
      assert.equal(w.status, 0);
      assert.ok(ctx(w).includes(`${fwd(missing())}/workflows/AGENTS.root.md could not be read`));
      assert.equal(run('instructions', {}, env).stdout, '', 'instructions part does not repeat the note');
      assert.match(ctx(run('persona', {}, env)), /Speak like alpha\./);
      const all = ctx(run(undefined, {}, env));
      assert.match(all, /could not be read/);
      assert.match(all, /Speak like alpha\./);
      assert.match(all, /lesson candidates file/);
    });

    test('an unreadable workflow CLAUDE.md gives a note', () => {
      fs.rmSync(path.join(plugin, 'CLAUDE.md'));
      assert.match(ctx(run('instructions')), /CLAUDE\.md could not be read/);
    });

    test('garbage stdin stays silent for every part', () => {
      for (const part of ['workflow', 'instructions', 'persona', undefined]) {
        const r = runHookScript('session-start', 'not json', { CLAUDE_PLUGIN_ROOT: plugin }, { args: part ? ['--part', part] : [] });
        assert.equal(r.status, 0);
        assert.equal(r.stdout, '');
      }
    });

    test('an unknown --part value falls back to all parts', () => {
      const c = ctx(run('bogus', {}, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' }));
      assert.match(c, /# Root workflow/);
      assert.match(c, /Speak like alpha\./);
    });
  });

  describe('size bound', () => {
    test('an oversized root workflow becomes a pointer, never cut mid-rule', () => {
      makeWorkflow(plugin, { rootText: `# Huge\n\n${'A rule that must not be cut.\n'.repeat(1000)}` });
      const c = ctx(run('workflow'));
      assert.ok(c.length <= CAP, `length ${c.length}`);
      assert.match(c, /too large to inject here: read .*AGENTS\.root\.md in full/);
      assert.doesNotMatch(c, /A rule that must not be cut/);
    });

    test('all parts together shrink later parts to pointers instead of exceeding the cap', () => {
      // Size the root workflow so that it fits alone (about 8,700 characters with its directive) but not with the rest.
      const sized = (n) => `# Big root\n\n${'Rule line.\n'.repeat(Math.floor(n / 11))}`;
      makeWorkflow(plugin, { rootText: sized(7000) });
      const base = ctx(run('workflow')).length;
      makeWorkflow(plugin, { rootText: sized(7000 + 8700 - base) });
      assert.ok(ctx(run('workflow')).length <= CAP, 'the workflow part alone fits');
      const c = ctx(run(undefined, {}, { CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' }));
      assert.ok(c.length <= CAP, `length ${c.length}`);
      assert.match(c, /Rule line\./, 'root workflow kept in full');
      assert.match(c, /Read .*CLAUDE\.md and the files it imports/, 'instructions replaced by a pointer');
      assert.doesNotMatch(c, /Speak like alpha\./, 'personality replaced by a pointer');
      assert.match(c, /read .*personalities\/alpha\.md/);
      assert.match(c, /lesson candidates file/);
    });

    for (const source of SOURCES) {
      test(`real repository, source=${source}: every part fits the cap and has its content`, () => {
        const env = { CLAUDE_PLUGIN_ROOT: REPO_ROOT, CLAUDE_PLUGIN_OPTION_PERSONALITY: 'luxion.md' };
        const first = fs.readFileSync(path.join(REPO_ROOT, 'workflows', 'AGENTS.root.md'), 'utf8').split(/\r?\n/)[0];
        const w = ctx(run('workflow', { source }, env));
        const i = ctx(run('instructions', { source }, env));
        const p = ctx(run('persona', { source }, env));
        assert.ok(w.length <= CAP && i.length <= CAP && p.length <= CAP, `lengths ${w.length} ${i.length} ${p.length}`);
        assert.ok(w.includes(first), 'root workflow in full');
        assert.match(i, /Agent instructions/);
        assert.match(p, /Luxion/);
        const all = ctx(run(undefined, { source }, env));
        assert.ok(all.length <= CAP, `all length ${all.length}`);
        assert.ok(all.indexOf(first) < all.indexOf('lesson candidates file'), 'workflow text comes before the persona part');
      });
    }
  });

  describe('manifest', () => {
    test('plugin.json has workflowDir (empty default) and version 0.2.0', () => {
      const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
      assert.equal(plugin.version, '0.2.0');
      assert.equal(plugin.userConfig.workflowDir.type, 'string');
      assert.equal(plugin.userConfig.workflowDir.default, '');
    });
  });
});
