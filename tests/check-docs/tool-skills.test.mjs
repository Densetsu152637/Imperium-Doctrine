import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const testFile = fileURLToPath(import.meta.url);
const root = resolve(dirname(testFile), '../..');
const scenarios = JSON.parse(readFileSync(new URL('./tool-skill-cases/scenarios.json', import.meta.url), 'utf8'));
const toolsRoot = join(root, 'plugins/imperium-tools');
const casRoot = join(root, 'plugins/imperium-cas');
const fold = (value) => value.toLocaleLowerCase('en-US');

function skillPath(pluginRoot, name) {
  return join(pluginRoot, 'skills', name, 'SKILL.md');
}

function textIncludesAll(body, signals, label) {
  const normal = fold(body);
  for (const signal of signals) assert.ok(normal.includes(fold(signal)), `${label} is missing scenario evidence: ${signal}`);
}

test('both marketplace hosts expose the two tool plugins and resolve skills from installed plugin roots', () => {
  const codex = JSON.parse(readFileSync(join(root, '.agents/plugins/marketplace.json'), 'utf8'));
  const claude = JSON.parse(readFileSync(join(root, '.claude-plugin/marketplace.json'), 'utf8'));
  for (const name of ['imperium-tools', 'imperium-cas']) {
    assert.ok(codex.plugins.some((item) => item.name === name && item.source.path === `./plugins/${name}`), `Codex marketplace missing ${name}`);
    assert.ok(claude.plugins.some((item) => item.name === name && item.source === `./plugins/${name}`), `Claude marketplace missing ${name}`);
  }

  const unrelatedCwd = resolve(root, 'tests/check-docs/tool-skill-cases');
  const resolver = `import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
const skill = process.argv[1];
const entry = process.argv[2];
const target = resolve(dirname(skill), '../..', entry);
if (!existsSync(skill) || !existsSync(target)) process.exit(4);
process.stdout.write(target);`;
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'CLAUDE_PLUGIN_ROOT'));
  for (const item of scenarios) {
    const pluginRoot = item.skill === 'cas' ? casRoot : toolsRoot;
    const installedSkill = skillPath(pluginRoot, item.skill);
    const skillFolder = dirname(installedSkill);
    const fallbackRoot = resolve(skillFolder, '../..');
    const installedTool = resolve(fallbackRoot, item.entry);
    assert.notEqual(unrelatedCwd, pluginRoot);
    assert.ok(existsSync(installedSkill), `${item.skill}: dedicated installed skill exists`);
    assert.ok(existsSync(installedTool), `${item.skill}: host-neutral fallback resolves from two levels above the installed skill`);
    assert.equal(realpathSync(installedTool), realpathSync(resolve(pluginRoot, item.entry)), `${item.skill}: fallback resolves to this plugin's tool`);
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', resolver, installedSkill, item.entry], {
      cwd: unrelatedCwd,
      env: cleanEnv,
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    });
    assert.equal(child.status, 0, `${item.skill}: installed target resolves from unrelated CWD with no Claude root: ${child.stderr}`);
    assert.equal(realpathSync(child.stdout), realpathSync(installedTool), `${item.skill}: subprocess resolved the same installed entrypoint`);
  }
});

test('every top-level CLI and CAS entrypoint has exactly one dedicated discoverable skill', () => {
  const cliFiles = readdirSync(join(toolsRoot, 'tools'), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => `tools/${entry.name}`)
    .toSorted();
  const expectedCliFiles = scenarios.filter((item) => item.skill !== 'cas' && item.entry.endsWith('.mjs')).map((item) => item.entry).toSorted();
  const userFacingCliFiles = cliFiles.filter((entry) => entry !== 'tools/find-program.mjs');
  assert.ok(cliFiles.includes('tools/find-program.mjs'), 'the shared program resolver remains present');
  assert.deepEqual(expectedCliFiles, userFacingCliFiles,
    'a new or missing top-level user-facing CLI must be paired with a skill scenario');
  assert.ok(existsSync(join(toolsRoot, 'tools/hw_trace/README.md')), 'hardware-trace scenario points at its documented Python entrypoint');
  assert.equal(scenarios.filter((item) => item.skill === 'cas').length, 1, 'CAS has one separate plugin skill');
  assert.equal(scenarios.length, 13, 'twelve tools plus the separate CAS command are covered');
  assert.equal(new Set(scenarios.map((item) => item.skill)).size, scenarios.length, 'skill names are unique');
  assert.equal(new Set(scenarios.map((item) => item.entry)).size, scenarios.length, 'entrypoints are unique');
});

for (const item of scenarios) {
  test(`${item.skill}: positive route works and its negative control preserves the boundary`, () => {
    const pluginRoot = item.skill === 'cas' ? casRoot : toolsRoot;
    const skill = readFileSync(skillPath(pluginRoot, item.skill), 'utf8');
    assert.match(skill, new RegExp(`^name: ${item.skill}$`, 'm'), 'frontmatter identifies the skill folder');
    if (item.skill !== 'cas') assert.match(skill, /disable-model-invocation: true/, 'tool side effects remain explicit-invocation only');
    textIncludesAll(skill, item.positive, `${item.skill} positive scenario`);
    textIncludesAll(skill, item.negative, `${item.skill} negative control`);
    textIncludesAll(skill, [item.guard], `${item.skill} refusal or limitation`);
    assert.ok(skill.includes(item.entry.replaceAll('\\', '/')), `${item.skill} names its exact tool entrypoint`);
    assert.match(skill, /two folders above this skill|two directories above this skill|two folders above the installed skill|two levels above the installed skill|two folders above this skill's folder|two folders above the installed skill's folder/i,
      `${item.skill} explains the host-neutral fallback when CLAUDE_PLUGIN_ROOT is absent`);
  });
}
