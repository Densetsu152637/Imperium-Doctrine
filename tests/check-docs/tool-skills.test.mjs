import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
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

function treeSnapshot(directory) {
  const rows = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name))) {
      const full = join(current, entry.name);
      const path = relative(directory, full).split(sep).join('/');
      if (entry.isDirectory()) {
        rows.push(`${path}/`);
        walk(full);
      } else {
        assert.ok(entry.isFile(), `unexpected fixture filesystem entry: ${path}`);
        rows.push(`${path}:${readFileSync(full).toString('base64')}`);
      }
    }
  };
  walk(directory);
  return rows.join('\n');
}

function run(command, args, cwd, env, label) {
  const child = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 15000, windowsHide: true });
  assert.ifError(child.error, `${label}: child process launched`);
  return { status: child.status, out: `${child.stdout ?? ''}\n${child.stderr ?? ''}` };
}

function git(cwd, args) {
  const child = spawnSync('git', ['-C', cwd, ...args], { cwd, encoding: 'utf8', timeout: 15000, windowsHide: true });
  assert.ifError(child.error, `git ${args.join(' ')} launched for temporary fixture`);
  assert.equal(child.status, 0, `git ${args.join(' ')} succeeded in temporary fixture: ${child.stderr}`);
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
  const toolSkills = readdirSync(join(toolsRoot, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).toSorted();
  const caseSkills = scenarios.filter((item) => item.skill !== 'cas').map((item) => item.skill).toSorted();
  assert.deepEqual(caseSkills, toolSkills, 'every installed Imperium Tools skill has exactly one scenario');
  assert.deepEqual(readdirSync(join(casRoot, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name), ['cas'],
    'the separate CAS plugin has one dedicated skill');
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
    assert.match(skill, /two folders above this skill|two directories above this skill|two folders above the installed skill|two levels above the installed skill|two folders above this skill's folder|two folders above the installed skill's folder|parent of the parent of this installed skill directory|parent of the parent of this installed skill's directory/i,
      `${item.skill} explains the host-neutral fallback when CLAUDE_PLUGIN_ROOT is absent`);
  });
}

test('safe hosted CLI probes work from an unrelated directory and invalid arguments leave fixtures unchanged', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'imperium-tool-skills-'));
  const project = join(sandbox, 'fixture-project');
  const emptyProject = join(sandbox, 'empty-project');
  const gitProject = join(sandbox, 'git-project');
  const worktree = join(sandbox, 'worktree');
  const config = join(sandbox, 'private-config');
  mkdirSync(project);
  mkdirSync(emptyProject);
  mkdirSync(config);
  writeFileSync(join(project, 'fixture.js'), 'function Sample() { return 1; }\n', 'utf8');
  writeFileSync(join(project, 'fixture.md'), '# Sample heading\n\nSynthetic test fixture.\n', 'utf8');
  writeFileSync(join(project, 'session.jsonl'), '', 'utf8');
  mkdirSync(gitProject);
  git(gitProject, ['init', '--quiet', '--initial-branch=main']);
  writeFileSync(join(gitProject, 'tracked.txt'), 'test fixture\n', 'utf8');
  git(gitProject, ['-c', 'user.name=Hosted Fixture', '-c', 'user.email=fixture@example.invalid', 'add', 'tracked.txt']);
  git(gitProject, ['-c', 'user.name=Hosted Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture']);
  git(gitProject, ['worktree', 'add', '--quiet', '-b', 'retire-fixture', worktree, 'HEAD']);

  const env = {
    ...process.env,
    HOME: config,
    LOCALAPPDATA: config,
    XDG_DATA_HOME: config,
    PYTHONDONTWRITEBYTECODE: '1',
  };
  delete env.CLAUDE_PLUGIN_ROOT;
  const replace = (value) => value
    .replaceAll('@sandbox@', sandbox)
    .replaceAll('@empty@', emptyProject)
    .replaceAll('@project@', project)
    .replaceAll('@git@', gitProject)
    .replaceAll('@worktree@', worktree)
    .replaceAll('@transcript@', join(project, 'session.jsonl'));
  const fileBaseline = treeSnapshot(sandbox);

  try {
    for (const item of scenarios) {
      const pluginRoot = item.skill === 'cas' ? casRoot : toolsRoot;
      const probe = item.smoke;
      assert.ok(probe, `${item.skill} declares a safe hosted probe`);
      const executable = probe.runtime === 'python'
        ? (process.platform === 'win32' ? 'python' : 'python3')
        : process.execPath;
      const entry = probe.runtime === 'python' ? join(pluginRoot, item.entry) : join(pluginRoot, item.entry);
      const positive = run(executable, [entry, ...probe.args.map(replace)], sandbox, env, `${item.skill} safe probe`);
      assert.ok(probe.status.includes(positive.status), `${item.skill} safe probe returned ${positive.status}: ${positive.out}`);
      assert.ok(positive.out.toLocaleLowerCase('en-US').includes(probe.output.toLocaleLowerCase('en-US')),
        `${item.skill} safe probe output is recognizable (${probe.output}): ${positive.out}`);

      const negative = run(executable, [entry, '--__imperium_skilltest_invalid__'], sandbox, env, `${item.skill} invalid-usage control`);
      assert.notEqual(negative.status, 0, `${item.skill} rejects an unknown option`);
      assert.match(negative.out, /usage|error|invalid|unknown|unexpected|unrecognized|argument/i,
        `${item.skill} reports rejected usage rather than silently accepting it`);
    }
    assert.equal(treeSnapshot(sandbox), fileBaseline, 'safe and rejected probes leave the isolated fixtures byte-for-byte unchanged');
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
