// The host installer: installs a built package locally, never overwrites without a backup, refuses paths outside the
// target and fails closed. Covers path traversal, symlinks, tampered packages and overwrite refusal.
import '../../sandbox-home.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, fstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as build } from '../../../scripts/hosts/host-build.mjs';
import { run } from '../../../scripts/hosts/host-install.mjs';
import { BACKUP_DIR, InstallRefusal, MANIFEST_NAME, install, safeSegments, verifyInstall } from '../../../scripts/hosts/lib/install.mjs';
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

test('CLI preview separates prior ownership from candidate writes without changing either tree', () => {
  const prior = fakePack({ 'missing.txt': 'old', 'edited.txt': 'old', 'nested/kept.txt': 'old' });
  const candidate = fakePack({ 'edited.txt': 'new', 'nested/kept.txt': 'new', 'new.txt': 'new' });
  const target = fresh();
  install(prior, target);
  rmSync(join(target, 'missing.txt'));
  writeFileSync(join(target, 'edited.txt'), 'local edit');
  writeFileSync(join(target, 'notes.txt'), 'mine');
  writeFileSync(join(target, 'nested', 'notes.txt'), 'mine too');
  mkdirSync(join(target, 'unrelated'));
  writeFileSync(join(target, 'unrelated', 'private.txt'), 'outside the inventory');
  const snapshot = (dir) => tree(dir).sort().map((path) => [path, sha256(readFileSync(join(dir, path)))]);
  const before = [snapshot(candidate), snapshot(target)];
  const args = ['--pack', candidate, '--target', target, '--dry-run'];
  assert.equal(run(args).code, 1, 'the existing overwrite refusal still applies in dry run');
  const preview = run([...args, '--overwrite']);
  assert.equal(preview.code, 0, preview.out);
  const [summary, inventory] = preview.out.trimEnd().split('\n');
  assert.equal(summary, 'dry run: codex: 3 written, 0 unchanged, 2 backed up');
  assert.equal(inventory, 'install inventory: {"status":"known","missing":["missing.txt"],"modified":["edited.txt"],"unchanged":["nested/kept.txt"],"unowned":["nested/notes.txt","notes.txt"],"truncated":false}');
  assert.deepEqual([snapshot(candidate), snapshot(target)], before);
  assert.equal(existsSync(join(target, BACKUP_DIR)), false);
});

test('CLI preview scans each physical parent once and preserves its spelling', () => {
  const prior = fakePack({ 'Docs/old.txt': 'old' });
  const candidate = fakePack({ 'docs/new.txt': 'new' });
  const target = fresh();
  install(prior, target);
  writeFileSync(join(target, 'Docs', 'notes.txt'), 'unowned');
  const caseSensitive = !existsSync(join(target, 'docs'));
  if (caseSensitive) {
    mkdirSync(join(target, 'docs'));
    writeFileSync(join(target, 'docs', 'old.txt'), 'distinct unowned file');
  }

  const preview = run(['--pack', candidate, '--target', target, '--dry-run']);
  assert.equal(preview.code, 0, preview.out);
  const inventory = JSON.parse(preview.out.split('\n')[1].slice('install inventory: '.length));
  assert.deepEqual(inventory.unchanged, ['Docs/old.txt']);
  assert.deepEqual(inventory.unowned, caseSensitive ? ['Docs/notes.txt', 'docs/old.txt'] : ['Docs/notes.txt']);
});

test('CLI preview protects a managed alias even when the resolver preserves input spelling', (t) => {
  const prior = fakePack({ 'Docs/old.txt': 'old' });
  const candidate = fakePack({ 'Docs/new.txt': 'new' });
  const target = fresh();
  install(prior, target);
  const manifestPath = join(target, MANIFEST_NAME);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const alias = join(target, 'Docs', 'OLD.txt');
  const actual = join(target, 'Docs', 'old.txt');
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, files: { 'Docs/OLD.txt': manifest.files['Docs/old.txt'] } }));
  writeFileSync(join(target, 'Docs', 'notes.txt'), 'unowned');

  const stat = fs.lstatSync;
  const open = fs.openSync;
  const realpath = fs.realpathSync.native;
  const mocks = [
    t.mock.method(fs, 'lstatSync', (path, ...args) => stat(path === alias ? actual : path, ...args)),
    t.mock.method(fs, 'openSync', (path, ...args) => open(path === alias ? actual : path, ...args)),
    t.mock.method(fs.realpathSync, 'native', (path, ...args) => path === alias ? alias : realpath(path, ...args)),
  ];
  syncBuiltinESMExports();
  let preview;
  try {
    preview = run(['--pack', candidate, '--target', target, '--dry-run']);
  } finally {
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
  }

  assert.equal(preview.code, 0, preview.out);
  const inventory = JSON.parse(preview.out.split('\n')[1].slice('install inventory: '.length));
  assert.deepEqual(inventory.unchanged, ['Docs/OLD.txt']);
  assert.deepEqual(inventory.unowned, ['Docs/notes.txt']);
});

