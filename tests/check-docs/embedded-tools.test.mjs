import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const source = 'https://github.com/Densetsu152637/Imperium-Tools';
const expectedTrees = new Map([
  ['imperium-tools', 'f6c4987993a6fe98e67f13460aa5df4c92fe78b9'],
  ['imperium-cas', '83a2372753c9bd9dc71e43dd248ee133523997ee'],
]);

const gitObject = (type, data) => createHash('sha1')
  .update(`${type} ${data.length}\0`, 'utf8')
  .update(data)
  .digest('hex');

function treeObject(directory) {
  const entries = readdirSync(directory, { withFileTypes: true }).map((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return { name: entry.name, directory: true, mode: '40000', oid: treeObject(path) };
    const stats = lstatSync(path);
    assert.ok(stats.isFile(), `unexpected non-file in plugin tree: ${path}`);
    const mode = (stats.mode & 0o111) === 0 ? '100644' : '100755';
    return { name: entry.name, directory: false, mode, oid: gitObject('blob', readFileSync(path)) };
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

test('embedded host manifests retain upstream identity, entrypoints and complete trees', () => {
  for (const [name, expectedTree] of expectedTrees) {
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
    assert.equal(treeObject(plugin), expectedTree, `${name} file inventory, contents and modes match Imperium-Tools f28cd9786568`);
  }
});
