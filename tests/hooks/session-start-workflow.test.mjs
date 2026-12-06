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

  describe('instructions part: re-injection of the user CLAUDE.md', () => {
    const user = () => path.join(config, 'CLAUDE.md');
    const wfImport = () => `@${root().split(' ').join('\\ ')}/CLAUDE.md`;
    const NOTE = /summaries are pointers, not rules/;

    for (const source of ['clear', 'compact', 'resume', 'fork']) {
      test(`source=${source}: user file expanded recursively through the workflow CLAUDE.md and nested @AGENTS.md`, () => {
        fs.writeFileSync(user(), `Personal rules.\n\n${wfImport()}\n`);
        const c = ctx(run('instructions', { source }));
        assert.match(c, NOTE);
        assert.match(c, /user's instructions below are the rules again/);
        assert.ok(c.includes(`===== ${fwd(user())} (imports expanded) =====`));
        assert.match(c, /Personal rules\./);
        assert.match(c, /Adapter note/);
        assert.match(c, /# Agent instructions/, 'nested @AGENTS.md expanded');
        assert.ok(!/^\s*@/m.test(c), 'no raw import line left');
        assert.ok(c.includes(`[link](${root()}/guides/host-adapters.md#claude-code)`), 'links absolute');
        assert.ok(!c.includes('imports expanded; loaded by the workflow loader'), 'workflow CLAUDE.md not added twice');
        assert.ok(c.length <= CAP);
      });
    }

    test('startup stays silent when the user file reaches the workflow CLAUDE.md through a nested import', () => {
      fs.writeFileSync(path.join(config, 'mid.md'), `${wfImport()}\n`);
      fs.writeFileSync(user(), '@mid.md\n');
      assert.equal(run('instructions', { source: 'startup' }).stdout, '');
      assert.match(ctx(run('instructions', { source: 'compact' })), /Adapter note/);
    });

    test('startup injects only the workflow CLAUDE.md when the user file does not reach it', () => {
      fs.writeFileSync(user(), 'Personal rules.\n');
      const c = ctx(run('instructions', { source: 'startup' }));
      assert.doesNotMatch(c, NOTE);
      assert.doesNotMatch(c, /Personal rules/);
      assert.match(c, /# Agent instructions/);
    });

    test('compact adds the workflow CLAUDE.md after the user file when the user file does not reach it', () => {
      fs.writeFileSync(user(), 'Personal rules.\n');
      const c = ctx(run('instructions', { source: 'compact' }));
      assert.match(c, /Personal rules\./);
      assert.match(c, /loaded by the workflow loader because your CLAUDE\.md does not import it/);
      assert.ok(c.indexOf('Personal rules.') < c.indexOf('Adapter note'));
    });

    test('compact without a user file behaves like startup (no note)', () => {
      const c = ctx(run('instructions', { source: 'compact' }));
      assert.doesNotMatch(c, NOTE);
      assert.match(c, /# Agent instructions/);
    });

    test('an import cycle ends: each file appears once', () => {
      fs.writeFileSync(path.join(config, 'a.md'), 'Alpha text.\n@b.md\n');
      fs.writeFileSync(path.join(config, 'b.md'), 'Beta text.\n@a.md\n');
      fs.writeFileSync(user(), '@a.md\n');
      const c = ctx(run('instructions', { source: 'resume' }));
      assert.equal(c.split('Alpha text.').length, 2);
      assert.equal(c.split('Beta text.').length, 2);
      assert.match(c, /already included above/);
    });

    test('an unreadable import keeps its line and names the path', () => {
      fs.writeFileSync(user(), 'Top.\n@nope/missing.md\nBottom.\n');
      const c = ctx(run('instructions', { source: 'compact' }));
      assert.match(c, /@nope\/missing\.md \(could not be read here: read .*nope\/missing\.md yourself\)/);
      assert.match(c, /Top\.[\s\S]*Bottom\./);
    });

    test('imports deeper than 5 levels are noted, not expanded', () => {
      for (let i = 1; i <= 7; i++) fs.writeFileSync(path.join(config, `d${i}.md`), `Level ${i}.\n${i < 7 ? `@d${i + 1}.md` : ''}\n`);
      fs.writeFileSync(user(), '@d1.md\n');
      const c = ctx(run('instructions', { source: 'compact' }));
      assert.match(c, /Level 5\./);
      assert.doesNotMatch(c, /Level 6\./);
      assert.match(c, /not expanded here: read .*d6\.md yourself/);
    });

    test('an oversized expansion degrades to the unexpanded form, then to a pointer', () => {
      fs.writeFileSync(path.join(config, 'big.md'), 'Big rule.\n'.repeat(1200));
      fs.writeFileSync(user(), '@big.md\n');
      const c = ctx(run('instructions', { source: 'compact' }));
      assert.ok(c.length <= CAP, `length ${c.length}`);
      assert.doesNotMatch(c, /Big rule\./);
      assert.match(c, /not expanded here: read .*big\.md yourself/);
      fs.writeFileSync(user(), `@big.md\n${'A long unexpandable line. '.repeat(500)}\n`);
      const p = ctx(run('instructions', { source: 'compact' }));
      assert.ok(p.length <= CAP, `length ${p.length}`);
      assert.match(p, /Read .*CLAUDE\.md and the files it imports/);
    });

    test('agent_id is silent for every re-injection source', () => {
      fs.writeFileSync(user(), 'Personal rules.\n');
      for (const source of SOURCES) assert.equal(run('instructions', { source, agent_id: 'a1' }).stdout, '');
    });
  });

  describe('instructions part: import and link semantics', () => {
    const user = () => path.join(config, 'CLAUDE.md');
    const inject = (text, source = 'compact') => {
      fs.writeFileSync(user(), text);
      return ctx(run('instructions', { source }));
    };
    const note = (name, text) => fs.writeFileSync(path.join(config, name), text);

    test('imports inside fenced code blocks (``` and ~~~) are not expanded', () => {
      note('inner.md', 'INNER TEXT\n');
      const c = inject('```\n@inner.md\n```\n\n~~~md\n@inner.md\n~~~\n\nAfter.\n');
      assert.doesNotMatch(c, /INNER TEXT/);
      assert.equal(c.split('@inner.md').length, 3);
      assert.match(c, /After\./);
    });

    test('a fence closes only with its own marker, then imports expand again', () => {
      note('inner.md', 'INNER TEXT\n');
      const c = inject('```\n~~~\n@inner.md\n```\n@inner.md\n');
      assert.equal(c.split('INNER TEXT').length, 2);
    });

    test('imports inside inline code spans are not expanded; outside them they are', () => {
      note('inner.md', 'INNER TEXT\n');
      const c = inject('Use `@inner.md` to import, as in @inner.md here.\n');
      assert.ok(c.includes('Use `@inner.md` to import'));
      assert.equal(c.split('INNER TEXT').length, 2);
    });

    test('a fenced import does not count as reaching the workflow CLAUDE.md', () => {
      const wf = `${root()}/CLAUDE.md`.split(' ').join('\\ ');
      fs.writeFileSync(user(), `\`\`\`\n@${wf}\n\`\`\`\n`);
      assert.match(ctx(run('instructions', { source: 'startup' })), /# Agent instructions/);
      fs.writeFileSync(user(), `Run \`@${wf}\` for it.\n`);
      assert.match(ctx(run('instructions', { source: 'startup' })), /# Agent instructions/);
    });

    test('a path-like @token in the middle of a line is expanded, trailing punctuation kept', () => {
      note('inner.md', 'INNER TEXT'); note('other.md', 'OTHER TEXT');
      const c = inject('See @inner.md, then @./other.md.\n');
      assert.ok(c.includes('INNER TEXT, then OTHER TEXT.'));
    });

    test('emails, mentions and non-path words are left alone', () => {
      note('inner.md', 'INNER TEXT\n');
      const c = inject('Mail a@inner.md or me@example.com, ping @nicholas and @here about it.\n');
      assert.doesNotMatch(c, /INNER TEXT/);
      assert.ok(c.includes('Mail a@inner.md or me@example.com, ping @nicholas and @here about it.'));
    });

    test('an unreadable mid-line token is left as is, with no note', () => {
      const c = inject('Read @nope/missing.md now.\n');
      assert.ok(c.includes('Read @nope/missing.md now.'));
      assert.doesNotMatch(c, /could not be read here: read .*missing\.md/);
    });

    test('an unreadable whole-line import still gets the note', () => {
      assert.match(inject('@nope/missing.md\n'), /could not be read here/);
    });

    test('a ~/ import resolves from the home directory', () => {
      const home = path.join(tmp, 'home');
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(path.join(home, 'homenote.md'), 'HOME TEXT\n');
      fs.writeFileSync(user(), '@~/homenote.md\n');
      const r = runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'compact', session_id: 's1' }, {
        CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PLUGIN_DATA: data, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: '',
        HOME: home, USERPROFILE: home,
      }, { args: ['--part', 'instructions'] });
      assert.match(ctx(r), /HOME TEXT/);
    });

    test('a Windows backslash import path with escaped spaces expands', () => {
      const dir = path.join(tmp, 'win dir');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'w.md'), 'WIN TEXT\n');
      const spec = fwd(dir).split('/').join('\\').split(' ').join('\\ ');
      assert.match(inject(`@${spec}\\w.md\n`), /WIN TEXT/);
    });

    test('links: https, mailto, ftp, anchors and absolute paths are untouched; relative ones become absolute', () => {
      const c = inject([
        '[a](https://x.test/p) [b](mailto:me@x.test) [c](ftp://x.test/f) [d](#sec) [e](/abs/p.md) [f](rel/p.md#x) [g](../up.md)',
        '[ref]: relative.md',
        '[web]: https://x.test/',
        '[mail]: mailto:me@x.test',
        '',
      ].join('\n'));
      const dir = fwd(config);
      assert.ok(c.includes('[a](https://x.test/p) [b](mailto:me@x.test) [c](ftp://x.test/f) [d](#sec) [e](/abs/p.md)'));
      assert.ok(c.includes(`[f](${dir}/rel/p.md#x)`));
      assert.ok(c.includes(`[g](${fwd(path.dirname(config))}/up.md)`));
      assert.ok(c.includes(`[ref]: ${dir}/relative.md`));
      assert.ok(c.includes('[web]: https://x.test/'));
      assert.ok(c.includes('[mail]: mailto:me@x.test'));
    });

    test('links inside fenced code are not rewritten', () => {
      assert.ok(inject('```\n[a](rel/p.md)\n```\n').includes('[a](rel/p.md)'));
    });

    test('startup says (already loaded) for files the host already loaded', () => {
      fs.writeFileSync(path.join(config, 'CLAUDE.md'), '@AGENTS.md\n');
      fs.writeFileSync(path.join(config, 'AGENTS.md'), 'User agents.\n');
      fs.writeFileSync(path.join(plugin, 'CLAUDE.md'), `@${fwd(config)}/AGENTS.md\nWorkflow tail.\n`);
      const c = ctx(run('instructions', { source: 'startup' }));
      assert.match(c, /\(already loaded\)/);
      assert.doesNotMatch(c, /already included above/);
      assert.match(c, /Workflow tail\./);
      const k = ctx(run('instructions', { source: 'compact' }));
      assert.match(k, /\(already included above\)/);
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
    test('plugin.json has workflowDir (empty default) and version 0.3.0', () => {
      const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
      assert.equal(plugin.version, '0.3.0');
      assert.equal(plugin.userConfig.workflowDir.type, 'string');
      assert.equal(plugin.userConfig.workflowDir.default, '');
    });
  });
});

describe('reference definitions vs footnotes and prose', () => {
  test('only link-shaped definitions are made absolute', async () => {
    const { absoluteLinks } = await import('../../scripts/hooks/lib/workflow-loader.mjs');
    const out = absoluteLinks('[r]: x.md\n[t]: y.md "Title"\n[^1]: Footnote text here.\n[Note]: see docs', 'D:/w', 'D:');
    assert.match(out, /^\[r\]: D:\/w\/x\.md$/m);
    assert.match(out, /^\[t\]: D:\/w\/y\.md "Title"$/m);
    assert.match(out, /^\[\^1\]: Footnote text here\.$/m);
    assert.match(out, /^\[Note\]: see docs$/m);
  });
});
