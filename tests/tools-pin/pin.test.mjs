// The pinned copy of the tools: offline checks against its lock and embedded source.
import '../sandbox-home.mjs';
import '../quiet-git.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRA_LOCK, LOCK, checkCopy, hashOf, main, updateCopy, verifyCopy } from '../../scripts/tools-sync.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lock = JSON.parse(readFileSync(join(root, LOCK), 'utf8'));
const extraLock = JSON.parse(readFileSync(join(root, EXTRA_LOCK), 'utf8'));
const pinnedFiles = { ...lock.files, ...extraLock.files };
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
const editExtraLock = (dir, change) => {
  const value = JSON.parse(read(dir, EXTRA_LOCK));
  change(value);
  put(dir, EXTRA_LOCK, JSON.stringify(value));
};

const sandbox = (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'tools-pin-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checkout = join(directory, 'checkout');
  const source = join(directory, 'source');
  mkdirSync(source);
  git(source, 'init', '--quiet', '--initial-branch=main');
  return { checkout, source, options: { remote: source } };
};

const commitRelease = (source, versions) => {
  git(source, 'add', '.');
  git(source, 'commit', '--quiet', '-m', 'release');
  versions.forEach((version) => git(source, 'tag', `v${version}`));
};

/** A checkout holding the real copy, and a repository that released those files as this version. */
const fixture = (t) => {
  const { checkout, source, options } = sandbox(t);
  put(checkout, LOCK, read(root, LOCK));
  put(checkout, EXTRA_LOCK, read(root, EXTRA_LOCK));
  mkdirSync(dirname(join(checkout, 'plugins/imperium-tools/tools')), { recursive: true });
  cpSync(join(root, 'plugins/imperium-tools/tools'), join(checkout, 'plugins/imperium-tools/tools'), { recursive: true });
  for (const [path, entry] of Object.entries(pinnedFiles)) {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    cpSync(join(root, path), join(checkout, path));
    put(source, entry.source, read(root, entry.source).replaceAll('\r\n', '\n'));
  }
  commitRelease(source, [lock.version]);
  return { checkout, source, options };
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
  const { checkout, options } = fixture(t);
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

test('tools-pin: the explicit migration update writes a release and removes what it no longer holds', (t) => {
  const { checkout, options } = fixture(t);
  put(checkout, 'scripts/plan/stale.mjs', '');
  put(checkout, PLAN, 'edited\n');
  const updated = updateCopy(checkout, lock.version, options);
  assert.equal(updated.ok, true);
  assert.equal(Object.keys(updated.value.extraLock.files).length, 47);
  assert.equal(checkCopy(checkout).ok, true);
  assert.equal(updateCopy(checkout, 'latest', options).ok, false);
  assert.equal(main(['--verify', '--version']).code, 2);
});

test('tools-pin: post-0.5.1 updates pin README permalinks to the fetched tag commit', (t) => {
  const { checkout, source, options } = fixture(t);
  git(source, 'tag', 'v0.6.0');
  const updated = updateCopy(checkout, '0.6.0', options);
  assert.equal(updated.ok, true, updated.error?.join('\n'));
  const commit = updated.value.commit;
  const extra = JSON.parse(read(checkout, EXTRA_LOCK));
  assert.equal(extra.commit, commit);
  const readme = read(checkout, 'scripts/hw_trace/README.md');
  assert.ok(readme.includes(`/blob/${commit}/.github/workflows/ci.yml`));
  assert.ok(readme.includes(`/tree/${commit}/tests/hw_trace`));
  assert.ok(readme.includes(`/blob/${commit}/docs/journeys/hardware-trace/compare.md`));
  assert.doesNotMatch(readme, /\/62785f667a1e4ab78ea6ab6137896c13c8f43f8d\//);
  assert.equal(checkCopy(checkout).ok, true);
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

const RELEASE_ROOT = 'plugins/imperium-tools/tools';
const HISTORICAL_FILES = [
  'plan.mjs', 'usage-report.mjs', 'changelog-assemble.mjs', 'plan/graph.mjs', 'changelog-assemble/cli.mjs',
];
const BASE_EXPANSION_FILES = [
  'context.mjs', 'context/capture.mjs', 'retire.mjs', 'retire/retire.mjs', 'fresh-base.mjs', 'fresh-base/cli.mjs',
  'merge-train.mjs', 'merge-train/cli.mjs', 'publish-check.mjs', 'publish-check/cli.mjs',
  'find-program.mjs', 'lib/helpers.mjs', 'lib/other.mjs',
];
const taggedFixture = (t, versions, paths) => {
  const fixture = sandbox(t);
  paths.forEach((path) => put(fixture.source, `${RELEASE_ROOT}/${path}`, `// ${path}\n`));
  commitRelease(fixture.source, versions);
  return fixture;
};

test('tools-pin: a historical release neither copies nor accepts locked entries from the expanded scope', (t) => {
  const { checkout, options } = taggedFixture(t, ['0.2.0'], [...HISTORICAL_FILES, ...BASE_EXPANSION_FILES]);
  const oldPath = 'scripts/retire/custom.mjs';
  put(checkout, oldPath, 'local script\n');
  const updated = updateCopy(checkout, '0.2.0', options);
  assert.equal(updated.ok, true, updated.error?.join('\n'));
  assert.deepEqual(Object.keys(updated.value.files).sort(), HISTORICAL_FILES.map((path) => `scripts/${path}`).sort());
  assert.equal(read(checkout, oldPath), 'local script\n');
  assert.equal(checkCopy(checkout).ok, true);

  editLock(checkout, (value) => {
    value.files[oldPath] = {
      source: `${RELEASE_ROOT}/retire/custom.mjs`,
      sha256: hashOf(Buffer.from('local script\n')),
    };
  });
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/retire\/custom\.mjs is not a copied path/);
});

test('tools-pin: expanded releases copy all required roots and reject extra files within those directories', (t) => {
  const paths = [...HISTORICAL_FILES, ...BASE_EXPANSION_FILES];
  const { checkout, options } = taggedFixture(t, ['0.3.0', '0.4.0', '0.5.0'], [...paths, 'unrelated/other.mjs']);
  const stale = 'scripts/lib/stale.mjs';
  put(checkout, stale, '// stale\n');
  const updated = updateCopy(checkout, '0.3.0', options);
  assert.equal(updated.ok, true, updated.error?.join('\n'));
  assert.equal(Object.keys(updated.value.extraLock.files).length, 0);
  assert.deepEqual(Object.keys(updated.value.files).sort(), paths.map((path) => `scripts/${path}`).sort());
  assert.equal(checkCopy(checkout).ok, true);
  assert.throws(() => read(checkout, stale), { code: 'ENOENT' });
  for (const version of ['0.4.0', '0.5.0']) {
    editLock(checkout, (value) => { value.version = version; });
    editExtraLock(checkout, (value) => { value.version = version; });
    assert.equal(checkCopy(checkout).ok, true);
  }

  put(checkout, stale, '// extra\n');
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/lib\/stale\.mjs: not in the lock/);
});

test('tools-pin: an expanded lock cannot drop roots, widen the scope, or mix release layouts', (t) => {
  const { checkout, options, source } = taggedFixture(t, ['0.2.0'], HISTORICAL_FILES);
  BASE_EXPANSION_FILES.forEach((path) => put(source, `${RELEASE_ROOT}/${path}`, `// ${path}\n`));
  commitRelease(source, ['0.3.0']);
  const updated = updateCopy(checkout, '0.3.0', options);
  assert.equal(updated.ok, true, updated.error?.join('\n'));
  const original = read(checkout, LOCK);

  editLock(checkout, (value) => {
    delete value.files['scripts/find-program.mjs'];
    delete value.files['scripts/retire/retire.mjs'];
    value.files['scripts/retire-extra/item.mjs'] = updated.value.files['scripts/retire.mjs'];
    value.files['scripts/lib/helpers.mjs'].source = `${RELEASE_ROOT}/lib/other.mjs`;
  });
  const errors = errorsOf(checkCopy(checkout));
  assert.match(errors, /nothing is listed for scripts\/find-program\.mjs/);
  assert.match(errors, /nothing is listed for scripts\/retire$/m);
  assert.match(errors, /scripts\/retire-extra\/item\.mjs is not a copied path/);
  assert.match(errors, /scripts\/lib\/helpers\.mjs must have the source/);
  put(checkout, LOCK, original);

  editLock(checkout, (value) => { value.version = '0.2.0'; });
  editExtraLock(checkout, (value) => { value.version = '0.2.0'; });
  assert.match(errorsOf(checkCopy(checkout)), /scripts\/find-program\.mjs is not a copied path/);
  editLock(checkout, (value) => { BASE_EXPANSION_FILES.forEach((path) => delete value.files[`scripts/${path}`]); });
  assert.equal(checkCopy(checkout).ok, true);
  assert.equal(verifyCopy(checkout).ok, false);
});

test('tools-pin: the tag check catches an omitted file even when its directory still has a locked file', (t) => {
  const { checkout } = fixture(t);
  const dropped = 'scripts/lib/helpers.mjs';
  rmSync(join(checkout, dropped));
  editLock(checkout, (value) => { delete value.files[dropped]; });
  assert.equal(checkCopy(checkout).ok, true);
  assert.match(errorsOf(verifyCopy(checkout)), /plugins\/imperium-tools\/tools\/lib\/helpers\.mjs: embedded source is not in the mirror lock/);
});

test('tools-pin: an incomplete expanded tag leaves the checkout and lock untouched', (t) => {
  const missing = ['find-program.mjs', 'context/capture.mjs'];
  const paths = [...HISTORICAL_FILES, ...BASE_EXPANSION_FILES].filter((path) => !missing.includes(path));
  const { checkout, options } = taggedFixture(t, ['0.3.0'], paths);
  put(checkout, LOCK, read(root, LOCK));
  put(checkout, 'scripts/context/stale.mjs', '// local file\n');
  put(checkout, PLAN, '// local entry point\n');
  const before = snapshot(checkout);

  const errors = errorsOf(updateCopy(checkout, '0.3.0', options));
  assert.match(errors, /the release has no .*\/find-program\.mjs/);
  assert.match(errors, /the release has no .*\/context$/m);
  assert.deepEqual(snapshot(checkout), before);
});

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
