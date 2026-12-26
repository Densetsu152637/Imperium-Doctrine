import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { check } from '../../../scripts/check-docs.mjs';

async function findings(t, files, paths) {
  const root = mkdtempSync(join(tmpdir(), 'cover-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return await check({ root, paths });
}

const AGENT_FILE = 'agents/sample.md';
const SKILL_FILE = 'skills/sample/SKILL.md';
const AGENT = [
  '---',
  'name: sample',
  'description: "Doctrine leaf: Review a sample document."',
  'tier: specialist',
  'skills:',
  '  - doctrine:sample',
  '---',
  '',
  '# Sample',
  '',
  'Role: leaf. Load when: reviewing a sample document.',
].join('\n');
const SKILL = [
  '---',
  'name: sample',
  'description: >',
  '  Use when reviewing',
  '  a sample document.',
  '---',
  '',
  '# Sample',
  '',
  'Role: shared. Load when: reviewing a sample document.',
].join('\n');

test('cover docs rejects a repeated agent tier despite a valid final tier', async (t) => {
  const agent = AGENT.replace('tier: specialist', 'tier: economy\ntier: specialist');
  const result = await findings(t, { [AGENT_FILE]: agent, [SKILL_FILE]: SKILL });
  assert.deepEqual(result, [{
    level: 'error',
    file: AGENT_FILE,
    line: 5,
    msg: 'duplicate agent frontmatter key `tier` (first declared on line 4)',
  }]);
  assert.deepEqual(await findings(t, { [AGENT_FILE]: AGENT, [SKILL_FILE]: SKILL }), []);
});

test('cover docs preserves the one-line agent description rule', async (t) => {
  const agent = AGENT.replace('"Doctrine leaf: Review a sample document."', '>\n  Doctrine leaf: Review a sample document.');
  const result = await findings(t, { [AGENT_FILE]: agent, [SKILL_FILE]: SKILL });
  assert.deepEqual(result, [{
    level: 'error', file: AGENT_FILE, line: 3, msg: 'agent description must be one line',
  }]);
});

test('cover docs resolves inline Doctrine commands against the source inventory', async (t) => {
  const file = 'commands/sample.md';
  const command = [
    '---',
    'description: Example command',
    '---',
    '',
    'Run `/doctrine:retired-command` before continuing.',
    '',
    'Then use `/compact` or `/doctrine:refresh`.',
    'See the [command reference](/doctrine:link-target).',
    'A distinct plugin uses `/other:external-command`.',
    '',
    '~~~text',
    '/doctrine:illustration',
    '~~~',
  ].join('\n');
  const files = { [file]: command, 'commands/refresh.md': '# Refresh\n' };
  assert.deepEqual(await findings(t, files), [{
    level: 'error', file, line: 5, msg: 'unknown Doctrine command `/doctrine:retired-command`',
  }]);
  assert.deepEqual(await findings(t, { ...files, 'commands/retired-command.md': '# Restored\n' }), []);
});

test('cover docs recognizes emphasized commands and ignores quoted fenced examples', async (t) => {
  const file = 'commands/sample.md';
  const command = [
    '# Sample',
    '',
    '> ~~~text',
    '> /doctrine:quoted-example',
    '> > ~~~',
    '> /doctrine:still-an-example',
    '> ~~~',
    '',
    '> > ```text',
    '> > /doctrine:nested-example',
    '',
    'Run **/doctrine:retired-command** before continuing.',
    'Try __/doctrine:retired-command__ again.',
    'Use `/doctrine:refresh` or _/doctrine:refresh_.',
    'See this identifier: package_/doctrine:other-example.',
  ].join('\n');
  const files = { [file]: command, 'commands/refresh.md': '# Refresh\n' };
  const msg = 'unknown Doctrine command `/doctrine:retired-command`';
  assert.deepEqual(await findings(t, files), [
    { level: 'error', file, line: 12, msg },
    { level: 'error', file, line: 13, msg },
  ]);
  assert.deepEqual(await findings(t, { ...files, 'commands/retired-command.md': '# Restored\n' }), []);
});

test('cover docs skips list-contained fences and resumes at ordinary commands', async (t) => {
  const file = 'commands/sample.md';
  const command = [
    '# Sample',
    '',
    '- Example:',
    '',
    '    ~~~text',
    '    /doctrine:list-example',
    '    ~~~',
    '  Then run `/doctrine:list-command`.',
    '',
    '12. > ### Another example',
    '    > - ```text',
    '    >   /doctrine:quoted-list-example',
    '    >   ```',
    '',
    '- ```text',
    '  /doctrine:implicit-list-example',
    'Run **/doctrine:after-list-command**.',
  ].join('\n');
  const files = { [file]: command };
  assert.deepEqual(await findings(t, files), [
    { level: 'error', file, line: 8, msg: 'unknown Doctrine command `/doctrine:list-command`' },
    { level: 'error', file, line: 17, msg: 'unknown Doctrine command `/doctrine:after-list-command`' },
  ]);
  assert.deepEqual(await findings(t, {
    ...files,
    'commands/list-command.md': '# List command\n',
    'commands/after-list-command.md': '# After list command\n',
  }), []);
});

test('cover docs distinguishes ordered-list fences from paragraph continuations', async (t) => {
  const file = 'commands/sample.md';
  const commands = [
    'Continue with these instructions:',
    '2. ~~~text',
    '   Then run /doctrine:retired-command.',
    '',
    '2. ~~~text',
    '   /doctrine:isolated-list-example',
    '   ~~~',
    '',
    'With an interrupting marker:',
    '1. ~~~text',
    '   /doctrine:interrupting-list-example',
    '   ~~~',
    '',
    '## Heading',
    '7. ~~~text',
    '   /doctrine:heading-list-example',
    '   ~~~',
  ].join('\n');
  assert.deepEqual(await findings(t, { [file]: commands }), [{
    level: 'error', file, line: 3, msg: 'unknown Doctrine command `/doctrine:retired-command`',
  }]);
  assert.deepEqual(await findings(t, {
    [file]: commands,
    'commands/retired-command.md': '# Restored\n',
  }), []);
});

test('cover docs preserves ordered sibling fences, paragraph text, and list termination', async (t) => {
  const file = 'commands/sample.md';
  const commands = [
    '1. Follow these instructions:',
    '2. ~~~text',
    '   /doctrine:sibling-example',
    '   ~~~',
    '3. More instructions:',
    'This sentence continues the item without indentation.',
    '4. ~~~text',
    '   /doctrine:sibling-after-lazy-continuation',
    '   ~~~',
    '5. Keep the same list marker.',
    '6) ~~~text',
    '   Run /doctrine:different-marker-prose.',
    '',
    'This is ordinary prose after the previous list.',
    '7. ~~~text',
    '   Then run /doctrine:after-list-prose.',
    '',
    '> - 1. Another list inside a quote.',
    '>   2. ~~~text',
    '>      /doctrine:nested-sibling-example',
    '>      ~~~',
    'Read /doctrine:after-quote-prose.',
  ].join('\n');
  assert.deepEqual(await findings(t, { [file]: commands }), [
    { level: 'error', file, line: 12, msg: 'unknown Doctrine command `/doctrine:different-marker-prose`' },
    { level: 'error', file, line: 16, msg: 'unknown Doctrine command `/doctrine:after-list-prose`' },
    { level: 'error', file, line: 22, msg: 'unknown Doctrine command `/doctrine:after-quote-prose`' },
  ]);
  assert.deepEqual(await findings(t, {
    [file]: commands,
    'commands/different-marker-prose.md': '# Registered\n',
    'commands/after-list-prose.md': '# Registered\n',
    'commands/after-quote-prose.md': '# Registered\n',
  }), []);
});

test('cover docs reports the public home path location without the matched value', async (t) => {
  const personalPath = ['/home', 'fixture-account', 'workspace'].join('/');
  const files = {
    'README.md': `# Sample\n\nFiles are in "${personalPath}".\n\nUse /home/<user>/workspace on Linux.\n`,
    'local-paths/private.md': `Workspace: ${personalPath}\n`,
    'tests/private.md': `Workspace: ${personalPath}\n`,
  };
  assert.deepEqual(await findings(t, files), [{
    level: 'error', file: 'README.md', line: 3, msg: 'home path in public documentation: replace the account segment with a placeholder',
  }]);
  assert.deepEqual(await findings(t, { ...files, 'README.md': files['README.md'].replace(personalPath, '/home/$USER/workspace') }), []);
  const windowsPath = ['C:', 'Users', 'fixture-account', 'workspace'].join('\\');
  assert.deepEqual(await findings(t, {
    'README.md': `# Sample\nOpen \`${windowsPath}\`. <!-- example-path -->\n`,
  }, ['README.md']), [{
    level: 'error', file: 'README.md', line: 2, msg: 'home path in public documentation: replace the account segment with a placeholder',
  }]);
});

test('cover docs redacts public Markdown home paths from every link diagnostic', async (t) => {
  const publicFile = 'README.md';
  const personalPath = ['/home', 'fixture-account', 'workspace'].join('/');
  const readme = [
    '# Sample',
    `Open [folder](<${personalPath}>).`,
    `See [missing](<missing.md?path=(${personalPath})>).`,
    `See [anchor](<present.md#(${personalPath})>).`,
    `See [escape](<../outside.md?path=(${personalPath})>).`,
    `See [optional](<local-paths/missing.md?path=(${personalPath})>).`,
    'Use /home/user. You can also use </home/<user>/workspace>.',
    'See the [ordinary missing link](ordinary.md).',
    'Read https://example.com/home/news and choose an option.',
    `Read [encoded](present.md?path=${encodeURIComponent(personalPath)}).`,
    `See [encoded and missing](missing.md?path=${encodeURIComponent(personalPath)}).`,
  ].join('\n');
  const result = await findings(t, { [publicFile]: readme, 'present.md': '# Present\n' });
  const privacyMessage = 'home path in public documentation: replace the account segment with a placeholder';
  assert.deepEqual(result.filter(({ msg }) => msg === privacyMessage).map(({ file, line }) => [file, line]),
    [2, 3, 4, 5, 6, 10, 11].map((line) => [publicFile, line]));
  assert.deepEqual(result.filter(({ msg }) => msg !== privacyMessage).map(({ file, line, level }) => [file, line, level]), [
    [publicFile, 3, 'error'], [publicFile, 4, 'error'], [publicFile, 5, 'error'],
    [publicFile, 6, 'warning'], [publicFile, 8, 'error'], [publicFile, 11, 'error'],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-account|workspace/);
  assert.match(result.find(({ line }) => line === 8).msg, /ordinary\.md/);
});

test('cover docs rejects local file URIs and redacts them from broken links', async (t) => {
  const file = 'README.md';
  const personalPath = ['/home', 'fixture-account', 'workspace'].join('/');
  const uri = `file://${personalPath}`;
  const readme = [
    '# Sample',
    `Open [folder](<${uri}>).`,
    `See [broken](<missing.md?path=${uri}>).`,
    `Open [localhost](<file://localhost${personalPath}>).`,
    `The direct form is \`file:${personalPath}\`.`,
    `See [encoded](present.md?path=${encodeURIComponent(uri)}).`,
    'Use [the example](file:///home/user/workspace).',
    'See [HTTPS](https://example.com/home/community).',
    'See [mounted docs](https://example.com/mnt/c/Users/community).',
    'See [Windows docs](https://example.com/C:/Users/community).',
    'See [the network share](file://home/public-files/manual.md).',
    'Open `file:///C:/Users/fixture-account/workspace`.',
    'Open `file:///mnt/c/Users/fixture-account/workspace`.',
    'Optional text %ZZ and `file:///home/%66ixture-account/workspace`.',
  ].join('\n');
  const result = await findings(t, { [file]: readme, 'present.md': '# Present\n' });
  assert.deepEqual(result, [
    { level: 'error', file, line: 3, msg: 'link target not found: [redacted link target]' },
    ...[2, 3, 4, 5, 6, 12, 13, 14].map((line) => ({
      level: 'error', file, line, msg: 'home path in public documentation: replace the account segment with a placeholder',
    })),
  ]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-account|workspace|file:\/\//);
});

test('cover docs preserves Windows and WSL home-path boundaries in each privacy rule', async (t) => {
  const publicFile = 'README.md';
  const catalog = 'learning/failure-catalog.md';
  const windowsRoot = ['C:', 'Users', 'fixture-account', 'workspace'].join('/');
  const mountedRoot = `/mnt/c/Users/${windowsRoot.split('/').slice(2).join('/')}`;
  const publicText = [
    '# Sample',
    `Open [broken](missing.md?worktree=path:${windowsRoot}).`,
    `Open [mounted](missing.md?worktree=path:${mountedRoot}).`,
    `Normal web paths include https://example.com/${windowsRoot} and https://example.com${mountedRoot}.`,
    `The query https://example.com/search?path=path:${windowsRoot} names a local path.`,
    `See [the site](https://example.com/docs)(path:${mountedRoot}).`,
  ].join('\n');
  const result = await findings(t, {
    [publicFile]: publicText,
    [catalog]: `# Sample\nWorkspace:${windowsRoot}\nMount:${mountedRoot}\n`,
  });
  assert.deepEqual(result.map(({ file, line }) => [file, line]), [
    [publicFile, 2], [publicFile, 3], [publicFile, 2], [publicFile, 3], [publicFile, 5], [publicFile, 6],
    [catalog, 2], [catalog, 3],
  ]);
  assert.equal(result.filter(({ msg }) => msg.includes('home path in public documentation')).length, 4);
  assert.equal(result.filter(({ msg }) => msg.includes('home path in committed learning')).length, 2);
  assert.equal(result.filter(({ msg }) => msg === 'link target not found: [redacted link target]').length, 2);
  assert.doesNotMatch(JSON.stringify(result), /fixture-account|workspace/);
});

test('cover docs also redacts home paths in repository-wide link findings', async (t) => {
  const file = 'AGENTS.md';
  const personalPath = ['/home', 'fixture-account', 'workspace'].join('/');
  const commandFile = `commands/example(${personalPath}).md`;
  const result = await findings(t, {
    [file]: `# Sample\n\nSee [host instructions](<${commandFile}>).\n`,
    [commandFile]: '# Sample command\n',
  });
  assert.deepEqual(result, [
    { level: 'error', file, line: 3, msg: 'home path in public documentation: replace the account segment with a placeholder' },
    { level: 'error', file, line: 3, msg: 'diagnostic contains a home path: replace the account segment with a placeholder' },
  ]);
});

test('cover docs rejects YAML reserved prefixes in optional plain skill values', async (t) => {
  for (const indicator of ['@', '`']) {
    const source = SKILL.replace('  a sample document.', `  a sample document.\nargument-hint: ${indicator}review`);
    assert.deepEqual(await findings(t, { [SKILL_FILE]: source }, [SKILL_FILE]), [{
      level: 'error', file: SKILL_FILE, line: 6, msg: 'frontmatter `argument-hint` starts with a reserved YAML indicator; quote the value',
    }]);
    assert.deepEqual(await findings(t, { [SKILL_FILE]: source.replace(`${indicator}review`, `"${indicator}review"`) }, [SKILL_FILE]), []);
  }
});