test('CLI preview hashes retired files with bounded reads across chunk boundaries', (t) => {
  const body = Buffer.alloc(140 * 1024, 0x61);
  const prior = fakePack({ 'edited.txt': body, 'kept.txt': body });
  const candidate = fakePack({ 'new.txt': 'new' });
  const target = fresh();
  install(prior, target);
  const edited = Buffer.from(body);
  edited[edited.length - 1] = 0x62;
  writeFileSync(join(target, 'edited.txt'), edited);
  const identities = ['edited.txt', 'kept.txt'].map((path) => statSync(join(target, path), { bigint: true }));
  const sizes = [];
  const originalRead = fs.readSync;
  const read = t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
    if (identities.some(({ dev, ino }) => {
      const stat = fstatSync(fd, { bigint: true });
      return stat.dev === dev && stat.ino === ino;
    })) sizes.push({ buffer: buffer.length, length });
    return originalRead(fd, buffer, offset, length, position);
  });
  syncBuiltinESMExports();

  let preview;
  try {
    preview = run(['--pack', candidate, '--target', target, '--dry-run']);
  } finally {
    read.mock.restore();
    syncBuiltinESMExports();
  }

  assert.equal(preview.code, 0, preview.out);
  const inventory = JSON.parse(preview.out.split('\n')[1].slice('install inventory: '.length));
  assert.deepEqual(inventory.modified, ['edited.txt']);
  assert.deepEqual(inventory.unchanged, ['kept.txt']);
  assert.ok(sizes.length >= 6, 'both files must be read across multiple chunks');
  for (const { buffer, length } of sizes) {
    assert.ok(buffer <= 64 * 1024 && length <= 64 * 1024, 'the hashing path must use bounded reads and buffers');
  }
});

test('CLI preview reports ownership as unknown without a prior manifest', () => {
  const pack = fakePack({ 'new.txt': 'new' });
  const target = fresh();
  writeFileSync(join(target, 'notes.txt'), 'mine');
  assert.deepEqual(run(['--pack', pack, '--target', target, '--dry-run']), {
    code: 0,
    out: 'dry run: codex: 1 written, 0 unchanged, 0 backed up\ninstall inventory: {"status":"unknown"}\n',
  });
  assert.deepEqual(tree(target), ['notes.txt']);
});

test('CLI preview refuses malformed and out-of-scope prior manifests without writes', () => {
  const pack = fakePack({ 'new.txt': 'new' });
  const target = fresh();
  const args = ['--pack', pack, '--target', target, '--dry-run', '--overwrite'];
  const manifest = join(target, MANIFEST_NAME);
  const bad = [
    ['{invalid', /valid JSON manifest/],
    [JSON.stringify({ schema: 'doctrine-install/1', host: 'generic', files: {} }), /invalid install manifest/],
    [JSON.stringify({ schema: 'doctrine-install/1', host: 'codex', files: [] }), /invalid install manifest/],
    [JSON.stringify({ schema: 'doctrine-install/1', host: 'codex', files: { '../outside': '0'.repeat(64) } }), /unsafe path/],
    [JSON.stringify({ schema: 'doctrine-install/1', host: 'codex', files: { 'missing.txt': 'bad' } }), /invalid hash/],
  ];
  for (const [body, diagnostic] of bad) {
    writeFileSync(manifest, body);
    const preview = run(args);
    assert.equal(preview.code, 1, preview.out);
    assert.match(preview.out, diagnostic);
    assert.equal(readFileSync(manifest, 'utf8'), body);
    assert.deepEqual(tree(target), [MANIFEST_NAME]);
  }
});

