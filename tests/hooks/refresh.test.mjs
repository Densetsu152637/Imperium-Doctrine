import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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

  test('says so when no plugin is installed', async () => {
    const config = mkdtempSync(join(tmpdir(), 'doctrine-refresh-empty-'));
    const out = await refresh('s', { CLAUDE_CONFIG_DIR: config });
    assert.match(out, /no installed doctrine@imperium-doctrine found/);
  });
});
