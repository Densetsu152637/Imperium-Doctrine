import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { withoutGitLocation } from '../../../scripts/hooks/lib/hook-io.mjs';

const procedure = readFileSync(new URL('../../../skills/ci-and-hardware/SKILL.md', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n').split('## Scoped formatting\n')[1].split('\n## ')[0];
const example = JSON.parse(procedure.match(/\x60\x60\x60json\n([\s\S]+?)\n\x60\x60\x60/)[1]);
const command = procedure.match(/^git (update-ref .+)$/m)[1].split(' ');
const ref = 'refs/heads/fixture';

function fixture(context) {
  const cwd = mkdtempSync(join(tmpdir(), 'doctrine-format-'));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...withoutGitLocation(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(cwd, 'empty.gitconfig'), LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'Docs Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Docs Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const run = (args, input) => spawnSync('git', args, { cwd, env, input, encoding: 'utf8' });
  const read = (args, input) => {
    const result = run(args, input);
    assert.equal(result.status, 0, result.error ?? result.stderr);
    return result.stdout;
  };

  read(['init', '--bare', '--quiet', '--template=']);
  const original = commitFixture(read, example.original);
  read(['update-ref', ref, original]);
  return { run, read, original };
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