test('CLI preview refuses a retired managed path through a symlink', (t) => {
  const candidate = fakePack({ 'new.txt': 'new' });
  const target = fresh();
  const elsewhere = fresh();
  const protectedFile = join(elsewhere, 'file.txt');
  writeFileSync(protectedFile, 'leave alone');
  try { symlinkSync(elsewhere, join(target, 'former'), 'junction'); } catch { t.skip('symlinks are not permitted here'); return; }
  const body = JSON.stringify({ schema: 'doctrine-install/1', host: 'codex', files: { 'former/file.txt': '0'.repeat(64) } });
  const manifest = join(target, MANIFEST_NAME);
  writeFileSync(manifest, body);
  const preview = run(['--pack', candidate, '--target', target, '--dry-run']);
  assert.equal(preview.code, 1, preview.out);
  assert.match(preview.out, /installed file passes through a symlink/);
  assert.equal(readFileSync(protectedFile, 'utf8'), 'leave alone');
  assert.equal(readFileSync(manifest, 'utf8'), body);
  assert.equal(existsSync(join(target, 'new.txt')), false);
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

test('the Claude Code package, a wrong host and a missing package are refused', () => {
  refused(() => install(claude, fresh()), /installs as a plugin/);
  refused(() => install(codex, fresh(), { host: 'antigravity' }), /not antigravity/);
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

test('a missing target directory is created, with its missing parents, after the same checks', () => {
  const target = join(fresh(), 'a', 'b', 'project');
  const dry = install(codex, target, { dryRun: true });
  assert.equal(existsSync(target), false, 'a dry run creates nothing');
  assert.ok(dry.written.length > 100);
  const r = install(codex, target);
  assert.ok(r.written.length > 100);
  assert.ok(existsSync(join(target, '.codex/agents/doctrine-critic.toml')));
  assert.ok(existsSync(join(target, MANIFEST_NAME)));
});

test('a missing target below a file, or a target that is a file, is refused and nothing is created', () => {
  const parent = fresh();
  writeFileSync(join(parent, 'afile'), 'x');
  refused(() => install(codex, join(parent, 'afile', 'sub')), /not a directory/);
  refused(() => install(codex, join(parent, 'afile')), /not a directory/);
  assert.deepEqual(tree(parent), ['afile']);
});

test('a missing target below a symlink to nowhere is refused', (t) => {
  const parent = fresh();
  try { symlinkSync(join(parent, 'nowhere'), join(parent, 'dangling'), 'junction'); } catch { t.skip('symlinks are not permitted here'); return; }
  refused(() => install(codex, join(parent, 'dangling')), /not a directory/);
});

test('a file where a folder should be refuses before the first write and leaves nothing written', () => {
  const target = fresh();
  writeFileSync(join(target, 'skills'), 'i am a file, not a folder');
  const dir = fakePack({ 'a.txt': 'a', 'skills/x.txt': 'x', 'z.txt': 'z' });
  refused(() => install(dir, target, { overwrite: true }), /ancestor that is not a directory/);
  assert.deepEqual(tree(target), ['skills']);
  assert.equal(readFileSync(join(target, 'skills'), 'utf8'), 'i am a file, not a folder');
  refused(() => install(dir, target, { dryRun: true }), /ancestor that is not a directory/);
});

test('a file named like the backup directory refuses an overwrite before anything is written', () => {
  const target = fresh();
  writeFileSync(join(target, 'a.txt'), 'mine');
  writeFileSync(join(target, BACKUP_DIR), 'a file');
  refused(() => install(fakePack({ 'a.txt': 'a', 'b.txt': 'b' }), target, { overwrite: true }), /not a directory/);
  assert.deepEqual(tree(target).sort(), [BACKUP_DIR, 'a.txt']);
  assert.equal(readFileSync(join(target, 'a.txt'), 'utf8'), 'mine');
});

test('an installed target verifies through its manifest, and a changed or missing file is reported', () => {
  const target = fresh();
  install(codex, target);
  assert.deepEqual(verifyInstall(target), []);
  assert.equal(build(['--verify', target]).code, 0);
  assert.match(build(['--verify', target]).out, /\.doctrine-install\.json/);
  writeFileSync(join(target, 'extra-user-file.txt'), 'not the installer\'s');
  assert.deepEqual(verifyInstall(target), [], 'files the manifest does not list are ignored');
  writeFileSync(join(target, 'AGENTS.md'), 'changed\n');
  rmSync(join(target, '.codex/agents/doctrine-critic.toml'));
  const problems = verifyInstall(target);
  assert.ok(problems.includes('AGENTS.md: hash differs from the manifest'), problems.join('; '));
  assert.ok(problems.includes('.codex/agents/doctrine-critic.toml: listed in the manifest but missing'));
  assert.equal(build(['--verify', target]).code, 1);
});

test('verifying a directory with neither a lock nor a manifest, or a hostile manifest, fails closed', () => {
  const empty = fresh();
  assert.equal(build(['--verify', empty]).code, 1);
  assert.deepEqual(verifyInstall(empty), [`${MANIFEST_NAME}: missing`]);
  const bad = fresh();
  writeFileSync(join(bad, MANIFEST_NAME), JSON.stringify({ schema: 'doctrine-install/1', files: { '../outside.txt': 'x'.repeat(64), 'ok.txt': 'y'.repeat(64) } }));
  const problems = verifyInstall(bad);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /unsafe path/);
  writeFileSync(join(bad, MANIFEST_NAME), 'not json');
  assert.match(verifyInstall(bad)[0], /not valid JSON/);
});
