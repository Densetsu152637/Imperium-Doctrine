// One short check per copied command; their behaviour is tested in Imperium-Tools.
import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { version } = JSON.parse(readFileSync(join(root, 'scripts/imperium-tools.lock.json'), 'utf8'));
const run = (script, ...args) => spawnSync(process.execPath, [join(root, 'scripts', script), ...args], { cwd: root, encoding: 'utf8' });

test('tools-pin: plan.mjs answers with the pinned version', () => {
  const result = run('plan.mjs', '--version');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), version);
});

test('tools-pin: usage-report.mjs loads and reports its usage', () => {
  const result = run('usage-report.mjs');
  assert.equal(result.status, 2, result.stderr);
});

test('tools-pin: changelog-assemble.mjs reads the fragments of this checkout', () => {
  const result = run('changelog-assemble.mjs', '--version', '0.0.0', '--dry-run');
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('tools-pin: the pin guide names the pinned version and every copied entry point', () => {
  const guide = readFileSync(join(root, 'scripts/tools-sync/README.md'), 'utf8');
  const sentence = guide.split('\n').find((line) => line.startsWith('The current `'));
  assert.ok(sentence?.startsWith(`The current \`${version}\` pin covers`), sentence);
  const { files: baseFiles } = JSON.parse(readFileSync(join(root, 'scripts/imperium-tools.lock.json'), 'utf8'));
  const { files: extraFiles } = JSON.parse(readFileSync(join(root, 'scripts/imperium-tools-extra.lock.json'), 'utf8'));
  const files = { ...baseFiles, ...extraFiles };
  const covered = sentence.split('Pins below')[0];
  const roots = new Set(Object.keys(files).map((path) => path.split('/')[1].replace(/\.mjs$/, '')));
  for (const name of roots) assert.ok(covered.includes(name), `the guide does not name ${name}`);
});
