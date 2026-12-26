import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withoutGitLocation } from '../../../scripts/hooks/lib/hook-io.mjs';

const procedure = readFileSync(new URL('../../../skills/ci-and-hardware/SKILL.md', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n').split('## Scoped formatting\n')[1].split('\n## ')[0];
const example = JSON.parse(procedure.match(/\x60\x60\x60json\n([\s\S]+?)\n\x60\x60\x60/)[1]);
const command = procedure.match(/^git (update-ref .+)$/m)[1].split(' ');
const ref = 'refs/heads/fixture';

function fixtureDirectory(context) {
  const cwd = mkdtempSync(join(tmpdir(), 'doctrine-format-'));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function git(cwd, env, args, input) {
  return spawnSync('git', args, { cwd, env, input, encoding: 'utf8' });
}

function fixture(context, inheritedEnv = process.env) {
  const cwd = fixtureDirectory(context);
  const ambient = Object.entries(withoutGitLocation(inheritedEnv));
  const env = {
    ...Object.fromEntries(ambient.filter(([name]) => !/^GIT_CONFIG(?:_|$)/i.test(name))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(cwd, 'empty.gitconfig'), LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'Docs Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Docs Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const run = (args, input) => git(cwd, env, args, input);
  const read = (args, input) => {
    const result = run(args, input);
    assert.equal(result.status, 0, result.error ?? result.stderr);
    return result.stdout;
  };

  read(['init', '--bare', '--quiet', '--template=']);
  const original = commitFixture(read, example.original);
  read(['update-ref', ref, original]);
  return { cwd, env, run, read, original };
}

function commitFixture(read, settings, parents = []) {
  const files = [[example.path, settings], [example.siblingPath, example.sibling]];
  const entries = files.map(([path, bytes]) => {
    const blob = read(['hash-object', '-w', '--stdin'], bytes).trim();
    return `100644 blob ${blob}\t${path}\n`;
  });
  const tree = read(['mktree'], entries.join('')).trim();
  return read(['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', 'Fixture snapshot']).trim();
}

const current = (read) => read(['rev-parse', ref]).trim();
const readFile = (read, revision, path) => read(['show', `${revision}:${path}`]);
const format = (bytes) => `${JSON.stringify(JSON.parse(bytes), null, 2)}\n`;
const updateArgs = (original, candidate) =>
  command.map((part) => ({ '<original>': original, '<candidate>': candidate })[part] ?? part);

function candidateFor({ read, original }) {
  const candidate = commitFixture(read, format(readFile(read, original, example.path)), [original]);
  const diffArgs = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames'];
  assert.equal(read([...diffArgs, '--name-only', original, candidate]).trim(), example.path);
  const diff = read([...diffArgs, original, candidate]);
  assert.ok(diff.includes(`-${example.original.trimEnd()}\n`));
  assert.ok(diff.includes('+  "limit": 3\n'));
  return candidate;
}

test('scoped formatting publishes one file and verifies the actual revision and bytes', (context) => {
  const state = fixture(context);
  const { read, original } = state;
  const candidate = candidateFor(state);
  read(updateArgs(original, candidate));

  const revision = current(read);
  assert.equal(revision, candidate);
  assert.equal(readFile(read, revision, example.path), example.formatted);
  assert.equal(readFile(read, revision, example.siblingPath), example.sibling);
});

function saveAfterLastRead(context) {
  const state = fixture(context);
  const { read, original } = state;
  const candidate = candidateFor(state);
  assert.equal(current(read), original);
  const saved = commitFixture(read, example.newer, [original]);
  read(['update-ref', ref, saved, original]);
  return { ...state, candidate, saved };
}

test('scoped formatting denies a newer save between the last read and the guarded update', (context) => {
  const { run, read, original, candidate, saved } = saveAfterLastRead(context);
  const refused = run(updateArgs(original, candidate));
  assert.equal(refused.status, 128, refused.error ?? refused.stderr);
  assert.match(refused.stderr, /is at [a-f0-9]+ but expected [a-f0-9]+/);
  const revision = current(read);
  assert.equal(revision, saved);
  assert.equal(readFile(read, revision, example.path), example.newer);
  assert.equal(readFile(read, revision, example.siblingPath), example.sibling);
});

test('scoped formatting negative control shows a reread and unguarded update lose the newer bytes', (context) => {
  const { read, candidate } = saveAfterLastRead(context);
  read(['update-ref', ref, candidate]);
  assert.equal(current(read), candidate);
  assert.equal(readFile(read, ref, example.path), example.formatted);
  assert.notEqual(readFile(read, ref, example.path), example.newer);
});

test('scoped formatting reports a read-only difference without writing Git objects or refs', (context) => {
  const { read, original } = fixture(context);
  const beforeRefs = read(['show-ref']);
  const beforeObjects = read(['count-objects', '-v']);
  const bytes = readFile(read, original, example.path);
  const candidate = format(bytes);

  assert.equal(candidate, example.formatted);
  assert.notEqual(candidate, bytes);
  assert.equal(read(['show-ref']), beforeRefs);
  assert.equal(read(['count-objects', '-v']), beforeObjects);
  assert.equal(readFile(read, ref, example.path), example.original);
  assert.equal(readFile(read, ref, example.siblingPath), example.sibling);
});

test('scoped formatting previews a readable file with no revision token without writing', (context) => {
  const cwd = fixtureDirectory(context);
  const path = join(cwd, example.path);
  writeFileSync(path, example.original);
  const before = statSync(path);

  // The file reader supplies bytes alone. Both preview modes can use this snapshot.
  const snapshot = { path: example.path, bytes: readFileSync(path, 'utf8') };
  const candidate = format(snapshot.bytes);
  const diff = [{ path: snapshot.path, before: snapshot.bytes, after: candidate }];

  assert.equal(candidate, example.formatted);
  assert.notEqual(candidate, snapshot.bytes);
  assert.deepEqual(diff, [{ path: example.path, before: example.original, after: example.formatted }]);
  assert.equal(readFileSync(path, 'utf8'), example.original);
  assert.equal(statSync(path).mtimeMs, before.mtimeMs);
  assert.deepEqual(readdirSync(cwd), [example.path]);
});

test('scoped formatting fixture ignores both forms of inherited Git command config', (context) => {
  const config = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.abbrev',
    GIT_CONFIG_VALUE_0: '12',
    GIT_CONFIG_PARAMETERS: "'commit.cleanup'='verbatim'",
  };
  const { cwd, env, run } = fixture(context, { ...process.env, ...config });

  for (const [key, expected] of [['core.abbrev', '12'], ['commit.cleanup', 'verbatim']]) {
    const args = ['config', '--get', key];
    const control = git(cwd, { ...env, ...config }, args);
    assert.equal(control.status, 0, control.error ?? control.stderr);
    assert.equal(control.stdout.trim(), expected);

    const isolated = run(args);
    assert.equal(isolated.status, 1, isolated.error ?? isolated.stderr);
    assert.equal(isolated.stdout, '');
  }
});
