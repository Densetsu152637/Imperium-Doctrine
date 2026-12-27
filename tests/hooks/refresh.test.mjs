import '../sandbox-home.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { refresh, installedDoctrine, optionEnv, PLUGIN_KEY } from '../../scripts/refresh.mjs';

const repo = resolve(fileURLToPath(new URL('../..', import.meta.url)));

function fakeConfig({ installPath = repo, version = '9.9.9', options = {} } = {}) {
  const config = mkdtempSync(join(tmpdir(), 'doctrine-refresh-'));
  mkdirSync(join(config, 'plugins'), { recursive: true });
  writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [PLUGIN_KEY]: [{ scope: 'user', installPath, version }] } }));
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ pluginConfigs: { [PLUGIN_KEY]: { options } } }));
  return config;
}

describe('refresh', () => {
  test('finds the installed plugin and its options', () => {
    const config = fakeConfig({ options: { workflowDir: repo, personality: 'none' } });
    assert.deepEqual(installedDoctrine(config), { installPath: repo, version: '9.9.9' });
    assert.equal(optionEnv(config).CLAUDE_PLUGIN_OPTION_WORKFLOWDIR, repo);
  });

  const withMarketplace = (config, type) => {
    const folder = mkdtempSync(join(tmpdir(), 'd-market-'));
    mkdirSync(join(folder, '.claude-plugin'), { recursive: true });
    writeFileSync(join(folder, '.claude-plugin', 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'doctrine', source: './' }] }));
    writeFileSync(join(folder, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'doctrine', version: '10.0.0' }));
    writeFileSync(join(config, 'plugins', 'known_marketplaces.json'), JSON.stringify({ 'imperium-doctrine': { source: { source: type, path: folder } } }));
    return folder;
  };

  test('reads the folder of a directory marketplace, also when the cached copy is gone', () => {
    for (const installPath of [repo, join(tmpdir(), 'doctrine-cache-that-is-gone')]) {
      const config = fakeConfig({ installPath });
      const folder = withMarketplace(config, 'directory');
      assert.deepEqual(installedDoctrine(config), { installPath: resolve(folder), version: '10.0.0' });
    }
  });

  test('keeps the installed copy for any other marketplace', () => {
    const config = fakeConfig();
    withMarketplace(config, 'github');
    assert.deepEqual(installedDoctrine(config), { installPath: repo, version: '9.9.9' });
  });

  test('prints the newest install\'s workflow with a superseding header', async () => {
    const config = fakeConfig({ options: { workflowDir: repo } });
    const data = mkdtempSync(join(tmpdir(), 'doctrine-refresh-data-'));
    const out = await refresh('s-refresh', { CLAUDE_CONFIG_DIR: config, CLAUDE_PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: '/old/doctrine/0.0.1' });
    assert.match(out, /^Doctrine refreshed to 9\.9\.9 from /);
    assert.match(out, /supersedes every earlier Doctrine/);
    assert.match(out, /Intake is reset/);
    assert.match(out, /This session started with \/old\/doctrine\/0\.0\.1\./);
    assert.match(out, /Agent Instructions: Root/);
  });

  test('picks the project install for its folder, then the highest user version', () => {
    const config = mkdtempSync(join(tmpdir(), 'doctrine-refresh-pick-'));
    mkdirSync(join(config, 'plugins'), { recursive: true });
    const old = mkdtempSync(join(tmpdir(), 'd-old-'));
    const newer = mkdtempSync(join(tmpdir(), 'd-new-'));
    const proj = mkdtempSync(join(tmpdir(), 'd-proj-'));
    const projDir = mkdtempSync(join(tmpdir(), 'd-projdir-'));
    writeFileSync(join(config, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { [PLUGIN_KEY]: [
      { scope: 'user', installPath: old, version: '0.5.0' },
      { scope: 'project', installPath: proj, version: '0.4.0', projectPath: projDir },
      { scope: 'user', installPath: newer, version: '0.10.0' },
      { scope: 'user', installPath: join(tmpdir(), 'missing-doctrine'), version: '9.0.0' },
    ] } }));
    assert.equal(installedDoctrine(config, tmpdir()).installPath, newer);
    assert.equal(installedDoctrine(config, projDir).installPath, proj);
  });

  test('resets intake for the session and says so; says so without a session id', async () => {
    const config = fakeConfig({ options: { workflowDir: repo } });
    const marker = join(config, 'plugins', 'data', 'doctrine-imperium-doctrine', 'state', 's-intake', 'intake-done');
    mkdirSync(join(marker, '..'), { recursive: true });
    writeFileSync(marker, '');
    const out = await refresh('s-intake', { CLAUDE_CONFIG_DIR: config });
    assert.match(out, /Intake is reset/);
    assert.equal(existsSync(marker), false);
    assert.match(await refresh('${CLAUDE_SESSION_ID}', { CLAUDE_CONFIG_DIR: config }), /Intake was not reset \(no session id\)/);
  });

  test('a loader that fails is reported, not thrown', async () => {
    const broken = mkdtempSync(join(tmpdir(), 'd-broken-'));
    const config = fakeConfig({ installPath: broken });
    assert.match(await refresh('s', { CLAUDE_CONFIG_DIR: config }), /failed .*Nothing loaded/);
  });

  test('says so when no plugin is installed', async () => {
    const config = mkdtempSync(join(tmpdir(), 'doctrine-refresh-empty-'));
    const out = await refresh('s', { CLAUDE_CONFIG_DIR: config });
    assert.match(out, /no installed doctrine@imperium-doctrine found/);
  });
});
