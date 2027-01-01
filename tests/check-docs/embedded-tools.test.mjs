import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const source = 'https://github.com/Densetsu152637/Imperium-Tools';
const originalTrees = new Map([
  ['imperium-tools', 'f6c4987993a6fe98e67f13460aa5df4c92fe78b9'],
  ['imperium-cas', '83a2372753c9bd9dc71e43dd248ee133523997ee'],
]);
const expectedTrees = new Map([
  ['imperium-tools', '6af953ffb4259304e40270a533c8e7a5e57d6717'],
  ['imperium-cas', '53bc14ea2e9934d8609b4875648fb0c646c144be'],
]);
const allowedSkillPaths = new Map([
  ['imperium-tools', [
    'skills/changelog/SKILL.md',
    'skills/code-search/SKILL.md',
    'skills/context/SKILL.md',
    'skills/docs/SKILL.md',
    'skills/fresh-base/SKILL.md',
    'skills/hardware-trace/SKILL.md',
    'skills/merge-check/SKILL.md',
    'skills/merge-train/SKILL.md',
    'skills/plan/SKILL.md',
    'skills/publish-check/SKILL.md',
    'skills/retire/SKILL.md',
    'skills/usage/SKILL.md',
  ]],
  ['imperium-cas', ['skills/cas/SKILL.md']],
]);
const originalSkillBlobs = new Map([
  ['imperium-tools', new Map([
    ['skills/changelog/SKILL.md', '2a4909b0307b1dd6bffcd60114524160f0b4d9a6'],
    ['skills/code-search/SKILL.md', '17fc5e3eb2a090d530c32e33c3a4b45a77bc82ce'],
    ['skills/context/SKILL.md', '0213a32dd994cedee37d48a00b6e50203782f132'],
    ['skills/docs/SKILL.md', 'c8ba901a9762a87b56629d2233e6f1ae5e457d98'],
    ['skills/fresh-base/SKILL.md', '72ac655e56c227bad78d72bd4c42928ab13e7f67'],
    ['skills/hardware-trace/SKILL.md', '990bbf11b5cce0b31a6b336a1e7b8f9aad7b4044'],
    ['skills/merge-check/SKILL.md', '8505ceaeef93520be6ea6cee540efb1262818cbd'],
    ['skills/merge-train/SKILL.md', 'ac7fd47b6cb16577914dfa59dbe33731bf621be7'],
    ['skills/plan/SKILL.md', '6a8cb81e6c627869fc3141cf9c8cc59e2c58f4cd'],
    ['skills/publish-check/SKILL.md', '0354be10b1caf41db2d0ef6e87cf2bb550ce1b6c'],
    ['skills/retire/SKILL.md', '1c5f3c207461a0eacb4dc6ea8514ccf23c86c0af'],
    ['skills/usage/SKILL.md', '2009819a3b35003dbc0255ac660ff2144f473f70'],
  ])],
  ['imperium-cas', new Map([
    ['skills/cas/SKILL.md', 'c2e2d78e181d6d3b71cd426c69069e59a7a84e95'],
  ])],
]);

const gitObject = (type, data) => createHash('sha1')
  .update(`${type} ${data.length}\0`, 'utf8')
  .update(data)
  .digest('hex');

function treeObject(directory, overrides = new Map()) {
  const entries = readdirSync(directory, { withFileTypes: true }).map((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return { name: entry.name, directory: true, mode: '40000', oid: treeObject(path, overrides) };
    const stats = lstatSync(path);
    assert.ok(stats.isFile(), `unexpected non-file in plugin tree: ${path}`);
    const relative = path.slice(directoryRoot(directory).length + 1).replaceAll('\\', '/');
    const override = overrides.get(relative);
    const mode = override?.mode ?? ((stats.mode & 0o111) === 0 ? '100644' : '100755');
    const oid = override?.oid ?? gitObject('blob', readFileSync(path));
    return { name: entry.name, directory: false, mode, oid };
  });
  entries.sort((a, b) => {
    const left = `${a.name}${a.directory ? '/' : ''}`;
    const right = `${b.name}${b.directory ? '/' : ''}`;
    return Buffer.compare(Buffer.from(left), Buffer.from(right));
  });
  const body = Buffer.concat(entries.map(({ mode, name, oid }) =>
    Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, 'hex')])));
  return gitObject('tree', body);
}

function directoryRoot(directory) {
  let current = resolve(directory);
  while (current !== resolve(join(root, 'plugins', 'imperium-tools')) && current !== resolve(join(root, 'plugins', 'imperium-cas'))) {
    const parent = resolve(join(current, '..'));
    if (parent === current) throw new Error(`not an embedded plugin directory: ${directory}`);
    current = parent;
  }
  return current;
}

function fileEntries(directory) {
  const base = directoryRoot(directory);
  const entries = new Map();
  function visit(current) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        visit(path);
        continue;
      }
      const stats = lstatSync(path);
      assert.ok(stats.isFile(), `unexpected non-file in plugin tree: ${path}`);
      const relative = path.slice(base.length + 1).replaceAll('\\', '/');
      entries.set(relative, {
        mode: (stats.mode & 0o111) === 0 ? '100644' : '100755',
        oid: gitObject('blob', readFileSync(path)),
      });
    }
  }
  visit(base);
  return entries;
}

