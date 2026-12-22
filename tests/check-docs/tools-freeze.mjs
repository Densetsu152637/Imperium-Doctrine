// The temporary freeze of the paths that move to Imperium-Tools (.github/tools-freeze.mjs) and its place in the gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOBS, checkGate } from '../../.github/ci-scope.mjs';
import { LIST, checkFreeze, readList } from '../../.github/tools-freeze.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(root, '.github/tools-freeze.mjs');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' }).trim();

/** A repository with one frozen file and one frozen folder, listed with their object IDs. */
const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tools-freeze-'));
  mkdirSync(join(dir, 'lib'));
  mkdirSync(join(dir, '.github'));
  writeFileSync(join(dir, 'tool.mjs'), 'one\n');
  writeFileSync(join(dir, 'lib/a.mjs'), 'a\n');
  git(dir, 'init', '--quiet');
  git(dir, 'add', '.');
  git(dir, 'commit', '--quiet', '-m', 'import');
  const paths = Object.fromEntries(['tool.mjs', 'lib'].map((path) => [path, git(dir, 'rev-parse', `HEAD:${path}`)]));
  writeFileSync(join(dir, LIST), JSON.stringify({ commit: git(dir, 'rev-parse', 'HEAD'), paths }));
  return dir;
};

const run = (dir) => spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
const after = (change) => {
  const dir = fixture();
  try {
    change(dir);
    git(dir, 'add', '--all');
    git(dir, 'commit', '--quiet', '--allow-empty', '-m', 'change');
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('tools-freeze: unchanged paths pass, and changes elsewhere do not matter', () => {
  assert.equal(after(() => {}).status, 0);
  assert.equal(after((dir) => writeFileSync(join(dir, 'other.md'), 'x\n')).status, 0);
});

test('tools-freeze: a changed byte, an added file or a deleted file fails', () => {
  const changes = {
    'tool.mjs: is ': (dir) => writeFileSync(join(dir, 'tool.mjs'), 'onE\n'),
    'tool.mjs: missing at HEAD': (dir) => rmSync(join(dir, 'tool.mjs')),
    'lib: is ': (dir) => appendFileSync(join(dir, 'lib/a.mjs'), ' '),
    'lib: missing at HEAD': (dir) => rmSync(join(dir, 'lib'), { recursive: true }),
  };
  const added = { 'lib: is ': (dir) => writeFileSync(join(dir, 'lib/b.mjs'), 'b\n') };
  for (const [message, change] of [...Object.entries(changes), ...Object.entries(added)]) {
    const result = after(change);
    assert.equal(result.status, 1, message);
    assert.ok(result.stdout.includes(message), result.stdout);
  }
});

test('tools-freeze: a missing, empty or malformed list and a folder without Git fail closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tools-freeze-bad-'));
  try {
    mkdirSync(join(dir, '.github'));
    assert.equal(run(dir).status, 1);
    const id = '0'.repeat(40);
    for (const text of ['', 'null', '{}', `{"commit":"${id}","paths":{}}`, `{"commit":"${id}","paths":{"a":"short"}}`]) {
      writeFileSync(join(dir, LIST), text);
      assert.equal(checkFreeze(dir).ok, false, text);
    }
    cpSync(join(root, LIST), join(dir, LIST));
    assert.equal(run(dir).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tools-freeze: the list names the import commit and every moving path', () => {
  const list = readList(root);
  assert.equal(list.ok, true);
  assert.equal(list.value.commit, '412be69bc305d4691847d1fa0d9397386e75cddf');
  assert.deepEqual(Object.keys(list.value.paths), [
    'docs/journeys/plan-view',
    'scripts/changelog-assemble',
    'scripts/changelog-assemble.mjs',
    'scripts/plan',
    'scripts/plan.mjs',
    'scripts/usage-report.mjs',
    'tests/changelog',
    'tests/plan',
    'tests/usage-report',
  ]);
});

test('tools-freeze: the gate fails unless the guard ran and passed, in both lanes', () => {
  assert.ok(JOBS.includes('freeze'));
  const green = Object.fromEntries(JOBS.map((name) => [name, { result: 'success' }]));
  const { freeze: _, ...without } = green;
  for (const scope of ['cheap', 'full']) {
    assert.equal(checkGate({ needs: green, scope }).ok, true);
    assert.equal(checkGate({ needs: without, scope }).ok, false);
    for (const result of ['skipped', 'failure', 'cancelled']) {
      assert.equal(checkGate({ needs: { ...green, freeze: { result } }, scope }).ok, false, `${scope} ${result}`);
    }
  }
  const workflow = readFileSync(join(root, '.github/workflows/docs.yml'), 'utf8').replace(/\r\n/g, '\n');
  const job = workflow.split(/\n(?=  [\w-]+:\n)/).find((block) => block.startsWith('  freeze:\n')) ?? '';
  assert.match(job, /\n        run: node \.github\/tools-freeze\.mjs(\n|$)/);
  assert.doesNotMatch(job, /\n    (if|needs):/);
});
