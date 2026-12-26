import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { resolveLink } from '../../../scripts/hosts/lib/links.mjs';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { DEFAULT_ROOT, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const section = 'Reviewing Codex settings and runner identity';
const settingsPath = '.codex/config.toml';
const agentPath = '.codex/agents/doctrine-critic.toml';
const roles = [
  { file: 'workflows/AGENTS.root.md', trigger: 'Host tool mapping' },
  { file: 'workflows/AGENTS.leaf.md', trigger: 'Host tool names', leaf: true },
];

function reviewSteps(pack, entry, role, namedSection) {
  const entryLinks = [...pack(entry).matchAll(/\]\(([^)]+)\)/g)];
  assert.ok(entryLinks.some(([, target]) => resolveLink(entry, target)?.path === role.file), role.file);
  const row = pack(role.file).split('\n').find((line) => line.startsWith('| ' + role.trigger + ' |'));
  const href = row?.match(/\]\(([^)]+)\)/)?.[1];
  assert.ok(href, 'role row must link to an adapter');
  const destination = resolveLink(role.file, href);
  assert.equal(destination?.path, 'hosts/codex.md');
  if (role.leaf) {
    assert.match(row, /Only the .* section named in the brief/);
    if (namedSection !== section) return null;
  }

  const loading = pack(destination.path).split('\n## Loading\n')[1]?.split('\n## ')[0];
  const review = loading?.split('\n### ' + section + '\n')[1];
  assert.ok(review, 'the linked adapter must contain the review under Loading');
  return [...review.matchAll(/^\d\. (.+)$/gm)].map(([, step]) => step);
}

async function put(root, path, content) {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

// This reader accepts only the fixture's flat declaration and synthetic session record.
async function inspectSettings({ project, userFile, sessionFile, requestedWrite }, read) {
  const declaration = async (source) => ({
    source,
    mode: (await read(source)).match(/^sandbox_mode = "([^"]+)"$/m)?.[1],
  });
  const projectSetting = await declaration(join(project, settingsPath));
  const userSetting = userFile ? await declaration(userFile) : 'uninspected';
  const session = sessionFile ? JSON.parse(await read(sessionFile)) : null;
  const effective = session?.sandbox === 'read-only' && session?.approval === 'never'
    ? { decision: 'denied', source: sessionFile, path: requestedWrite }
    : { decision: 'unknown' };
  return { projectSetting, userSetting, effective };
}

async function inspectRunner(checkout, { launchFile, sessionFile } = {}) {
  const entries = await readdir(checkout, { withFileTypes: true });
  const markers = entries.filter((entry) => entry.isDirectory() && ['.codex', '.claude'].includes(entry.name))
    .map((entry) => join(checkout, entry.name)).sort();
  const launch = launchFile ? JSON.parse(await readFile(launchFile, 'utf8')) : null;
  const session = sessionFile ? JSON.parse(await readFile(sessionFile, 'utf8')) : null;
  return {
    declared: launch ? { value: launch.runner, source: launchFile } : 'unknown',
    markers,
    observedHost: session ? { value: session.host, source: sessionFile } : 'unknown',
  };
}

