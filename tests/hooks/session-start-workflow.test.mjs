import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, makeTmp, rmTmp, runHookScript } from './helpers.mjs';

const fwd = (p) => p.split('\\').join('/');
// Imports resolve with the running host's path rules, as the host itself resolves them: a backslash
// separates path segments only on Windows, and paths match case-insensitively only on case-insensitive
// filesystems (Windows, default macOS).
const WINDOWS = process.platform === 'win32';
const CASE_INSENSITIVE = WINDOWS || process.platform === 'darwin';
const NOT_WINDOWS = 'backslash path separators are Windows-only';
const CASE_SENSITIVE = 'case-sensitive filesystem';
const onlyWhen = (ok, why) => (ok ? {} : { skip: why });
const SOURCES = ['startup', 'clear', 'compact', 'resume', 'fork'];
const CAP = 9500;
// Precautionary combined size (see TOTAL_BUDGET in session-start.mjs).
const TOTAL = 21100;
// The longest install path the combined total must allow. Every part that names the install path grows with it,
// so a short checkout path would hide an overflow that a real install (plugins/cache/<marketplace>/<name>/<ver>) shows.
const INSTALL_PATH = 120;
const uses = (text, root) => text.split(root).length - 1;
/** The combined length with each use of `root` widened to INSTALL_PATH characters. */
const atInstallPath = (texts, root) => texts.reduce((n, c) => n + c.length + uses(c, root) * Math.max(0, INSTALL_PATH - root.length), 0);
const PARTS = ['persona', 'workflow', 'instructions', 'skills'];
const LARGEST_PERSONA = fs.readdirSync(path.join(REPO_ROOT, 'personalities'))
  .filter((f) => /^[a-z0-9_]+\.md$/.test(f) && f !== 'catalogue.md' && f !== 'voice.md')
  .sort((a, b) => fs.statSync(path.join(REPO_ROOT, 'personalities', b)).size - fs.statSync(path.join(REPO_ROOT, 'personalities', a)).size)[0];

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
  const user = () => path.join(config, 'CLAUDE.md');
  const wfImport = () => `@${root().split(' ').join('\\ ')}/CLAUDE.md`;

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
        assert.ok(c.includes(`${root()}/workflows/AGENTS.root.md follows; its relative links and the paths here resolve from its folder`), 'directive says where links resolve');
        assert.equal(c.split(root()).length - 1, 1, 'the install path appears once');
        assert.match(c, /subagents ignore this message/);
        assert.match(c, /intake owners named in its owner index/);
        assert.match(c, /every working and added directory, not just this repository/);
        assert.match(c, /even if the host demands another first call/);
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

  describe('instructions part: pointer-only', () => {
    const NOTE = /summaries are pointers, not rules/;

    test('startup, no user CLAUDE.md: a short pointer to the workflow CLAUDE.md and AGENTS.md, no file text', () => {
      const c = ctx(run('instructions'));
      assert.ok(c.includes(`CLAUDE.md and AGENTS.md in ${root()}/`));
      assert.doesNotMatch(c, /Agent instructions|Adapter note/);
      assert.ok(c.length < 600);
    });

    test('startup, user file without the import: pointer, and a different checkout does not count', () => {
      fs.writeFileSync(user(), 'Personal rules.\n@/some/other/CLAUDE.md\n');
      assert.match(ctx(run('instructions')), /Read CLAUDE\.md and AGENTS\.md in .*\/ before acting/);
      const other = path.join(tmp, 'other');
      makeWorkflow(other);
      fs.writeFileSync(user(), `@${fwd(other)}/CLAUDE.md\n`);
      assert.match(ctx(run('instructions')), /Read .*CLAUDE\.md/);
    });

    for (const [label, make, opts] of [
      ['forward slashes with escaped spaces', (r) => `@${r.split(' ').join('\\ ')}/CLAUDE.md`],
      ['backslashes with escaped spaces', (r) => `@${r.split('/').join('\\').split(' ').join('\\ ')}\\CLAUDE.md`, onlyWhen(WINDOWS, NOT_WINDOWS)],
      ['upper-case path', (r) => `@${r.toUpperCase().split(' ').join('\\ ')}/CLAUDE.md`, onlyWhen(CASE_INSENSITIVE, CASE_SENSITIVE)],
      ['indented import line', (r) => `   @${r.split(' ').join('\\ ')}/CLAUDE.md`],
    ]) {
      test(`startup, import detected (${label}): silent`, opts ?? {}, () => {
        fs.writeFileSync(user(), `Personal rules.\n\n${make(root())}\n`);
        const r = run('instructions');
        assert.equal(r.status, 0);
        assert.equal(r.stdout, '');
      });
    }

    test('startup, import reached through a nested import: silent', () => {
      fs.writeFileSync(path.join(config, 'mid.md'), `${wfImport()}\n`);
      fs.writeFileSync(user(), '@mid.md\n');
      assert.equal(run('instructions').stdout, '');
    });

    test('the import check follows workflowDir', () => {
      const local = path.join(tmp, 'local');
      makeWorkflow(local);
      fs.writeFileSync(user(), `@${fwd(local)}/CLAUDE.md\n`);
      assert.equal(run('instructions', {}, { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: local }).stdout, '');
      assert.match(ctx(run('instructions')), /Read .*CLAUDE\.md/);
    });

    for (const source of ['clear', 'compact', 'resume', 'fork']) {
      test(`source=${source}: a short note naming the user file, the workflow CLAUDE.md and AGENTS.md, no file text`, () => {
        fs.writeFileSync(user(), `Personal rules.\n\n${wfImport()}\n`);
        const c = ctx(run('instructions', { source }));
        const how = { clear: 'cleared', compact: 'compacted', resume: 'resumed', fork: 'forked' }[source];
        assert.match(c, new RegExp(`Context was ${how}`));
        assert.match(c, NOTE);
        assert.ok(c.includes(`${fwd(user())} and the files it imports`));
        assert.ok(c.includes(`(CLAUDE.md and AGENTS.md in ${root()}/)`));
        assert.match(c, /host reloads them/);
        assert.match(c, /Reread any section you hold only as a summary/);
        assert.match(c, /Subagents ignore this message/);
        assert.doesNotMatch(c, /Personal rules|Agent instructions|Adapter note/);
        assert.ok(c.length < 600, `length ${c.length}`);
      });
    }

    test('compact, user file that does not reach the workflow: the note also asks to read the workflow files', () => {
      fs.writeFileSync(user(), 'Personal rules.\n');
      const c = ctx(run('instructions', { source: 'compact' }));
      assert.match(c, /Also read .*CLAUDE\.md and .*AGENTS\.md/);
      assert.ok(c.length < 600);
    });

    test('compact, no user file: a note pointing at the workflow files', () => {
      const c = ctx(run('instructions', { source: 'compact' }));
      assert.match(c, NOTE);
      assert.match(c, /Read CLAUDE\.md and AGENTS\.md in .*\/ before acting/);
    });

    test('an import cycle ends and the reach check still works', () => {
      fs.writeFileSync(path.join(config, 'a.md'), `@b.md\n`);
      fs.writeFileSync(path.join(config, 'b.md'), `@a.md\n${wfImport()}\n`);
      fs.writeFileSync(user(), '@a.md\n');
      assert.equal(run('instructions').stdout, '');
    });

    test('imports deeper than 5 levels do not count as reached', () => {
      for (let i = 1; i <= 7; i++) fs.writeFileSync(path.join(config, `d${i}.md`), i < 7 ? `@d${i + 1}.md\n` : `${wfImport()}\n`);
      fs.writeFileSync(user(), '@d1.md\n');
      assert.match(ctx(run('instructions')), /Read .*CLAUDE\.md/);
      for (let i = 1; i <= 3; i++) fs.writeFileSync(path.join(config, `d${i}.md`), i < 3 ? `@d${i + 1}.md\n` : `${wfImport()}\n`);
      assert.equal(run('instructions').stdout, '');
    });

    test('a differently-cased file is not the workflow CLAUDE.md on a case-sensitive filesystem', onlyWhen(!CASE_INSENSITIVE, 'case-insensitive filesystem'), () => {
      fs.writeFileSync(path.join(plugin, 'claude.md'), 'Not the workflow.\n');
      fs.writeFileSync(user(), `@${root().split(' ').join('\\ ')}/claude.md\n`);
      assert.match(ctx(run('instructions')), /Read .*CLAUDE\.md/);
    });

    test('an unreadable import is ignored', () => {
      fs.writeFileSync(user(), '@nope/missing.md\n');
      assert.match(ctx(run('instructions')), /Read .*CLAUDE\.md/);
    });

    describe('import semantics for the reach check', () => {
      const wf = () => `${root()}/CLAUDE.md`.split(' ').join('\\ ');
      const startup = (text) => {
        fs.writeFileSync(user(), text);
        return run('instructions').stdout;
      };

      test('a fenced import (``` or ~~~) does not count', () => {
        assert.notEqual(startup(`\`\`\`\n@${wf()}\n\`\`\`\n`), '');
        assert.notEqual(startup(`~~~md\n@${wf()}\n~~~\n`), '');
      });

      test('a fence closes only with its own marker, then imports count again', () => {
        assert.equal(startup(`\`\`\`\n~~~\n@${wf()}\n\`\`\`\n@${wf()}\n`), '');
      });

      test('an inline code span does not count', () => {
        assert.notEqual(startup(`Run \`@${wf()}\` for it.\n`), '');
      });

      test('a path-like @token in the middle of a line counts; emails and mentions do not', () => {
        assert.equal(startup(`Also see @${wf()}. Thanks.\n`), '');
        assert.notEqual(startup(`Mail a@${root()}/CLAUDE.md or @nicholas about it.\n`), '');
      });

      test('a ~/ import resolves from the home directory', () => {
        const home = path.join(tmp, 'home');
        fs.mkdirSync(home, { recursive: true });
        fs.writeFileSync(path.join(home, 'homenote.md'), `${wfImport()}\n`);
        fs.writeFileSync(user(), '@~/homenote.md\n');
        const r = runHookScript('session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 's1' }, {
          CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PLUGIN_DATA: data, CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: '',
          HOME: home, USERPROFILE: home,
        }, { args: ['--part', 'instructions'] });
        assert.equal(r.stdout, '');
      });

      test('a Windows backslash import path with escaped spaces resolves', onlyWhen(WINDOWS, NOT_WINDOWS), () => {
        const dir = path.join(tmp, 'win dir');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'w.md'), `${wfImport()}\n`);
        const spec = fwd(dir).split('/').join('\\').split(' ').join('\\ ');
        assert.equal(startup(`@${spec}\\w.md\n`), '');
      });
    });
  });

  describe('workflowDir override', () => {
    test('workflowDir (option env) wins over the plugin root for the workflow and the instructions pointer', () => {
      const local = path.join(tmp, 'local checkout');
      makeWorkflow(local, { rootText: '# Local root workflow\n' });
      const env = { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: local };
      const w = ctx(run('workflow', {}, env));
      assert.match(w, /# Local root workflow/);
      assert.ok(w.includes(`${fwd(local)}/workflows/AGENTS.root.md`));
      assert.doesNotMatch(w, /^# Root workflow/m);
      assert.ok(ctx(run('instructions', {}, env)).includes(`CLAUDE.md and AGENTS.md in ${fwd(local)}/`));
    });

    test('an empty workflowDir uses the plugin root', () => {
      assert.match(ctx(run('workflow', {}, { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: '   ' })), /# Root workflow/);
    });

    test('the personality still comes from the plugin root when workflowDir is set', () => {
      const local = path.join(tmp, 'local');
      makeWorkflow(local, { rootText: '# Local root workflow\n' });
      const c = ctx(run(undefined, {}, { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: local, CLAUDE_PLUGIN_OPTION_PERSONALITY: 'alpha.md' }));
      assert.match(c, /# Local root workflow/);
      assert.match(c, /Speak like alpha./);
      assert.match(c, /output styles set length and format, not voice/);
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

    for (const persona of ['luxion.md', LARGEST_PERSONA]) {
      for (const source of SOURCES) {
        test(`real repository, ${persona}, source=${source}: parts fit their caps and the combined total, persona in full`, () => {
          const env = { CLAUDE_PLUGIN_ROOT: REPO_ROOT, CLAUDE_PLUGIN_OPTION_PERSONALITY: persona };
          const first = fs.readFileSync(path.join(REPO_ROOT, 'workflows', 'AGENTS.root.md'), 'utf8').split(/\r?\n/)[0];
          const text = fs.readFileSync(path.join(REPO_ROOT, 'personalities', persona), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).join('\n').trim();
          const got = PARTS.map((p) => ctx(run(p, { source }, env)));
          const [p, w, , k] = got;
          const repo = fwd(REPO_ROOT);
          const widen = (c) => c.length + uses(c, repo) * Math.max(0, INSTALL_PATH - repo.length);
          assert.ok(got.every((c) => widen(c) <= CAP), `lengths at a ${INSTALL_PATH}-character install path ${got.map(widen)}`);
          const sum = atInstallPath(got, repo);
          assert.ok(sum <= TOTAL, `total ${sum} at a ${INSTALL_PATH}-character install path (uses ${got.map((c) => uses(c, repo))}, actual root ${repo.length})`);
          assert.ok(w.includes(first), 'root workflow in full');
          assert.ok(p.includes(text), 'persona in full');
          assert.match(k, /^\[Imperium Doctrine skills index\]/, 'skills index in full');
          const all = ctx(run(undefined, { source }, env));
          assert.ok(atInstallPath([all], repo) <= TOTAL, `all length ${atInstallPath([all], repo)} at a ${INSTALL_PATH}-character install path`);
          assert.ok(all.includes(text) && all.includes(first) && all.includes('- doctrine:recovery: '));
          assert.ok(all.indexOf('lesson candidates file') < all.indexOf(first), 'persona part comes first, like the hook order');
        });
      }
    }

    test('with the user file importing the workflow, the four parts still fit the total on compact', () => {
      const env = { CLAUDE_PLUGIN_ROOT: REPO_ROOT, CLAUDE_PLUGIN_OPTION_PERSONALITY: 'luxion.md' };
      fs.writeFileSync(user(), `@${fwd(REPO_ROOT).split(' ').join('\\ ')}/CLAUDE.md\n`);
      const parts = PARTS.map((p) => ctx(run(p, { source: 'compact' }, env)));
      assert.ok(parts.every(Boolean));
      assert.ok(atInstallPath(parts, fwd(REPO_ROOT)) <= TOTAL);
    });
  });

  describe('skills part', () => {
    const skill = (dir, fm) => {
      fs.mkdirSync(path.join(plugin, 'skills', dir), { recursive: true });
      fs.writeFileSync(path.join(plugin, 'skills', dir, 'SKILL.md'), `${fm}\n# Body\n\nBody text never appears.\n`);
    };

    for (const source of SOURCES) {
      test(`source=${source}: one line per skill with its frontmatter description, sorted by name`, () => {
        skill('zeta', '---\nname: zeta\ndescription: "Use for \\"quoted\\" work: a, b."\n---');
        skill('alpha', "---\nname: alpha\ndescription: 'It''s plain enough.'\n---");
        skill('mid', '---\ndescription: Plain words # comment\nname: mid\n---');
        const c = ctx(run('skills', { source }));
        assert.match(c, /^\[Imperium Doctrine skills index\] Root only; subagents ignore this message\./);
        assert.match(c, /name only/);
        const lines = c.split('\n').slice(1);
        assert.deepEqual(lines, [
          "- doctrine:alpha: It's plain enough.",
          '- doctrine:mid: Plain words',
          '- doctrine:zeta: Use for "quoted" work: a, b.',
        ]);
        assert.doesNotMatch(c, /Body text/);
      });
    }

    test('a skill without frontmatter is skipped; one without a description is listed by name; the directory names a nameless skill', () => {
      skill('bare', '# No frontmatter');
      skill('nodesc', '---\nname: nodesc\n---');
      skill('dirname', '---\ndescription: From the directory.\n---');
      skill('block', '---\nname: block\ndescription: >\n  folded text\n---');
      const lines = ctx(run('skills')).split('\n').slice(1);
      assert.deepEqual(lines, ['- doctrine:block', '- doctrine:dirname: From the directory.', '- doctrine:nodesc']);
    });

    test('YAML forms: trailing comments, continuation lines, CRLF, escaped newlines and unclosed quotes', () => {
      skill('a', '---\nname: a\ndescription: "Quoted." # note\n---');
      skill('b', "---\nname: b\ndescription: 'Single.'   # note\n---");
      skill('c', '---\nname: c\ndescription: First line\n  continues here.\nother: x\n  not part of it\n---');
      fs.mkdirSync(path.join(plugin, 'skills', 'd'), { recursive: true });
      fs.writeFileSync(path.join(plugin, 'skills', 'd', 'SKILL.md'), '---\r\nname: d\r\ndescription: Windows line ends.\r\n---\r\n# Body\r\n');
      skill('e', '---\nname: e\ndescription: "Two\\nlines\\tand  tabs."\n---');
      skill('f', '---\nname: f\ndescription: "Unclosed\n---');
      const lines = ctx(run('skills')).split('\n').slice(1);
      assert.deepEqual(lines, [
        '- doctrine:a: Quoted.',
        '- doctrine:b: Single.',
        '- doctrine:c: First line continues here.',
        '- doctrine:d: Windows line ends.',
        '- doctrine:e: Two lines and tabs.',
        '- doctrine:f',
      ]);
    });

    test('no skills directory: silent', () => {
      const r = run('skills');
      assert.equal(r.status, 0);
      assert.equal(ctx(r), '');
    });

    test('subagents get nothing', () => {
      skill('alpha', '---\nname: alpha\ndescription: A.\n---');
      assert.equal(ctx(run('skills', { agent_id: 'a1' })), '');
    });

    test('skills come from the plugin root, not workflowDir', () => {
      skill('alpha', '---\nname: alpha\ndescription: A.\n---');
      const other = path.join(tmp, 'checkout');
      makeWorkflow(other);
      assert.match(ctx(run('skills', {}, { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: other })), /doctrine:alpha: A\./);
    });

    test('an oversized index becomes a pointer to the SKILL.md files', () => {
      for (let n = 0; n < 60; n++) skill(`s${n}`, `---\nname: s${n}\ndescription: ${'Long trigger text. '.repeat(10)}\n---`);
      const c = ctx(run('skills'));
      assert.ok(c.length <= CAP, `length ${c.length}`);
      assert.match(c, /too large to inject here: read the name and description lines of each .*\/skills\/\*\/SKILL\.md/);
    });

    test('the real repository lists every skill directory with its own description', () => {
      const c = ctx(run('skills', {}, { CLAUDE_PLUGIN_ROOT: REPO_ROOT }));
      const dirs = fs.readdirSync(path.join(REPO_ROOT, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory());
      assert.ok(dirs.length >= 15);
      assert.ok(c.length <= CAP * 0.75, `skills index ${c.length} chars is near the cap; shorten descriptions before it turns into a pointer`);
      const scripts = fs.readdirSync(path.join(REPO_ROOT, 'workflows')).filter((f) => f.endsWith('.js'));
      assert.equal(c.split('\n').length, dirs.length + 1 + (scripts.length ? 2 : 0), 'one line per skill directory, the header, then one procedure line and one feature-swarm line');
      for (const d of dirs) {
        const raw = fs.readFileSync(path.join(REPO_ROOT, 'skills', d.name, 'SKILL.md'), 'utf8');
        const desc = /^description:\s*"?(.*?)"?\s*$/m.exec(raw)[1];
        assert.ok(c.includes(`- doctrine:${d.name}: ${desc}`), d.name);
      }
    });

    test('the real repository names every saved workflow by its meta name, so none ships unreachable', () => {
      const c = ctx(run('skills', {}, { CLAUDE_PLUGIN_ROOT: REPO_ROOT }));
      const scripts = fs.readdirSync(path.join(REPO_ROOT, 'workflows')).filter((f) => f.endsWith('.js'));
      assert.ok(scripts.length >= 7);
      const workflows = c.split('\n').filter((line) => /^(Procedure|Swarm) \(/.test(line));
      for (const f of scripts) {
        const source = fs.readFileSync(path.join(REPO_ROOT, 'workflows', f), 'utf8');
        const name = /export const meta = \{[\s\S]*?\n\s*name:\s*'([^']+)'/.exec(source)[1];
        const header = source.match(/\/\*[\s\S]*?\*\//)?.[0];
        const classification = header?.match(/\bclass: (procedure|feature swarm)\b/i)?.[1].toLowerCase();
        assert.ok(classification, `missing workflow classification in ${f}`);
        assert.equal(name, f.replace(/\.js$/, ''), f);
        const label = classification === 'procedure' ? 'Procedure' : 'Swarm';
        const group = workflows.find((line) => line.startsWith(label));
        assert.match(group, new RegExp(`(: |, )${name}(,|\\.$)`), name);
      }
    });

    test('PROCEDURE_WORKFLOWS names exactly the procedure scripts the workflow guide lists', async () => {
      const { PROCEDURE_WORKFLOWS } = await import(new URL('../../scripts/hooks/lib/skills-index.mjs', import.meta.url));
      const guide = fs.readFileSync(path.join(REPO_ROOT, 'guides', 'workflow-scripts.md'), 'utf8');
      const line = guide.split('\n').find((l) => l.startsWith('- Procedure workflows are the scripts'));
      assert.ok(line, 'the guide has the procedure workflows bullet');
      const named = [...line.matchAll(/`([a-z-]+)`/g)].map((m) => m[1]).filter((n) => fs.existsSync(path.join(REPO_ROOT, 'workflows', `${n}.js`)));
      assert.deepEqual([...PROCEDURE_WORKFLOWS].sort(), [...new Set(named)].sort());
    });

    test('workflows are listed after the skills, from each script meta, and a file without a meta is skipped', () => {
      fs.mkdirSync(path.join(plugin, 'workflows'), { recursive: true });
      fs.writeFileSync(path.join(plugin, 'workflows', 'beta.js'), "export const meta = {\n  name: 'beta',\n  description: 'Beta.',\n  whenToUse: 'Run it.',\n  phases: [{ title: 'One', detail: 'x' }],\n}\n\nexport default async function () {}\n");
      fs.writeFileSync(path.join(plugin, 'workflows', 'alpha.js'), "export const meta = {\n  name: 'alpha',\n  description: 'Alpha.',\n  whenToUse: 'First one.',\n  phases: [],\n}\n");
      fs.writeFileSync(path.join(plugin, 'workflows', 'helper.js'), 'export const notMeta = 1;\n');
      fs.writeFileSync(path.join(plugin, 'workflows', 'review-changes.js'), "export const meta = {\n  name: 'review-changes',\n  description: 'Gate.',\n  whenToUse: 'Gate a diff.',\n  phases: [],\n}\n");
      skill('one', '---\nname: one\ndescription: The only skill.\n---');
      const lines = ctx(run('skills')).split('\n').slice(1);
      assert.deepEqual(lines, [
        '- doctrine:one: The only skill.',
        'Procedure (no trigger word): review-changes.',
        'Swarm (trigger word): alpha, beta.',
      ]);
    });
  });

  describe('manifest', () => {
    test('plugin.json has workflowDir (empty default) and version 0.18.0', () => {
      const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
      assert.equal(plugin.version, '0.18.0');
      assert.equal(plugin.userConfig.workflowDir.type, 'string');
      assert.equal(plugin.userConfig.workflowDir.default, '');
    });
  });
});
