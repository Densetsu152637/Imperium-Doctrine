#!/usr/bin/env node
// Doctrine's script mirror is pinned to the embedded tool source. Check it offline; do not edit copied files here.
//
//   node scripts/tools-sync.mjs                      check the base and extra locks and mirror (no network)
//   node scripts/tools-sync.mjs --verify             verify the mirror against embedded source (offline)
//   node scripts/tools-sync.mjs --version <x.y.z>    legacy migration: copy a release and rewrite the lock (network)
//   --root <dir>                                     the checkout to work on; by default the one holding this script
//
// Exit 0: passed or updated; 1: the copy, the lock or the source disagree, or the source cannot be read; 2: usage.
// CI also runs this file as it is on the base branch, so it imports nothing but Node.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPOSITORY = 'Densetsu152637/Imperium-Tools';
export const LOCK = 'scripts/imperium-tools.lock.json';
export const EXTRA_LOCK = 'scripts/imperium-tools-extra.lock.json';
const SCHEMA = 'imperium-tools-lock/1';
const EXTRA_SCHEMA = 'imperium-tools-extra-lock/1';
const REMOTE = `https://github.com/${REPOSITORY}.git`;
const SOURCE = 'plugins/imperium-tools/tools';
const DESTINATION = 'scripts';
const EMBEDDED_COMMIT = '62785f667a1e4ab78ea6ab6137896c13c8f43f8d';
const EMBEDDED_VERSION = '0.5.1';
/** What is copied, relative to `SOURCE` and `DESTINATION`. A directory is copied whole and may hold nothing else. */
const HISTORICAL_COPY = Object.freeze({
  files: Object.freeze(['plan.mjs', 'usage-report.mjs', 'changelog-assemble.mjs']),
  directories: Object.freeze(['plan', 'changelog-assemble']),
});
const EXPANDED_TOOLS = Object.freeze(['context', 'retire', 'fresh-base', 'merge-train', 'publish-check']);
const EXPANDED_COPY = Object.freeze({
  files: Object.freeze([...HISTORICAL_COPY.files, ...EXPANDED_TOOLS.map((name) => name + '.mjs'), 'find-program.mjs']),
  directories: Object.freeze([...HISTORICAL_COPY.directories, ...EXPANDED_TOOLS, 'lib']),
});
const EXTRA_COPY = Object.freeze({
  files: Object.freeze(['code-find.mjs', 'docs.mjs', 'merge-check.mjs']),
  directories: Object.freeze(['code-find', 'docs', 'merge-check', 'hw_trace']),
});
const EXTRA_FILE_COUNT = 47;
const EXTRA_ENTRY = 'hw-trace-readme-links/1';
const EXTRA_TRANSFORM_PATH = `${DESTINATION}/hw_trace/README.md`;
const UPSTREAM_COMMIT_URL = `https://github.com/${REPOSITORY}`;
const replacementsForCommit = (commit) => [
  ['../../../../.github/workflows/ci.yml', `${UPSTREAM_COMMIT_URL}/blob/${commit}/.github/workflows/ci.yml`],
  ['../../../../tests/hw_trace', `${UPSTREAM_COMMIT_URL}/tree/${commit}/tests/hw_trace`],
  ['../../../../docs/journeys/hardware-trace/compare.md', `${UPSTREAM_COMMIT_URL}/blob/${commit}/docs/journeys/hardware-trace/compare.md`],
];
const FIX = 'Update the mirror from the verified embedded source and lock together.';
const VERSION = /^\d+\.\d+\.\d+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const HASH = /^[0-9a-f]{64}$/;
const FILE_MODES = new Set(['100644', '100755']);

const ok = (value) => ({ ok: true, value });
const fail = (...error) => ({ ok: false, error });
const attempt = (label, run) => {
  try {
    return ok(run());
  } catch (error) {
    return fail(`${label}: ${String(error.stderr || error.message).trim()}`);
  }
};

