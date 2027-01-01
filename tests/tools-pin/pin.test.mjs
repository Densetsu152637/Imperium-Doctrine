// The pinned copy of the tools: offline checks against its lock and embedded source.
import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRA_LOCK, LOCK, checkCopy, hashOf, main, verifyCopy } from '../../scripts/tools-sync.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lock = JSON.parse(readFileSync(join(root, LOCK), 'utf8'));
const extraLock = JSON.parse(readFileSync(join(root, EXTRA_LOCK), 'utf8'));
const pinnedFiles = { ...lock.files, ...extraLock.files };
const PLAN = 'scripts/plan.mjs';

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
const editExtraLock = (dir, change) => {
  const value = JSON.parse(read(dir, EXTRA_LOCK));
  change(value);
  put(dir, EXTRA_LOCK, JSON.stringify(value));
};

const fixture = (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tools-pin-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checkout = join(directory, 'checkout');
  put(checkout, LOCK, read(root, LOCK));
  put(checkout, EXTRA_LOCK, read(root, EXTRA_LOCK));
  mkdirSync(dirname(join(checkout, 'plugins/imperium-tools/tools')), { recursive: true });
  cpSync(join(root, 'plugins/imperium-tools/tools'), join(checkout, 'plugins/imperium-tools/tools'), { recursive: true });
  for (const [path, entry] of Object.entries(pinnedFiles)) {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    cpSync(join(root, path), join(checkout, path));
  }
  return { checkout };
};

const errorsOf = (result) => {
  assert.equal(result.ok, false);
  return result.error.join('\n');
};

test('tools-pin: the committed copy matches its lock', () => {
  assert.equal(Object.keys(lock.files).length, 116);
  assert.equal(Object.keys(extraLock.files).length, 47);
  assert.equal(Object.keys(pinnedFiles).length, 163);
  assert.equal(lock.version, '0.5.1');
  assert.equal(lock.commit, '62785f667a1e4ab78ea6ab6137896c13c8f43f8d');
  assert.equal(extraLock.commit, lock.commit);
  assert.deepEqual(checkCopy(root).error, undefined);
});

test('tools-pin: offline checks pass for an unchanged copy, also with Windows line endings', (t) => {
  const { checkout } = fixture(t);
  put(checkout, PLAN, read(checkout, PLAN).replaceAll('\r\n', '\n').replaceAll('\n', '\r\n'));
  assert.equal(checkCopy(checkout).ok, true);
  assert.equal(verifyCopy(checkout).ok, true);
  assert.equal(main(['--verify', '--root', checkout]).code, 0);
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
  const { checkout } = fixture(t);
  editLock(checkout, (value) => { delete value.files[PLAN]; });
  assert.match(errorsOf(checkCopy(checkout)), /nothing is listed for scripts\/plan\.mjs/);
  put(checkout, LOCK, read(root, LOCK));
  editLock(checkout, (value) => { value.repository = 'example-owner/other'; });
  assert.match(errorsOf(verifyCopy(checkout)), /repository must be/);
});

test('tools-pin: a file changed together with its hash fails the embedded-source check', (t) => {
  const { checkout } = fixture(t);
  const changed = `${read(checkout, PLAN)}// local edit\n`;
  put(checkout, PLAN, changed);
  editLock(checkout, (value) => { value.files[PLAN].sha256 = hashOf(Buffer.from(changed)); });
  assert.equal(checkCopy(checkout).ok, true);
  assert.match(errorsOf(verifyCopy(checkout)), /plugins\/imperium-tools\/tools\/plan\.mjs: differs from its source digest/);
});

test('tools-pin: offline verification rejects a wrong embedded commit, missing source and extra source', (t) => {
  const { checkout } = fixture(t);
  editLock(checkout, (value) => { value.version = '0.4.0'; });
  editExtraLock(checkout, (value) => { value.version = '0.4.0'; value.files = {}; });
  assert.match(errorsOf(verifyCopy(checkout)), /version must be 0\.5\.1/);
  put(checkout, LOCK, read(root, LOCK));
  put(checkout, EXTRA_LOCK, read(root, EXTRA_LOCK));
  editLock(checkout, (value) => { value.commit = 'a'.repeat(40); });
  editExtraLock(checkout, (value) => { value.commit = 'a'.repeat(40); });
  assert.match(errorsOf(verifyCopy(checkout)), /commit must be the verified embedded source/);
  put(checkout, LOCK, read(root, LOCK));
  put(checkout, EXTRA_LOCK, read(root, EXTRA_LOCK));
  rmSync(join(checkout, 'plugins/imperium-tools/tools/plan.mjs'));
  assert.match(errorsOf(verifyCopy(checkout)), /plan\.mjs: missing embedded source/);
  put(checkout, 'plugins/imperium-tools/tools/plan.mjs', read(root, 'plugins/imperium-tools/tools/plan.mjs'));
  put(checkout, 'plugins/imperium-tools/tools/plan/extra.mjs', '// extra\n');
  assert.match(errorsOf(verifyCopy(checkout)), /plan\/extra\.mjs: embedded source is not in the mirror lock/);
});