function assertOverlay(originalEntries, currentEntries, allowlist) {
  assert.deepEqual([...currentEntries.keys()].sort(), [...originalEntries.keys()].sort(), 'file paths stay identical');
  const allowed = new Set(allowlist);
  for (const [path, original] of originalEntries) {
    const current = currentEntries.get(path);
    assert.ok(current, `missing embedded file: ${path}`);
    assert.equal(current.mode, original.mode, `file mode stays unchanged: ${path}`);
    if (!allowed.has(path)) assert.deepEqual(current, original, `unlisted file stays byte-identical: ${path}`);
  }
  for (const path of allowed) assert.ok(originalEntries.has(path), `allowlisted original exists: ${path}`);
}

test('both marketplaces preserve Doctrine identity and list the embedded plugins', () => {
  const codex = JSON.parse(readFileSync(join(root, '.agents/plugins/marketplace.json'), 'utf8'));
  const claude = JSON.parse(readFileSync(join(root, '.claude-plugin/marketplace.json'), 'utf8'));
  assert.equal(codex.name, 'imperium-doctrine');
  assert.equal(codex.interface.displayName, 'Imperium Doctrine');
  assert.equal(claude.name, 'imperium-doctrine');
  assert.equal(claude.owner.name, 'Nicholas Bisset');
  assert.deepEqual(claude.plugins.map(({ name }) => name), ['doctrine', 'imperium-tools', 'imperium-cas']);
  assert.deepEqual(codex.plugins.map(({ name }) => name), ['doctrine', 'imperium-tools', 'imperium-cas']);
  for (const name of ['imperium-tools', 'imperium-cas']) {
    const codexEntry = codex.plugins.find((plugin) => plugin.name === name);
    const claudeEntry = claude.plugins.find((plugin) => plugin.name === name);
    assert.equal(codexEntry.source.path, `./plugins/${name}`);
    assert.equal(claudeEntry.source, `./plugins/${name}`);
  }
});

test('embedded plugins preserve the imported trees and pin only the 13-skill overlay', () => {
  for (const [name, originalTree] of originalTrees) {
    const plugin = join(root, 'plugins', name);
    const claude = JSON.parse(readFileSync(join(plugin, '.claude-plugin/plugin.json'), 'utf8'));
    const codex = JSON.parse(readFileSync(join(plugin, '.codex-plugin/plugin.json'), 'utf8'));
    assert.equal(claude.name, name);
    assert.equal(codex.name, name);
    assert.equal(claude.repository, source);
    assert.equal(claude.homepage, source);
    assert.equal(claude.license, 'SEE LICENSE IN LICENSE');
    assert.equal(codex.skills, './skills/');
    assert.ok(lstatSync(join(plugin, 'LICENSE')).isFile(), `${name} license is present`);

    const allowed = allowedSkillPaths.get(name);
    const originalOverrides = new Map(allowed.map((path) => [
      path,
      { mode: '100644', oid: originalSkillBlobs.get(name).get(path) },
    ]));
    assert.equal(treeObject(plugin, originalOverrides), originalTree, `${name} original Git tree reconstructs exactly`);

    const currentEntries = fileEntries(plugin);
    const originalEntries = new Map(currentEntries);
    for (const path of allowed) {
      const entry = originalEntries.get(path);
      assert.ok(entry, `original skill path is present: ${name}/${path}`);
      originalEntries.set(path, { mode: '100644', oid: originalSkillBlobs.get(name).get(path) });
    }
    assertOverlay(originalEntries, currentEntries, allowed);
    assert.equal(treeObject(plugin), expectedTrees.get(name), `${name} full post-overlay tree, file contents and modes are pinned`);
  }
});

test('overlay controls reject unlisted drift, missing skills, and mode changes', () => {
  for (const name of originalTrees.keys()) {
    const plugin = join(root, 'plugins', name);
    const allowed = allowedSkillPaths.get(name);
    const current = fileEntries(plugin);
    const original = new Map(current);
    for (const path of allowed) original.set(path, { mode: '100644', oid: originalSkillBlobs.get(name).get(path) });

    const unlistedDrift = new Map(current);
    const unlistedPath = [...unlistedDrift.keys()].find((path) => !allowed.includes(path));
    unlistedDrift.set(unlistedPath, { ...unlistedDrift.get(unlistedPath), oid: '0'.repeat(40) });
    assert.throws(() => assertOverlay(original, unlistedDrift, allowed), /unlisted file stays byte-identical/);

    const missingSkill = new Map(current);
    missingSkill.delete(allowed[0]);
    assert.throws(() => assertOverlay(original, missingSkill, allowed), /file paths stay identical/);

    const changedMode = new Map(current);
    const skill = allowed[0];
    changedMode.set(skill, { ...changedMode.get(skill), mode: '100755' });
    assert.throws(() => assertOverlay(original, changedMode, allowed), /file mode stays unchanged/);
  }
});
