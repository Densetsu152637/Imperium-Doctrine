import '../../sandbox-home.mjs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildPackage, verifyLock } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const optedIn = process.env.DOCTRINE_VALIDATE_CODEX === '1';
const executable = process.platform === 'win32' ? 'codex.exe' : 'codex';

function checked(command, args, options) {
  const result = spawnSync(command, args, options);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

// Run only the native installation steps. Do not start a model, grant hook trust or modify the real profile.
test('Codex native marketplace registration and installation', {
  skip: optedIn ? false : 'unverified (set DOCTRINE_VALIDATE_CODEX=1 to opt in)',
}, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'doctrine validator '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const home = join(cwd, '.codex');
  mkdirSync(home);
  const env = { ...process.env, CODEX_HOME: home, HOME: cwd, USERPROFILE: cwd,
    XDG_CONFIG_HOME: join(cwd, 'config'), XDG_CACHE_HOME: join(cwd, 'cache') };
  const options = { cwd, env, timeout: 60000, encoding: 'utf8' };
  const probe = spawnSync(executable, ['--version'], options);
  if (probe.error?.code === 'ENOENT') return t.skip('unverified (Codex CLI unavailable)');
  assert.ifError(probe.error);
  assert.equal(probe.status, 0, probe.stderr);
  t.diagnostic(probe.stdout.trim());

  const host = loadRegistry().hosts.find(h => h.id === 'codex');
  const { dir } = buildPackage(host, { root: process.cwd(), out: join(cwd, 'packs') });
  const market = join(cwd, 'market');
  const prepare = resolve('scripts/hosts/codex-marketplace.mjs');
  const result = checked(process.execPath, [prepare, '--pack', dir, '--market', market, '--apply'], options);
  const { version } = JSON.parse(result);
  checked(executable, ['plugin', 'marketplace', 'add', market], options);
  checked(executable, ['plugin', 'add', 'doctrine@imperium-local'], options);
  const config = readFileSync(join(home, 'config.toml'), 'utf8');
  assert.match(config, /^\[plugins\."doctrine@imperium-local"\]\s+enabled\s*=\s*true\s*$/m);
  const cache = join(home, 'plugins/cache/imperium-local/doctrine', version);
  assert.deepEqual(verifyLock(cache), []);
  assert.deepEqual(readFileSync(join(cache, 'generated.lock')), readFileSync(join(dir, 'generated.lock')));
});