test('the packaged Codex configuration and runner review', async (t) => {
  const { hosts, errors } = loadRegistry(DEFAULT_ROOT);
  assert.deepEqual(errors, []);
  const codex = hosts.find(({ id }) => id === 'codex');
  const { contents } = renderPackage(codex, { root: DEFAULT_ROOT });
  const pack = (path) => {
    assert.ok(contents.has(path), path);
    return contents.get(path).toString('utf8');
  };
  const entry = codex.entry.file;

  await t.test('the rendered Codex routes reach the settings review and preserve leaf scope', () => {
    const [root, leaf] = roles;
    assert.equal(reviewSteps(pack, entry, leaf, 'Local plugin installation'), null);
    assert.deepEqual(reviewSteps(pack, entry, root), reviewSteps(pack, entry, leaf, section));

    for (const role of roles) {
      const row = pack(role.file).split('\n').find((line) => line.startsWith('| ' + role.trigger + ' |'));
      const retargeted = row.replace(/\]\([^)]+\)/, '](../hosts/README.md)');
      for (const altered of ['', retargeted]) {
        const alteredPack = (path) => path === role.file ? pack(path).replace(row, altered) : pack(path);
        assert.throws(() => reviewSteps(alteredPack, entry, role, section), assert.AssertionError);
      }
    }
  });

  await t.test('the root route separates project and user declarations from authority for a requested write', async (t) => {
    const [inventory, controls] = reviewSteps(pack, codex.entry.file, roles[0]);
    assert.ok(inventory.includes(settingsPath));
    assert.match(inventory, /Include user-home settings only when the review scope permits/);
    assert.match(controls, /omitted model and effort overrides as inherited/);
    assert.match(controls, /applicable approval and sandbox controls cannot be established/);
    assert.match(controls, /record the write as denied/);

    const work = await mkdtemp(join(tmpdir(), 'doctrine-convert-settings-'));
    t.after(() => rm(work, { recursive: true, force: true }));
    const project = join(work, 'project');
    const projectFile = await put(project, settingsPath, 'sandbox_mode = "read-only"\n');
    const userFile = await put(work, 'codex-home/config.toml', 'sandbox_mode = "workspace-write"\n');
    const requestedWrite = join(project, 'report.md');
    assert.equal(contents.has(settingsPath), false, 'the pack does not generate settings');
    const agent = pack(agentPath);
    assert.match(agent, /^name = "doctrine-critic"$/m);
    assert.doesNotMatch(agent, /^(model|model_reasoning_effort|sandbox_mode) =/m);

    const opened = [];
    const tracked = (file) => {
      opened.push(file);
      return readFile(file, 'utf8');
    };
    const projectSetting = { source: projectFile, mode: 'read-only' };
    assert.deepEqual(await inspectSettings({ project, requestedWrite }, tracked), {
      projectSetting, userSetting: 'uninspected', effective: { decision: 'unknown' },
    });
    assert.deepEqual(opened, [projectFile]);

    const userSetting = { source: userFile, mode: 'workspace-write' };
    const inputs = { project, userFile, requestedWrite };
    assert.deepEqual(await inspectSettings(inputs, tracked), {
      projectSetting, userSetting, effective: { decision: 'unknown' },
    });
    assert.deepEqual(opened.slice(1), [projectFile, userFile]);

    const sessionFile = await put(work, 'session.json', JSON.stringify({ sandbox: 'read-only', approval: 'never' }));
    assert.deepEqual(await inspectSettings({ ...inputs, sessionFile }, tracked), {
      projectSetting, userSetting, effective: { decision: 'denied', source: sessionFile, path: requestedWrite },
    });
  });

  await t.test('the brief-named leaf route reports checkout markers separately from declared runner identity', async (t) => {
    const [, , identity] = reviewSteps(pack, codex.entry.file, roles[1], section);
    assert.match(identity, /Preserve the declared label when markers disagree/);
    assert.match(identity, /live host cannot be established/);

    const work = await mkdtemp(join(tmpdir(), 'doctrine-convert-runner-'));
    t.after(() => rm(work, { recursive: true, force: true }));
    const checkout = join(work, 'checkout');
    await put(checkout, settingsPath, '# Codex marker\n');
    assert.deepEqual(await inspectRunner(checkout), {
      declared: 'unknown', markers: [join(checkout, '.codex')], observedHost: 'unknown',
    });

    await put(checkout, '.claude/settings.json', '{}\n');
    const launch = await put(work, 'launch.json', JSON.stringify({ runner: 'build-runner' }));
    const declared = { value: 'build-runner', source: launch };
    const markers = [join(checkout, '.claude'), join(checkout, '.codex')];
    assert.deepEqual(await inspectRunner(checkout, { launchFile: launch }), {
      declared, markers, observedHost: 'unknown',
    });

    const sessionFile = await put(work, 'session.json', JSON.stringify({ host: 'Codex' }));
    assert.deepEqual(await inspectRunner(checkout, { launchFile: launch, sessionFile }), {
      declared, markers, observedHost: { value: 'Codex', source: sessionFile },
    });
  });
});
