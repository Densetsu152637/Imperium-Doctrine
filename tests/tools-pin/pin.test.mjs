// The pinned copy of the tools: the offline check, and the online check against a local stand-in for Imperium-Tools.
import '../quiet-git.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPIED, LOCK, checkCopy, hashOf, main, updateCopy, verifyCopy } from '../../scripts/tools-sync.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lock = JSON.parse(readFileSync(join(root, LOCK), 'utf8'));
const PLAN = 'scripts/plan.mjs';

const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
  '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' }).trim();
const put = (dir, path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');
const editLock = (dir, change) => {
  const value = JSON.parse(read(dir, LOCK));
  change(value);
  put(dir, LOCK, JSON.stringify(value));
};

/** A checkout holding the real copy, and a repository that released those files as this version. */
const fixture = (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tools-pin-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checkout = join(directory, 'checkout');
  const source = join(directory, 'source');
  mkdirSync(source);
  git(source, 'init', '--quiet', '--initial-branch=main');
  put(checkout, LOCK, read(root, LOCK));
  for (const [path, entry] of Object.entries(lock.files)) {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    cpSync(join(root, path), join(checkout, path));
    put(source, entry.source, read(root, path).replaceAll('\r\n', '\n'));
  }
  git(source, 'add', '.');
  git(source, 'commit', '--quiet', '-m', 'release');
  git(source, 'tag', `v${lock.version}`);
  editLock(checkout, (value) => { value.commit = git(source, 'rev-parse', 'HEAD'); });
  return { checkout, source, options: { remote: source } };
};

const errorsOf = (result) => {
  assert.equal(result.ok, false);
  return result.error.join('\n');
};

test('tools-pin: the committed copy matches its lock', () => {
  assert.deepEqual(checkCopy(root).error, undefined);
  assert.deepEqual(Object.keys(COPIED), ['files', 'directories']);
});

test('tools-pin: both checks pass for an unchanged copy, also with Windows line endings', (t) => {
  const { checkout, options } = fixture(t);
  put(checkout, PLAN, read(checkout, PLAN).replaceAll('\r\n', '\n').replaceAll('\n', '\r\n'));
  assert.equal(checkCopy(checkout).ok, true);
  assert.equal(verifyCopy(checkout, options).ok, true);
});

test('tools-pin: a changed byte, a deleted file and an added file fail the offline check', (t) => {
  const { checkout } = fixture(t);
  const original = read(checkout, PLAN);
  put(checkout, PLAN, `${original} `);
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/plan\.mjs: differs from the lock/);
  put(checkout, PLAN, original);
  rmSync(join(checkout, 'scripts/plan/graph.mjs'));
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/plan\/graph\.mjs: missing/);
  put(checkout, 'scripts/plan/graph.mjs', read(root, 'scripts/plan/graph.mjs'));
  put(checkout, 'scripts/plan/view/added.mjs', '');
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/plan\/view\/added\.mjs: not in the lock/);
  assert.equal(main(['--root', checkout]).code, 1);
});

test('tools-pin: a lock that drops an entry file or names another repository fails', (t) => {
  const { checkout, options } = fixture(t);
  editLock(checkout, (value) => { delete value.files[PLAN]; });
  assert.match(errorsOf(checkCopy(checkout)), /nothing is listed for scripts\/plan\.mjs/);
  put(checkout, LOCK, read(root, LOCK));
  editLock(checkout, (value) => { value.repository = 'example-owner/other'; });
  assert.match(errorsOf(verifyCopy(checkout, options)), /repository must be/);
});

test('tools-pin: a file changed together with its hash fails the online check', (t) => {
  const { checkout, options } = fixture(t);
  const changed = `${read(checkout, PLAN)}// local edit\n`;
  put(checkout, PLAN, changed);
  editLock(checkout, (value) => { value.files[PLAN].sha256 = hashOf(Buffer.from(changed)); });
  assert.equal(checkCopy(checkout).ok, true);
  assert.match(errorsOf(verifyCopy(checkout, options)), /scripts\/plan\.mjs: differs from v/);
});

test('tools-pin: the online check fails closed', (t) => {
  const { checkout, source, options } = fixture(t);
  assert.match(errorsOf(verifyCopy(checkout, { remote: join(source, 'absent') })), /cannot read/);
  git(source, 'checkout', '--quiet', '--orphan', 'side');
  git(source, 'commit', '--quiet', '-m', 'not on main');
  git(source, 'tag', '--force', `v${lock.version}`);
  assert.match(errorsOf(verifyCopy(checkout, options)), /not on main/);
  git(source, 'tag', '--delete', `v${lock.version}`);
  assert.match(errorsOf(verifyCopy(checkout, options)), /cannot read/);
});

test('tools-pin: an update writes the release and removes what it no longer holds', (t) => {
  const { checkout, options } = fixture(t);
  put(checkout, 'scripts/plan/stale.mjs', '');
  put(checkout, PLAN, 'edited\n');
  assert.equal(updateCopy(checkout, lock.version, options).ok, true);
  assert.equal(verifyCopy(checkout, options).ok, true);
  assert.equal(updateCopy(checkout, 'latest', options).ok, false);
  assert.equal(main(['--verify', '--version']).code, 2);
});

test('tools-pin: an empty folder in a copied path fails, as an absent submodule would leave one', (t) => {
  const { checkout } = fixture(t);
  mkdirSync(join(checkout, 'scripts/plan/view/vendored'));
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/plan\/view\/vendored\/: not in the lock/);
});

/** Every file under a folder, its Git folder included, with its hash. */
const snapshot = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort()
  .map((path) => path + ' ' + createHash('sha256').update(readFileSync(path)).digest('hex'));

test('tools-pin: GIT_DIR and its companions, as inside a hook, do not reach another repository', (t) => {
  const { checkout, options } = fixture(t);
  const other = join(checkout, '..', 'other');
  mkdirSync(other);
  git(other, 'init', '--quiet', '--initial-branch=main');
  put(other, 'kept.txt', 'kept\n');
  git(other, 'add', '.');
  git(other, 'commit', '--quiet', '-m', 'kept');
  const before = snapshot(other);
  const inherited = { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, '.git', 'index') };
  const saved = Object.fromEntries(Object.keys(inherited).map((name) => [name, process.env[name]]));
  Object.assign(process.env, inherited);
  try {
    assert.equal(verifyCopy(checkout, options).error, undefined);
    assert.equal(updateCopy(checkout, lock.version, options).error, undefined);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  assert.deepEqual(snapshot(other), before);
});

test('tools-pin: started through a linked folder, a broken copy still fails', (t) => {
  const { checkout } = fixture(t);
  const linked = join(checkout, '..', 'linked');
  symlinkSync(join(root, 'scripts'), linked, 'junction');
  put(checkout, PLAN, 'edited\n');
  const result = spawnSync(process.execPath, [join(linked, 'tools-sync.mjs'), '--root', checkout], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /differs from the lock/);
});
