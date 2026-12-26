import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { DEFAULT_ROOT, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const projectSettings = '.codex/config.toml';
const userSettings = 'config.toml';
const agentPath = '.codex/agents/doctrine-critic.toml';

async function put(root, path, content) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

test('the packaged Codex settings review distinguishes declarations, runtime evidence and repository markers', async (t) => {
  const { hosts, errors } = loadRegistry(DEFAULT_ROOT);
  assert.deepEqual(errors, []);
  const codex = hosts.find(({ id }) => id === 'codex');
  const { contents } = renderPackage(codex, { root: DEFAULT_ROOT });
  const packaged = (path) => {
    assert.ok(contents.has(path), path);
    return contents.get(path).toString('utf8');
  };
  const work = await mkdtemp(join(tmpdir(), 'doctrine-convert-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const heading = '### Reviewing Codex settings and runner identity';
  const adapter = packaged(codex.doc);
  const loading = adapter.split('\n## Loading\n')[1]?.split('\n## ')[0];
  assert.ok(loading?.includes(heading));
  const procedure = loading.split(heading)[1];

  await t.test('both role entrances use the existing host mapping and configured adapter', () => {
    const entry = packaged(codex.entry.file);
    assert.match(entry, /\]\(workflows\/AGENTS\.root\.md\)/);
    assert.match(entry, /\]\(workflows\/AGENTS\.leaf\.md\)/);
    assert.match(packaged('workflows/AGENTS.root.md'), /^\| Host tool mapping \| Your host entry’s router/m);
    assert.match(packaged('workflows/AGENTS.leaf.md'), /^\| Host tool names \| Your host entry’s router/m);
    assert.match(packaged('hosts/README.md'), /OpenAI Codex \| `hosts\/codex\.md`/);
  });

  await t.test('project settings and an optional user declaration have distinct sources', async () => {
    const project = join(work, 'project');
    const home = join(work, 'codex-home');
    await mkdir(home);
    const projectFile = await put(project, projectSettings, 'sandbox_mode = "read-only"\n');
    const agentFile = await put(project, agentPath, packaged(agentPath));
    assert.equal(contents.has(projectSettings), false, 'the pack does not generate settings');
    const agent = await readFile(agentFile, 'utf8');
    assert.match(agent, /^name = "doctrine-critic"$/m);
    assert.doesNotMatch(agent, /^(model|model_reasoning_effort|sandbox_mode) =/m);
    await assert.rejects(readFile(join(home, userSettings), 'utf8'), { code: 'ENOENT' });
    assert.ok(procedure.includes(`\`${projectSettings}\``));
    assert.match(procedure, /user settings uninspected and effective permissions `unknown`/);
    assert.match(procedure, /omitted model and effort overrides as inherited/);

    const userFile = await put(home, userSettings, 'sandbox_mode = "workspace-write"\n');
    assert.equal(await readFile(projectFile, 'utf8'), 'sandbox_mode = "read-only"\n');
    assert.equal(await readFile(userFile, 'utf8'), 'sandbox_mode = "workspace-write"\n');
    assert.match(procedure, /cite both declarations and keep the same `unknown` result until the live controls are established/);
  });

  await t.test('a second checkout marker does not authenticate or rename the declared runner', async () => {
    const checkout = join(work, 'runner-project');
    const declared = 'build-runner';
    await put(checkout, projectSettings, '# Codex marker\n');
    await put(checkout, '.claude/settings.json', '{}\n');
    const launch = await put(work, 'launch.json', JSON.stringify({ runner: declared }));
    assert.equal(JSON.parse(await readFile(launch, 'utf8')).runner, declared);
    assert.match(procedure, /Preserve the declared label when markers disagree/);
    assert.ok(procedure.includes(`declares \`${declared}\``));
    assert.match(procedure, /keep the observed host `unknown` unless the session identifies it/);
    assert.match(procedure, /With no declaration, report the runner label as `unknown`/);
  });
});
