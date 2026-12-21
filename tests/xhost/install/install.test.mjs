// The host installer: installs a built package locally, never overwrites without a backup, refuses paths outside the
// target and fails closed. Covers path traversal, symlinks, tampered packages and overwrite refusal.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../../../scripts/hosts/host-install.mjs';
import { BACKUP_DIR, InstallRefusal, MANIFEST_NAME, install, safeSegments } from '../../../scripts/hosts/lib/install.mjs';
import { LOCK_NAME, buildPackage, sha256 } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const root = process.cwd();
const { hosts } = loadRegistry();
let work;
let codex;
let claude;
let n = 0;

before(() => {
  work = mkdtempSync(join(tmpdir(), 'xhost-install-'));
  const out = join(work, 'dist');
  codex = buildPackage(hosts.find((h) => h.id === 'codex'), { root, out }).dir;
  claude = buildPackage(hosts.find((h) => h.id === 'claude-code'), { root, out }).dir;
});
after(() => rmSync(work, { recursive: true, force: true }));

const fresh = () => { const d = join(work, `t${n++}`); mkdirSync(d); return d; };
const tree = (dir, prefix = '') => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]));
const refused = (fn, re) => assert.throws(fn, (err) => err instanceof InstallRefusal && re.test(err.message), String(re));

/** A hand-made package whose lock lists `files` (path to content); content for odd paths is written where the lock points. */
function fakePack(files, extra = {}) {
  const dir = join(fresh(), 'pack');
  mkdirSync(dir);
  const hashes = {};
  for (const [rel, body] of Object.entries(files)) {
    const buf = Buffer.from(body);
    hashes[rel] = sha256(buf);
    if (!rel.includes('..') && !rel.includes('\\') && !rel.startsWith('/')) {
      mkdirSync(join(dir, rel, '..'), { recursive: true });
      writeFileSync(join(dir, rel), buf);
    }
  }
  writeFileSync(join(dir, LOCK_NAME), JSON.stringify({ schema: 'doctrine-pack/1', host: 'codex', status: 'unverified', files: hashes, ...extra }));
  return dir;
}

test('a clean install writes every packaged file plus the manifest', () => {
  const target = fresh();
  const r = install(codex, target);
  const lock = JSON.parse(readFileSync(join(codex, LOCK_NAME), 'utf8'));
  assert.equal(r.written.length, Object.keys(lock.files).length);
  for (const [rel, hash] of Object.entries(lock.files)) assert.equal(sha256(readFileSync(join(target, rel))), hash, rel);
  const manifest = JSON.parse(readFileSync(join(target, MANIFEST_NAME), 'utf8'));
  assert.equal(manifest.host, 'codex');
  assert.equal(existsSync(join(target, BACKUP_DIR)), false);
});

test('reinstalling the same package changes and backs up nothing', () => {
  const target = fresh();
  install(codex, target);
  const r = install(codex, target);
  assert.deepEqual(r.written, []);
  assert.deepEqual(r.backedUp, []);
  assert.equal(existsSync(join(target, BACKUP_DIR)), false);
});

test('an existing differing file is refused without overwrite and the target stays untouched', () => {
  const target = fresh();
  writeFileSync(join(target, 'AGENTS.md'), 'mine\n');
  refused(() => install(codex, target), /refusing to overwrite.*AGENTS\.md/);
  assert.deepEqual(tree(target), ['AGENTS.md']);
  assert.equal(readFileSync(join(target, 'AGENTS.md'), 'utf8'), 'mine\n');
});

test('overwrite backs the original up first, byte for byte', () => {
  const target = fresh();
  writeFileSync(join(target, 'AGENTS.md'), 'mine\n');
  const r = install(codex, target, { overwrite: true });
  assert.deepEqual(r.backedUp, ['AGENTS.md']);
  assert.ok(r.backupDir.startsWith(`${BACKUP_DIR}/`));
  assert.equal(readFileSync(join(target, r.backupDir, 'AGENTS.md'), 'utf8'), 'mine\n');
  assert.notEqual(readFileSync(join(target, 'AGENTS.md'), 'utf8'), 'mine\n');
  const again = install(codex, target, { overwrite: true });
  assert.deepEqual(again.backedUp, [], 'the installed file now matches, so nothing is overwritten');
});

test('two overwrites at the same instant keep separate backup directories', () => {
  const target = fresh();
  const now = () => new Date('2026-01-01T00:00:00Z');
  writeFileSync(join(target, 'AGENTS.md'), 'one\n');
  const a = install(codex, target, { overwrite: true, now });
  writeFileSync(join(target, 'AGENTS.md'), 'two\n');
  const b = install(codex, target, { overwrite: true, now });
  assert.notEqual(a.backupDir, b.backupDir);
  assert.equal(readFileSync(join(target, a.backupDir, 'AGENTS.md'), 'utf8'), 'one\n');
  assert.equal(readFileSync(join(target, b.backupDir, 'AGENTS.md'), 'utf8'), 'two\n');
});

