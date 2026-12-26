import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { run } from '../../../scripts/hosts/codex-marketplace.mjs';
import { buildPackage, packaged, sha256 } from '../../../scripts/hosts/lib/pack.mjs';
import { DEFAULT_ROOT, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

function write(path, contents) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

async function apply(args) {
  const { code, out } = await run([...args, '--apply']);
  assert.equal(code, 0, out);
  return JSON.parse(out);
}

function skillFiles(directory, pattern) {
  return existsSync(directory) ? packaged(directory).filter((path) => pattern.test(path)).toSorted() : [];
}

test('a disposable Codex profile exposes the intended skill sources and restores its original file candidates', async (t) => {
  const work = mkdtempSync(join(realpathSync(tmpdir()), 'doctrine-profile-evidence-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const home = join(work, 'profile');
  const market = join(work, 'market');
  const host = loadRegistry(DEFAULT_ROOT).hosts.find(({ id }) => id === 'codex');
  const { dir, lock } = buildPackage(host, { root: DEFAULT_ROOT, out: join(work, 'source') });
  const { version } = await apply(['--pack', dir, '--market', market]);

  const legacy = join(home, '.codex/doctrine');
  const legacyLink = legacy.replaceAll('\\', '/');
  const stub = '.agents/skills/coding/SKILL.md';
  const template = readFileSync(join(dir, stub), 'utf8');
  const loader = join(home, '.codex/AGENTS.md');
  const original = `Read [Doctrine AGENTS.md](${legacyLink}/AGENTS.md).\n`;
  write(loader, original);
  cpSync(join(dir, 'AGENTS.md'), join(legacy, 'AGENTS.md'));
  cpSync(join(dir, 'skills/coding'), join(legacy, 'skills/coding'), { recursive: true });
  write(join(legacy, stub), template);
  write(join(legacy, '.doctrine-install.json'), JSON.stringify({
    schema: 'doctrine-install/1', host: 'codex', files: { [stub]: sha256(template) },
  }));

  const standalone = join(home, '.agents/skills');
  write(join(standalone, 'doctrine-coding/SKILL.md'), template.replace('](../../../skills/', `](${legacyLink}/skills/`));
  write(join(standalone, 'personal/SKILL.md'), '# Personal skill\n');
  write(join(standalone, 'notes/README.md'), '# Not a skill entry\n');
  const config = join(home, '.codex/config.toml');
  write(config, '# Fixture settings\n');
  const cache = join(home, '.codex/plugins/cache/imperium-local/doctrine', version);

  // These are filesystem candidates for the fixture, not reports from Codex.
  const snapshot = () => ({
    standalone: skillFiles(standalone, /^[^/]+\/SKILL\.md$/),
    plugin: skillFiles(cache, /^skills\/[^/]+\/SKILL\.md$/),
  });
  const before = snapshot();
  assert.deepEqual(before, {
    standalone: ['doctrine-coding/SKILL.md', 'personal/SKILL.md'],
    plugin: [],
  });

  // Stage the registration and cache that the existing installer requires.
  renameSync(config, join(work, 'original-config.toml'));
  write(config, '[plugins."doctrine@imperium-local"]\nenabled = true\n');
  cpSync(join(market, 'plugins/codex'), cache, { recursive: true });
  const { backup } = await apply(['--home', home, '--market', market]);
  const pluginPaths = Object.keys(lock.files).filter((path) => /^skills\/[^/]+\/SKILL\.md$/.test(path)).toSorted();
  assert.ok(pluginPaths.includes('skills/coding/SKILL.md'));
  const after = snapshot();
  assert.deepEqual(after, { standalone: ['personal/SKILL.md'], plugin: pluginPaths });
  const target = readFileSync(loader, 'utf8').match(/\[Doctrine AGENTS\.md\]\(([^)]+)\)/)?.[1];
  assert.equal(target, join(market, 'plugins/codex/AGENTS.md').replaceAll('\\', '/'));
  assert.equal(existsSync(target), true);

  const undo = ['--home', home, '--rollback', backup];
  assert.equal((await run(undo)).code, 0);
  assert.deepEqual(snapshot(), after);
  await apply(undo);

  // The rollback command restores files but does not undo native registration.
  assert.deepEqual(snapshot(), { standalone: before.standalone, plugin: pluginPaths });
  renameSync(cache, join(work, 'retired-cache'));
  renameSync(join(work, 'original-config.toml'), config);
  assert.deepEqual(snapshot(), before);
  assert.equal(readFileSync(loader, 'utf8'), original);
  assert.equal(readFileSync(config, 'utf8'), '# Fixture settings\n');
});
