// The undo of a forest with real Git: what the command refuses, and that taking a change out leaves nothing behind.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import '../sandbox-home.mjs';

const base = mkdtempSync(join(tmpdir(), 'swarm-undo-test-'));
after(() => rmSync(base, { recursive: true, force: true }));
const TOOL = fileURLToPath(new URL('../../scripts/swarm-train.mjs', import.meta.url));
const lines = (n, more = {}) => Array.from({ length: n }, (_, i) => more[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
let count = 0;

/** A repository with one forest commit on its base: a guard in src/auth.js, a test, and a Rust file with its test module. */
function forest() {
  const repo = join(base, `repo-${++count}`);
  const state = join(base, `state-${count}`);
  mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (file, text) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), text); };
  const commit = (name) => { git('add', '-A'); git('commit', '-qm', name); return git('rev-parse', 'HEAD'); };
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  put('src/auth.js', lines(30));
  put('src/other.js', lines(5));
  const from = commit('base');
  put('src/auth.js', lines(30, { 20: 'if (!allowed) throw new Error("denied")' }));
  put('tests/auth.test.js', 'expects denied\n');
  put('src/gate.rs', 'fn gate() -> bool {\n    checked()\n}\n\n#[cfg(test)]\nmod tests {\n    fn t() { assert!(gate()) }\n}\n');
  const sha = commit('guard');
  /** The patch that the change `edit` makes to the commit. */
  const patch = (edit) => { edit(); const text = git('diff') + '\n'; git('checkout', '--', '.'); const file = join(base, `p-${++count}.patch`); writeFileSync(file, text); return file; };
  const tool = (...args) => { const r = spawnSync(process.execPath, [TOOL, ...args, '--state', state], { encoding: 'utf8' }); return r.status === 0 ? JSON.parse(r.stdout || 'null') : r.stderr; };
  const record = (file, more = {}) => tool('undo', 'sec', ...Object.entries({ checkout: repo, sha, base: from, patch: file, 'for-test': 't_sec', run: 'npm test -- t_sec', ...more }).filter(([, value]) => value !== null).flatMap(([key, value]) => [`--${key}`, value]));
  const good = () => patch(() => put('src/auth.js', lines(30)));
  return { repo, state, git, put, commit, from, sha, patch, tool, record, good, read: (file) => readFileSync(join(repo, file), 'utf8') };
}

test('an undo is kept with its tests, its files and its command, and printed for the reply', () => {
  const f = forest();
  const undo = f.record(f.good());
  assert.deepEqual([undo.unit, undo.sha, undo.tests, undo.files, undo.run], ['sec', f.sha, ['t_sec'], ['src/auth.js'], 'npm test -- t_sec']);
  assert.match(undo.id, /^[a-z\d-]+$/);
  assert.ok(existsSync(join(f.state, 'undo', `${undo.id}.patch`)));
  assert.equal(f.git('status', '--porcelain'), '', 'the checkout of the builder is as before');
  assert.notEqual(f.record(f.good(), { 'for-test': 't_two' }).id, undo.id);
});

test('an undo is refused when it does not apply, leaves the forest, changes a test or names none', () => {
  const f = forest();
  const other = f.patch(() => f.put('src/other.js', lines(5, { 2: 'x' })));
  const inTest = f.patch(() => f.put('tests/auth.test.js', 'expects nothing\n'));
  const both = f.patch(() => { f.put('src/auth.js', lines(30)); f.put('tests/auth.test.js', 'expects nothing\n'); });
  const rust = (from, to) => f.patch(() => f.put('src/gate.rs', f.read('src/gate.rs').replace(from, to)));
  const gone = join(base, 'gone.patch');
  writeFileSync(gone, readFileSync(f.good(), 'utf8').replace(/ line 19/g, ' line of another file'));
  for (const [file, more, why] of [
    [gone, {}, /does not apply to/], [other, {}, /src\/other\.js is no file of this forest/], [inTest, {}, /tests\/auth\.test\.js is a test file/], [both, {}, /is a test file/],
    [rust('assert!(gate())', 'assert!(true)'), {}, /changes the test module of src\/gate\.rs/], [f.patch(() => rmSync(join(f.repo, 'src/other.js'))), {}, /lines of files that exist/],
    [f.good(), { 'for-test': null }, /--for-test/], [f.good(), { run: null }, /--run/], [f.good(), { run: 'a\nb' }, /--run/], [f.good(), { sha: 'main' }, /--sha/],
  ]) assert.match(f.record(file, more), why);
  assert.equal(f.record(rust('checked()', 'true')).unit, 'sec', 'the code above the test module may change');
  assert.equal(f.record(other, { paths: 'src/other.js,docs' }).unit, 'sec', 'a file of the path list counts as well');
});