test('dry run reports the plan and writes nothing', () => {
  const target = fresh();
  const r = install(codex, target, { dryRun: true });
  assert.ok(r.written.length > 100);
  assert.deepEqual(tree(target), []);
});

test('path traversal, absolute and odd paths in a lock are refused', () => {
  for (const bad of ['../escape.txt', 'a/../../escape.txt', '/etc/passwd', 'C:/escape.txt', 'a\\b.txt', 'a//b.txt', './a.txt', `${BACKUP_DIR}/x`, MANIFEST_NAME, 'a\0b']) {
    refused(() => safeSegments(bad), /unsafe path|reserved path/);
  }
  for (const bad of ['a/x:stream', 'a:b/c.txt', '.Doctrine-Backup/x', '.DOCTRINE-BACKUP/x']) refused(() => safeSegments(bad), /unsafe path|reserved path/);
  refused(() => safeSegments('.DOCTRINE-INSTALL.json'), /reserved path/);
  const target = fresh();
  const outside = join(target, '..', 'escape.txt');
  const dir = fakePack({ 'ok.txt': 'ok', '../escape.txt': 'bad' });
  writeFileSync(join(dir, '..', 'escape.txt'), 'bad');
  refused(() => install(dir, target), /package does not match|unsafe path/);
  assert.equal(existsSync(outside), false);
  assert.deepEqual(tree(target), []);
});

test('a path that is safe in the lock but reaches outside through a symlink is refused', (t) => {
  const target = fresh();
  const elsewhere = fresh();
  try { symlinkSync(elsewhere, join(target, 'skills'), 'junction'); } catch { t.skip('symlinks are not permitted here'); return; }
  const dir = fakePack({ 'skills/x.txt': 'x' });
  refused(() => install(dir, target), /symlink/);
  assert.deepEqual(tree(elsewhere), []);
});

test('a symlink or directory at a destination is refused', (t) => {
  const target = fresh();
  mkdirSync(join(target, 'dirdest'));
  refused(() => install(fakePack({ dirdest: 'x' }), target), /not a regular file/);
  const real = join(target, 'real.txt');
  writeFileSync(real, 'real');
  try { symlinkSync(real, join(target, 'link.txt'), 'file'); } catch { t.skip('symlinks are not permitted here'); return; }
  refused(() => install(fakePack({ 'link.txt': 'x' }), target, { overwrite: true }), /symlink|not a regular file/);
  assert.equal(readFileSync(real, 'utf8'), 'real');
});

test('a tampered, extended or lock-less package is refused before anything is written', () => {
  const target = fresh();
  const dir = fakePack({ 'a.txt': 'a' });
  writeFileSync(join(dir, 'a.txt'), 'changed');
  refused(() => install(dir, target), /hash differs/);
  const extra = fakePack({ 'a.txt': 'a' });
  writeFileSync(join(extra, 'b.txt'), 'unlisted');
  refused(() => install(extra, target), /not in the lock/);
  const bare = join(fresh(), 'pack');
  mkdirSync(bare);
  refused(() => install(bare, target), /missing/);
  assert.deepEqual(tree(target), []);
});

test('a malformed lock is refused', () => {
  const dir = fakePack({ 'a.txt': 'a' }, { schema: 'something-else/9' });
  refused(() => install(dir, fresh()), /not a doctrine-pack\/1 lock/);
});

test('the Claude Code package, a wrong host and a missing target are refused', () => {
  refused(() => install(claude, fresh()), /installs as a plugin/);
  refused(() => install(codex, fresh(), { host: 'antigravity' }), /not antigravity/);
  refused(() => install(codex, join(work, 'does-not-exist')), /target directory not found/);
  refused(() => install(join(work, 'no-pack'), fresh()), /package directory not found/);
});

test('the command line fails closed with exit codes', () => {
  const target = fresh();
  assert.equal(run([]).code, 2);
  assert.equal(run(['--pack', codex]).code, 2);
  const ok = run(['--pack', codex, '--target', target, '--host', 'codex']);
  assert.equal(ok.code, 0, ok.out);
  writeFileSync(join(target, 'AGENTS.md'), 'mine\n');
  const no = run(['--pack', codex, '--target', target]);
  assert.equal(no.code, 1);
  assert.match(no.out, /^error: refusing to overwrite/);
  assert.equal(run(['--pack', join(work, 'nope'), '--target', target]).code, 1);
  const yes = run(['--pack', codex, '--target', target, '--overwrite']);
  assert.equal(yes.code, 0);
  assert.match(yes.out, /backups: \.doctrine-backup\//);
});
