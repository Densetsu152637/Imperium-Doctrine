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

test('cover docs rejects YAML reserved prefixes in optional plain skill values', async (t) => {
  for (const indicator of ['@', '`']) {
    const source = SKILL.replace('  a sample document.', `  a sample document.\nargument-hint: ${indicator}review`);
    assert.deepEqual(await findings(t, { [SKILL_FILE]: source }, [SKILL_FILE]), [{
      level: 'error', file: SKILL_FILE, line: 6, msg: 'frontmatter `argument-hint` starts with a reserved YAML indicator; quote the value',
    }]);
    assert.deepEqual(await findings(t, { [SKILL_FILE]: source.replace(`${indicator}review`, `"${indicator}review"`) }, [SKILL_FILE]), []);
  }
});