test('a join takes a change out and puts it back, also after commits of other forests moved the lines', () => {
  const f = forest();
  const undo = f.record(f.good());
  const args = ['--repo-name', 'alpha'];
  f.put('src/auth.js', `a new head\n${f.read('src/auth.js')}`);
  const head = f.commit('another forest');
  const whole = f.read('src/auth.js');
  assert.equal(f.tool('undo-on', undo.id, '--checkout', f.repo, ...args).applied, true);
  assert.doesNotMatch(f.read('src/auth.js'), /denied/);
  assert.match(f.read('src/auth.js'), /^a new head/);
  // A merger that died here leaves the record, so nobody can take this state for the joined one.
  const reply = join(base, 'join.json');
  writeFileSync(reply, JSON.stringify({ status: 'done', compiles: true, merged: [], ran: ['unit'], failures: [] }));
  const join_ = () => f.tool('mark', 'join', 'alpha-1', '--sha', head, '--file', reply, ...args);
  assert.match(String(join_()), /an undo is still applied: run undo-off/);
  assert.match(f.tool('undo-on', undo.id, '--checkout', f.repo, ...args), /still applied/);
  assert.deepEqual(f.tool('undo-off', ...args), { clean: true });
  assert.deepEqual([f.read('src/auth.js'), f.git('status', '--porcelain')], [whole, '']);
  assert.deepEqual(f.tool('undo-off', ...args), { clean: true }, 'without one it changes nothing');
  assert.equal(join_(), null);
});

test('a commit made while a change is taken out is named, and no join is recorded before it is taken back', () => {
  const f = forest();
  const undo = f.record(f.good());
  const args = ['--repo-name', 'alpha'];
  const reply = join(base, 'join-2.json');
  writeFileSync(reply, JSON.stringify({ status: 'done', compiles: true, merged: [], ran: ['unit'], failures: [] }));
  const joinAt = (sha) => f.tool('mark', 'join', 'alpha-1', '--sha', sha, '--file', reply, ...args);
  assert.equal(f.tool('undo-on', undo.id, '--checkout', f.repo, ...args).applied, true);
  assert.equal(f.git('diff', '--cached', '--name-only'), '', 'a plain commit takes nothing along');
  f.git('commit', '-qam', 'compile repair');
  const bad = f.git('rev-parse', 'HEAD');
  const said = f.tool('undo-off', ...args);
  assert.match(said, /moved from \w+ while a change was taken out.*compile repair.*git revert --no-edit/s);
  assert.ok(said.includes(bad.slice(0, 7)));
  assert.match(f.tool('undo-off', ...args), /moved from/, 'asking twice changes nothing');
  assert.match(String(joinAt(bad)), /an undo is still applied/);
  f.git('revert', '--no-edit', `${f.sha}..HEAD`);
  assert.deepEqual(f.tool('undo-off', ...args), { clean: true });
  assert.match(f.read('src/auth.js'), /denied/);
  assert.equal(joinAt(f.git('rev-parse', 'HEAD')), null);
});

test('undos go together all or none, and never over changes that are not committed', () => {
  const f = forest();
  const good = f.record(f.good());
  const late = f.record(f.patch(() => f.put('src/gate.rs', f.read('src/gate.rs').replace('checked()', 'true'))));
  f.put('src/gate.rs', f.read('src/gate.rs').replace('checked()', 'checked_twice()'));
  assert.match(f.tool('undo-on', good.id, '--checkout', f.repo), /has changes: commit or remove them first/);
  f.commit('the other side of the same line');
  const answer = f.tool('undo-on', `${good.id},${late.id}`, '--checkout', f.repo);
  assert.deepEqual([answer.applied, answer.undo], [false, late.id]);
  assert.ok(answer.message);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.match(f.read('src/auth.js'), /denied/);
  assert.match(f.tool('undo-on', 'nothing', '--checkout', f.repo), /no undo nothing/);
});