test('tools-pin: offline checks reject a destination mode that differs from the lock', (t) => {
  const { checkout } = fixture(t);
  editLock(checkout, (value) => { value.files[PLAN].mode = '100755'; });
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/plan\.mjs: mode differs from the lock/);
});

test('tools-pin: the extra lock rejects missing, duplicate and cross-pin entries', (t) => {
  const { checkout } = fixture(t);
  editExtraLock(checkout, (value) => { delete value.files['scripts/code-find.mjs']; });
  assert.match(errorsOf(checkCopy(checkout)), /nothing is listed for scripts\/code-find\.mjs/);

  put(checkout, EXTRA_LOCK, read(root, EXTRA_LOCK));
  editExtraLock(checkout, (value) => { value.files[PLAN] = lock.files[PLAN]; });
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/plan\.mjs is also listed in scripts\/imperium-tools\.lock\.json/);

  put(checkout, EXTRA_LOCK, read(root, EXTRA_LOCK));
  editExtraLock(checkout, (value) => { value.commit = 'a'.repeat(40); });
  assert.match(errorsOf(checkCopy(checkout)), /repository, version and commit must match/);
});

test('tools-pin: the hw_trace README transform is exact, identified and digest-pinned', (t) => {
  const { checkout } = fixture(t);
  const path = 'scripts/hw_trace/README.md';
  const entry = extraLock.files[path];
  const source = read(checkout, entry.source);
  const mapped = read(checkout, path);
  let expected = source;
  for (const [from, to] of [
    ['../../../../.github/workflows/ci.yml', 'https://github.com/Densetsu152637/Imperium-Tools/blob/62785f667a1e4ab78ea6ab6137896c13c8f43f8d/.github/workflows/ci.yml'],
    ['../../../../tests/hw_trace', 'https://github.com/Densetsu152637/Imperium-Tools/tree/62785f667a1e4ab78ea6ab6137896c13c8f43f8d/tests/hw_trace'],
    ['../../../../docs/journeys/hardware-trace/compare.md', 'https://github.com/Densetsu152637/Imperium-Tools/blob/62785f667a1e4ab78ea6ab6137896c13c8f43f8d/docs/journeys/hardware-trace/compare.md'],
  ]) expected = expected.replace(from, to);
  assert.equal(mapped, expected);
  assert.equal(verifyCopy(checkout).ok, true);

  editExtraLock(checkout, (value) => { value.files[path].transform = 'hw-trace-readme-links/2'; });
  assert.match(errorsOf(checkCopy(checkout)), /has an unsupported transform/);

  put(checkout, EXTRA_LOCK, read(root, EXTRA_LOCK));
  put(checkout, path, mapped.replace('/tree/62785f667a1e4ab78ea6ab6137896c13c8f43f8d/tests/hw_trace', '/tree/62785f667a1e4ab78ea6ab6137896c13c8f43f8d/tests/other'));
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/hw_trace\/README\.md: differs from the lock/);
});

test('tools-pin: hw_trace stays a directory-only Python tool and requires its module entry point', (t) => {
  const { checkout } = fixture(t);
  const entry = 'scripts/hw_trace/__main__.py';
  assert.equal(Object.hasOwn(lock.files, entry), false);
  assert.ok(Object.hasOwn(extraLock.files, entry));
  assert.equal(Object.hasOwn(lock.files, 'scripts/hw_trace.mjs'), false);
  assert.equal(existsSync(join(checkout, 'scripts/hw_trace.mjs')), false);
  rmSync(join(checkout, 'scripts/hw_trace/__main__.py'));
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/hw_trace\/__main__\.py: missing/);
});

test('tools-pin: the retired release refresh option is rejected without changing the checkout', (t) => {
  const { checkout } = fixture(t);
  const before = Object.keys(pinnedFiles).map((path) => [path, read(checkout, path)]);
  assert.equal(main(['--version', lock.version, '--root', checkout]).code, 2);
  assert.equal(main(['--version']).code, 2);
  assert.deepEqual(Object.keys(pinnedFiles).map((path) => [path, read(checkout, path)]), before);
  assert.equal(main(['--verify', '--root', checkout]).code, 0);
});

test('tools-pin: an empty folder in a copied path fails, as an absent submodule would leave one', (t) => {
  const { checkout } = fixture(t);
  mkdirSync(join(checkout, 'scripts/plan/view/vendored'));
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/plan\/view\/vendored\/: not in the lock/);
});

test('tools-pin: embedded-source verification catches an omitted file even when its directory has another locked file', (t) => {
  const { checkout } = fixture(t);
  const dropped = 'scripts/lib/helpers.mjs';
  rmSync(join(checkout, dropped));
  editLock(checkout, (value) => { delete value.files[dropped]; });
  assert.equal(checkCopy(checkout).ok, true);
  assert.match(errorsOf(verifyCopy(checkout)), /plugins\/imperium-tools\/tools\/lib\/helpers\.mjs: embedded source is not in the mirror lock/);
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