/** SHA-256 with CRLF read as LF, so a checkout that converts line endings hashes like the source. */
export const hashOf = (bytes) =>
  createHash('sha256').update(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1').digest('hex');

// The tag version selects a layout defined here, so lock entries cannot grant paths.
const scopeForVersion = (version) => {
  if (typeof version !== 'string' || !VERSION.test(version)) return null;
  const [major, minor] = version.split('.').map(Number);
  return major > 0 || minor >= 3 ? EXPANDED_COPY : HISTORICAL_COPY;
};
const hasExtraTools = (version) => {
  if (typeof version !== 'string' || !VERSION.test(version)) return false;
  const [major, minor, patch] = version.split('.').map(Number);
  return major > 0 || minor > 5 || (minor === 5 && patch >= 1);
};

const isInDirectory = (path, name) => path.startsWith(`${DESTINATION}/${name}/`);

const isCopiedPath = (path, scope) =>
  !path.includes('\\') && !path.endsWith('/') && posix.normalize(path) === path &&
  (scope.files.some((name) => path === `${DESTINATION}/${name}`) ||
    scope.directories.some((name) => isInDirectory(path, name)));
const isExtraCopiedPath = (path) => isCopiedPath(path, EXTRA_COPY);

const missingRoots = (paths, scope) => [
  ...scope.files.filter((name) => !paths.includes(`${DESTINATION}/${name}`)),
  ...scope.directories.filter((name) => !paths.some((path) => isInDirectory(path, name))),
];

const sourceOf = (destination) => `${SOURCE}${destination.slice(DESTINATION.length)}`;

const entryErrors = ([path, entry], scope, lockPath, extra = false) => {
  const allowed = extra ? isExtraCopiedPath(path) : isCopiedPath(path, scope);
  if (!allowed) return [`${lockPath}: ${path} is not a copied path`];
  if (entry?.source !== sourceOf(path)) return [`${lockPath}: ${path} must have the source ${sourceOf(path)}`];
  if (!HASH.test(entry.sha256)) return [`${lockPath}: ${path} has no SHA-256`];
  if (!FILE_MODES.has(entry.mode)) return [`${lockPath}: ${path} has no supported source mode`];
  if (extra) {
    if (!HASH.test(entry.sourceSha256)) return [`${lockPath}: ${path} has no source SHA-256`];
    if (entry.transform === undefined && entry.sourceSha256 !== entry.sha256) {
      return [`${lockPath}: ${path} differs from its source without a declared transform`];
    }
    if (entry.transform !== undefined && (path !== EXTRA_TRANSFORM_PATH || entry.transform !== EXTRA_ENTRY)) {
      return [`${lockPath}: ${path} has an unsupported transform`];
    }
  }
  return [];
};

/**
 * Read the lock under `root` and validate it against the copied layout for its version.
 * Return the parsed lock on success or a failure Result with read or validation errors.
 */
export const readLock = (root) => {
  const read = attempt(LOCK, () => JSON.parse(readFileSync(join(root, LOCK), 'utf8')));
  if (!read.ok) return read;
  const lock = read.value;
  if (lock?.schema !== SCHEMA) return fail(`${LOCK}: schema must be ${SCHEMA}`);
  if (lock.repository !== REPOSITORY) return fail(`${LOCK}: repository must be ${REPOSITORY}`);
  const scope = scopeForVersion(lock.version);
  if (!scope || !COMMIT.test(lock.commit)) return fail(`${LOCK}: version or commit is malformed`);
  const files = lock.files ?? {};
  const mainPaths = Object.keys(files);
  const missing = missingRoots(mainPaths, scope)
    .map((name) => `${LOCK}: nothing is listed for ${DESTINATION}/${name}`);
  const mainErrors = Object.entries(files).flatMap((entry) => entryErrors(entry, scope, LOCK));
  const extraRead = attempt(EXTRA_LOCK, () => JSON.parse(readFileSync(join(root, EXTRA_LOCK), 'utf8')));
  if (!extraRead.ok) return extraRead;
  const extra = extraRead.value;
  if (extra?.schema !== EXTRA_SCHEMA) return fail(`${EXTRA_LOCK}: schema must be ${EXTRA_SCHEMA}`);
  if (extra.baseLock !== LOCK) return fail(`${EXTRA_LOCK}: baseLock must be ${LOCK}`);
  if (extra.repository !== lock.repository || extra.version !== lock.version || extra.commit !== lock.commit) {
    return fail(`${EXTRA_LOCK}: repository, version and commit must match ${LOCK}`);
  }
  const extraFiles = extra.files ?? {};
  const extraPaths = Object.keys(extraFiles);
  const extraScope = hasExtraTools(lock.version) ? EXTRA_COPY : { files: [], directories: [] };
  const missingExtra = missingRoots(extraPaths, extraScope)
    .map((name) => `${EXTRA_LOCK}: nothing is listed for ${DESTINATION}/${name}`);
  if (hasExtraTools(lock.version) && extraPaths.length !== EXTRA_FILE_COUNT) {
    missingExtra.push(`${EXTRA_LOCK}: expected ${EXTRA_FILE_COUNT} files for ${lock.version}, found ${extraPaths.length}`);
  }
  if (!hasExtraTools(lock.version) && extraPaths.length) missingExtra.push(`${EXTRA_LOCK}: no extra files are allowed for ${lock.version}`);
  const extraErrors = Object.entries(extraFiles).flatMap((entry) => entryErrors(entry, extraScope, EXTRA_LOCK, true));
  const duplicates = mainPaths.filter((path) => Object.hasOwn(extraFiles, path))
    .map((path) => `${EXTRA_LOCK}: ${path} is also listed in ${LOCK}`);
  const errors = [...missing, ...mainErrors, ...missingExtra, ...extraErrors, ...duplicates];
  return errors.length ? fail(...errors) : ok({ ...lock, files: { ...files, ...extraFiles }, baseLock: lock, extraLock: extra });
};

/** Every file under `directory`, and every empty folder as `name/`: a submodule that is not checked out is one. */
const filesUnder = (root, directory) => {
  if (!existsSync(join(root, directory))) return [];
  const entries = readdirSync(join(root, directory), { withFileTypes: true });
  return entries.length
    ? entries.flatMap((entry) =>
        entry.isDirectory() ? filesUnder(root, `${directory}/${entry.name}`) : [`${directory}/${entry.name}`])
    : [`${directory}/`];
};

const transformedBytes = (path, bytes, transform, commit) => {
  if (transform === undefined) return bytes;
  if (path !== EXTRA_TRANSFORM_PATH || transform !== EXTRA_ENTRY) throw new Error(`unsupported transform for ${path}`);
  if (!COMMIT.test(commit ?? '')) throw new Error(`missing locked source commit for ${path}`);
  let text = bytes.toString('utf8');
  for (const [source, destination] of replacementsForCommit(commit)) {
    if (text.split(source).length !== 2) throw new Error(`expected one ${source} link in ${path}`);
    text = text.replace(source, destination);
  }
  return Buffer.from(text, 'utf8');
};

/**
 * Check the copy under `root` against its lock without reading the release tag.
 * Return the lock on success or a failure Result for an invalid lock, mismatched file or extra file in a copied directory.
 */
export const checkCopy = (root) => {
  const lock = readLock(root);
  if (!lock.ok) return lock;
  const { files, version } = lock.value;
  const errors = Object.entries(files).flatMap(([path, { sha256, mode }]) => {
    const read = attempt(path, () => {
      const stat = lstatSync(join(root, path));
      if (!stat.isFile()) throw new Error('not a regular file');
      return { bytes: readFileSync(join(root, path)), executable: Boolean(stat.mode & 0o111) };
    });
    if (!read.ok) return [`${path}: missing. ${FIX}`];
    const fileMode = read.value.executable ? '100755' : '100644';
    if (fileMode !== mode) return [`${path}: mode differs from the lock. ${FIX}`];
    return hashOf(read.value.bytes) === sha256 ? [] : [`${path}: differs from the lock. ${FIX}`];
  });
  const directories = [
    ...scopeForVersion(version).directories,
    ...(hasExtraTools(version) ? EXTRA_COPY.directories : []),
  ];
  const extra = directories
    .flatMap((name) => filesUnder(root, `${DESTINATION}/${name}`))
    .filter((path) => !Object.hasOwn(files, path))
    .map((path) => `${path}: not in the lock. ${FIX}`);
  return errors.length + extra.length ? fail(...errors, ...extra) : lock;
};

/** Git sets GIT_DIR and others inside hooks, and they override `-C`: no call may see any of them. */
const gitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
const git = (directory, ...args) =>
  execFileSync('git', ['-C', directory, ...args], { env: gitEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

/** Fetch `main` and the release tag into a temporary bare repository, and hand `use` the tag's commit and files. */
const withRelease = (version, scope, remote, use) => {
  const directory = mkdtempSync(join(tmpdir(), 'tools-sync-'));
  try {
    const fetched = attempt(`cannot read v${version} of ${REPOSITORY}`, () => {
      git(directory, 'init', '--bare', '--quiet');
      git(directory, 'fetch', '--quiet', '--no-tags', remote,
        '+refs/heads/main:refs/heads/main', `+refs/tags/v${version}:refs/tags/v${version}`);
      return git(directory, 'rev-parse', '--verify', `refs/tags/v${version}^{commit}`).toString().trim();
    });
    if (!fetched.ok) return fetched;
    const commit = fetched.value;
    const onMain = attempt(`v${version} is not on main of ${REPOSITORY}`, () =>
      git(directory, 'merge-base', '--is-ancestor', commit, 'refs/heads/main'));
    if (!onMain.ok) return onMain;
    const release = attempt(`cannot read files for v${version}`, () => {
      const roots = [...scope.files, ...scope.directories].map((name) => `${SOURCE}/${name}`);
      const listed = git(directory, 'ls-tree', '-r', '-z', commit, '--', ...roots).toString().split('\0').filter(Boolean);
      const files = listed.map((line) => {
        const [meta, source] = line.split('\t');
        const [mode, , id] = meta.split(' ');
        if (!mode.startsWith('100')) throw new Error(`${source} is not a plain file`);
        const path = `${DESTINATION}${source.slice(SOURCE.length)}`;
        return { path, source, mode, bytes: git(directory, 'cat-file', 'blob', id) };
      });
      return { commit, files: files.sort((a, b) => (a.path < b.path ? -1 : 1)) };
    });
    if (!release.ok) return release;
    const paths = release.value.files.map(({ path }) => path);
    const missing = missingRoots(paths, scope).map((name) => `the release has no ${SOURCE}/${name}`);
    const outside = paths.filter((path) => !isCopiedPath(path, scope))
      .map((path) => `${path} is not a copied path`);
    if (missing.length || outside.length) return fail(...missing, ...outside);
    return attempt(`cannot copy v${version}`, () => use(release.value));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

const lockEntries = (files, extra = false, commit) => Object.fromEntries(files.map(({ path, source, bytes, mode = '100644' }) => {
  const entry = { source, mode, sha256: hashOf(bytes) };
  if (extra) {
    entry.sourceSha256 = entry.sha256;
    if (path === EXTRA_TRANSFORM_PATH) {
      entry.transform = EXTRA_ENTRY;
      entry.sha256 = hashOf(transformedBytes(path, bytes, EXTRA_ENTRY, commit));
    }
  }
  return [path, entry];
}));

/**
 * Check the copy under `root` and compare its lock with the tagged release on `remote`'s main branch.
 * Return the lock on success or a failure Result if either check fails.
 */
export const verifyCopy = (root) => {
  const local = checkCopy(root);
  if (!local.ok) return local;
  const lock = local.value;
  if (lock.version !== EMBEDDED_VERSION) return fail(`${LOCK}: version must be ${EMBEDDED_VERSION} for the embedded source`);
  if (lock.commit !== EMBEDDED_COMMIT) return fail(`${LOCK}: commit must be the verified embedded source ${EMBEDDED_COMMIT}`);
  const expectedPaths = Object.keys(lock.files).map(sourceOf);
  const sourceFiles = filesUnder(root, SOURCE).filter((path) => !path.endsWith('/'));
  const missing = expectedPaths.filter((path) => !sourceFiles.includes(path))
    .map((path) => `${path}: missing embedded source`);
  const extras = sourceFiles.filter((path) => !expectedPaths.includes(path))
    .map((path) => `${path}: embedded source is not in the mirror lock`);
  const differences = Object.entries(lock.files).flatMap(([path, entry]) => {
    const source = sourceOf(path);
    const read = attempt(source, () => {
      const stat = lstatSync(join(root, source));
      if (!stat.isFile()) throw new Error('not a regular file');
      return { bytes: readFileSync(join(root, source)), executable: Boolean(stat.mode & 0o111) };
    });
    if (!read.ok) return [`${source}: cannot read embedded source`];
    const mode = read.value.executable ? '100755' : '100644';
    if (mode !== entry.mode) return [`${source}: mode differs from the lock`];
    if (hashOf(read.value.bytes) !== (entry.sourceSha256 ?? entry.sha256)) return [`${source}: differs from its source digest`];
    const transformed = attempt(path, () => transformedBytes(path, read.value.bytes, entry.transform, lock.commit));
    if (!transformed.ok) return transformed.error;
    return hashOf(transformed.value) === entry.sha256 ? [] : [`${path}: differs from its mapped digest`];
  });
  return missing.length || extras.length || differences.length ? fail(...missing, ...extras, ...differences) : ok(lock);
};

/**
 * Copy `version` from `remote` into `root` and rewrite the lock after reading every required release root.
 * Return the new lock on success or a failure Result if the version, release or write fails.
 */
export const updateCopy = (root, version, { remote = REMOTE } = {}) => {
  const baseScope = scopeForVersion(version);
  if (!baseScope) return fail(`not a release version: ${version}`);
  const includeExtra = hasExtraTools(version);
  const scope = includeExtra
    ? { files: [...baseScope.files, ...EXTRA_COPY.files], directories: [...baseScope.directories, ...EXTRA_COPY.directories] }
    : baseScope;
  return withRelease(version, scope, remote, ({ commit, files }) => {
    const baseFiles = files.filter(({ path }) => isCopiedPath(path, baseScope));
    const extraFiles = includeExtra ? files.filter(({ path }) => isExtraCopiedPath(path)) : [];
    const lock = { schema: SCHEMA, repository: REPOSITORY, version, commit, files: lockEntries(baseFiles) };
    const extraLock = {
      schema: EXTRA_SCHEMA, baseLock: LOCK, repository: REPOSITORY, version, commit,
      files: lockEntries(extraFiles, true, commit),
    };
    [...baseScope.directories, ...EXTRA_COPY.directories]
      .forEach((name) => rmSync(join(root, DESTINATION, name), { recursive: true, force: true }));
    if (!includeExtra) EXTRA_COPY.files.forEach((name) => rmSync(join(root, DESTINATION, name), { force: true }));
    files.forEach(({ path, bytes }) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      const extra = isExtraCopiedPath(path);
      writeFileSync(join(root, path), extra ? transformedBytes(path, bytes, path === EXTRA_TRANSFORM_PATH ? EXTRA_ENTRY : undefined, commit) : bytes);
    });
    writeFileSync(join(root, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
    writeFileSync(join(root, EXTRA_LOCK), `${JSON.stringify(extraLock, null, 2)}\n`);
    return { ...lock, files: { ...lock.files, ...extraLock.files }, baseLock: lock, extraLock };
  });
};

const USAGE = 'usage: node scripts/tools-sync.mjs [--verify | --version <x.y.z>] [--root <dir>]';

const parseArgs = (argv) => {
  const options = { root: resolve(dirname(fileURLToPath(import.meta.url)), '..'), mode: 'check' };
  for (let index = 0; index < argv.length; index += 1) {
    const [flag, value] = [argv[index], argv[index + 1]];
    if (flag === '--verify' && options.mode === 'check') options.mode = 'verify';
    else if (flag === '--version' && options.mode === 'check' && value) {
      Object.assign(options, { mode: 'update', version: value });
      index += 1;
    } else if (flag === '--root' && value) {
      options.root = resolve(value);
      index += 1;
    } else return fail(USAGE);
  }
  return ok(options);
};

const MODES = {
  check: ({ root }) => checkCopy(root),
  verify: ({ root }) => verifyCopy(root),
  update: ({ root, version }) => updateCopy(root, version),
};

export const main = (argv) => {
  const options = parseArgs(argv);
  if (!options.ok) return { code: 2, out: options.error.join('\n') };
  const result = options.value.mode === 'verify'
    ? verifyCopy(options.value.root)
    : MODES[options.value.mode](options.value);
  if (!result.ok) return { code: 1, out: result.error.join('\n') };
  const { version, commit, files } = result.value;
  return { code: 0, out: `tools-sync ${options.value.mode}: ${Object.keys(files).length} files of ${REPOSITORY} v${version} (${commit})` };
};

/** Real paths on both sides, so that a start through a linked folder still runs. */
const startedDirectly = () => {
  const started = attempt('start', () => realpathSync(resolve(process.argv[1] ?? '')) === realpathSync(fileURLToPath(import.meta.url)));
  return Boolean(process.argv[1]) && started.ok && started.value;
};

if (startedDirectly()) {
  const { code, out } = main(process.argv.slice(2));
  process.stdout.write(`${out}\n`);
  process.exitCode = code;
}
