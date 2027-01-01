// The hosted runs' fetch of ast-grep, without a network.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ASSETS, install, VERSION } from '../../.github/fetch-ast-grep.mjs';
import { TESTED } from '../../plugins/imperium-tools/tools/code-find/engine.mjs';

const folderFor = (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'fetch ast-grep '));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

test('the fetched release is the tested one, for every hosted system', () => {
  assert.deepEqual(TESTED, [VERSION]);
  for (const system of ['linux-x64', 'darwin-arm64', 'win32-x64']) assert.match(ASSETS[system][1], /^[0-9a-f]{64}$/);
});

test('a download with another checksum is refused and nothing is written', async (t) => {
  const folder = folderFor(t);
  const extract = () => assert.fail('unpacked');
  await assert.rejects(install(folder, { system: 'linux-x64', read: async () => Buffer.from('not it'), extract }), /SHA-256 mismatch/);
  assert.deepEqual(readdirSync(folder), []);
  await assert.rejects(install(folder, { system: 'plan9-x64', read: async () => assert.fail('downloaded'), extract }), /hosted ast-grep is not enabled for plan9-x64/);
  assert.deepEqual(readdirSync(folder), []);
});

test('a download that fails or holds no program fails', async (t) => {
  const folder = folderFor(t);
  await assert.rejects(install(folder, { system: 'linux-x64', read: async () => Promise.reject(new Error('offline')) }), /offline/);
  const [name] = ASSETS['linux-x64'];
  const bytes = Buffer.from('archive');
  const assets = { ...ASSETS, 'linux-x64': [name, createHash('sha256').update(bytes).digest('hex')] };
  await assert.rejects(install(folder, { system: 'linux-x64', assets, read: async () => bytes, extract: () => {} }), /holds no ast-grep/);
  const program = await install(folder, { system: 'linux-x64', assets, read: async () => bytes, extract: (archive, to) => writeFileSync(join(to, 'ast-grep'), '') });
  assert.equal(program, join(folder, 'ast-grep'));
});
