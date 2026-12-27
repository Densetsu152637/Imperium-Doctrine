// The build folder clean-up deletes for real here: temporary repositories, worktrees, junctions and open files. Each
// case that must be kept also checks that the files are still there.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { main } from '../../scripts/build-folders.mjs';
import { keyOf, namedFolders, record, recordsDir } from '../../scripts/hooks/lib/build-record.mjs';
import { runCommand } from '../../scripts/retire.mjs';
import { makeTmp, rmTmp, runHookScript } from './helpers.mjs';

const WINDOWS = process.platform === 'win32';
const root = fs.realpathSync.native(makeTmp('doctrine-build-folders-'));
after(() => rmTmp(root));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const link = (target, at) => fs.symlinkSync(target, at, 'junction');

let count = 0;
/** A repository with a remote and a worktree on branch `work`, one commit ahead; merged with a merge commit if asked. */
function setup({ merged = true } = {}) {
  const at = path.join(root, `case${++count}`);
  const [remote, main_, tree] = ['remote.git', 'main', 'tree'].map((n) => path.join(at, n));
  fs.mkdirSync(main_, { recursive: true });
  git(at, 'init', '--bare', '-b', 'main', remote);
  git(main_, 'init', '-b', 'main');
  write(path.join(main_, '.gitignore'), 'ignored/\n');
  write(path.join(main_, 'src.txt'), 'source');
  git(main_, 'add', '.');
  git(main_, 'commit', '-m', 'one');
  git(main_, 'remote', 'add', 'origin', remote);
  git(main_, 'worktree', 'add', '-b', 'work', tree);
  write(path.join(tree, 'work.txt'));
  git(tree, 'add', '.');
  git(tree, 'commit', '-m', 'work');
  if (merged) git(main_, 'merge', '--no-ff', '-m', 'merge', 'work');
  git(main_, 'push', 'origin', 'main');
  const env = { ...process.env, DOCTRINE_DATA_DIR: path.join(at, 'data') };
  for (const name of ['CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR']) delete env[name];
  const s = { at, main: main_, tree, env, out: path.join(at, 'out', 'build'), locks: path.join(at, 'locks'), pulls: [] };
  s.note = (over = {}) => record({ dir: s.out, source: tree, session: 'A', ...over }, env);
  s.fill = (dir = s.out) => { write(path.join(dir, 'CACHEDIR.TAG')); write(path.join(dir, 'debug', 'app.bin'), '12345'); };
  s.run = (cmd, args, opts) => {
    if (cmd !== 'gh') return runCommand(cmd, args, opts);
    assert.equal(args[args.indexOf('--base') + 1], 'main');
    return { ok: true, out: JSON.stringify(s.pulls) };
  };
  s.cli = (...args) => {
    const r = main(['--checkout', main_, '--integration', 'origin/main', '--hardware-root', s.locks, ...args], { env, run: s.run });
    return { code: r.code, out: r.out, folders: r.code === 2 ? [] : JSON.parse(r.out).folders };
  };
  s.retire = () => s.cli('--worktree', tree, '--delete');
  s.kept = (reason) => {
    const { folders, out } = s.retire();
    assert.equal(folders.length, 1, out);
    assert.equal(folders[0].status, 'kept', out);
    assert.match(folders[0].reason, reason);
    assert.ok(fs.lstatSync(s.out, { throwIfNoEntry: false }), 'the folder is still there');
  };
  s.log = () => fs.readFileSync(path.join(recordsDir(env), 'deleted.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return s;
}
/** The usual case: named by the worktree first, then built. */
const built = (opts) => { const s = setup(opts); s.note(); s.fill(); return s; };

test('a merged worktree: listed by default, deleted with the flag, logged with path and size', () => {
  const s = built();
  const dry = s.cli('--worktree', s.tree).folders[0];
  assert.deepEqual([dry.status, dry.bytes], ['would delete', 6]);
  assert.ok(fs.existsSync(s.out));
  const done = s.retire().folders[0];
  assert.equal(done.status, 'deleted', done.reason);
  assert.deepEqual(fs.readdirSync(path.dirname(s.out)), []);
  const last = s.log().at(-1);
  assert.deepEqual([last.event, last.path, last.bytes, last.session], ['deleted', s.out, 6, 'A']);
  assert.deepEqual(s.cli().folders, []);
});

test('a live worktree that is not being retired keeps its folder', () => {
  const s = built();
  const [f] = s.cli('--delete').folders;
  assert.match(f.reason, /not being retired/);
  assert.ok(fs.existsSync(path.join(s.out, 'debug', 'app.bin')));
});

test('a leftover of a removed worktree is deleted once its branch is merged', () => {
  const s = built();
  git(s.main, 'worktree', 'remove', s.tree);
  assert.equal(s.cli('--delete').folders[0].status, 'deleted');
});

test('a branch that is not merged, or whose worktree has uncommitted work, is kept', () => {
  built({ merged: false }).kept(/not shown as merged/);
  const pushed = built({ merged: false });
  git(pushed.tree, 'push', 'origin', 'work');
  pushed.kept(/not shown as merged/);
  const dirty = built();
  write(path.join(dirty.tree, 'new.txt'));
  dirty.kept(/uncommitted/);
});

test('a squash merge counts only when the pull request with this head says merged', () => {
  const s = built({ merged: false });
  git(s.main, 'merge', '--squash', 'work');
  git(s.main, 'commit', '-m', 'squash');
  git(s.main, 'push', 'origin', 'main');
  s.kept(/not shown as merged/);
  s.pulls = [{ headRefOid: git(s.main, 'rev-parse', 'main'), mergedAt: '2999-01-01T00:00:00Z' }];
  s.kept(/not shown as merged/);
  s.pulls = [{ headRefOid: git(s.tree, 'rev-parse', 'HEAD'), mergedAt: '2999-01-01T00:00:00Z' }];
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('after the branch is gone only a pull request merged since the record proves the merge', () => {
  const s = built({ merged: false });
  git(s.main, 'worktree', 'remove', s.tree);
  git(s.main, 'branch', '-D', 'work');
  s.pulls = [{ headRefOid: 'x', mergedAt: '2000-01-01T00:00:00Z' }];
  assert.match(s.cli('--delete').folders[0].reason, /not shown as merged/);
  s.pulls = [{ headRefOid: 'x', mergedAt: '2999-01-01T00:00:00Z' }];
  assert.equal(s.cli('--delete').folders[0].status, 'deleted');
});

test('a remote that cannot be asked keeps the folder', () => {
  const s = built();
  fs.renameSync(path.join(s.at, 'remote.git'), path.join(s.at, 'away.git'));
  s.kept(/remote could not be asked/);
});

test('a folder that was there before the record is kept', () => {
  const s = setup();
  s.fill();
  s.note();
  s.kept(/existed before/);
});

test('a folder another session or worktree named, or one inside it, is kept', () => {
  const session = built();
  session.note({ session: 'B' });
  session.kept(/also named by another/);
  const other = built();
  other.note({ source: other.main });
  other.kept(/also named by another/);
  const inner = built();
  inner.note({ dir: path.join(inner.out, 'debug'), source: null });
  inner.kept(/also named by another/);
});

test('the record of another session for its own worktree is not touched', () => {
  const s = built();
  const tree2 = path.join(s.at, 'tree2');
  git(s.main, 'worktree', 'add', '-b', 'second', tree2);
  const theirs = path.join(s.at, 'out', 'theirs');
  s.note({ dir: theirs, source: tree2, session: 'B' });
  s.fill(theirs);
  assert.deepEqual(s.retire().folders.map((f) => [f.path, f.status]), [[s.out, 'deleted']]);
  assert.ok(fs.existsSync(path.join(theirs, 'debug', 'app.bin')));
});

test('shared caches are kept', () => {
  const s = built();
  s.env.SCCACHE_DIR = path.dirname(s.out);
  s.kept(/shared cache/);
  const target = built();
  target.env.CARGO_TARGET_DIR = WINDOWS ? target.out.toUpperCase() : target.out;
  target.kept(/shared cache/);
});

test('a junction to a source folder: the folder is kept, and so is the source', () => {
  const s = built();
  const source = path.join(s.at, 'source');
  write(path.join(source, 'precious.txt'), 'precious');
  link(source, path.join(s.out, 'debug', 'link'));
  s.kept(/link leads out/);
  fs.rmdirSync(path.join(s.out, 'debug', 'link'), { recursive: false });
  link(path.join(s.at, 'not-there'), path.join(s.out, 'debug', 'dangling'));
  s.kept(/link leads out/);
  assert.equal(fs.readFileSync(path.join(source, 'precious.txt'), 'utf8'), 'precious');
});

test('the folder replaced by a junction to a source folder is kept', () => {
  const s = setup();
  s.note();
  const source = path.join(s.at, 'source');
  s.fill(source);
  fs.mkdirSync(path.dirname(s.out), { recursive: true });
  link(source, s.out);
  s.kept(/itself a link/);
  assert.ok(fs.existsSync(path.join(source, 'debug', 'app.bin')));
});

test('a parent replaced by a junction makes the path another folder', () => {
  const s = setup();
  s.note();
  const source = path.join(s.at, 'source');
  s.fill(path.join(source, 'build'));
  link(source, path.dirname(s.out));
  s.kept(/leads to another folder/);
  assert.ok(fs.existsSync(path.join(source, 'build', 'debug', 'app.bin')));
});

test('a link that stays inside is removed as a link', () => {
  const s = built();
  link(path.join(s.out, 'debug'), path.join(s.out, 'latest'));
  assert.equal(s.retire().folders[0].status, 'deleted');
  assert.ok(!fs.existsSync(s.out));
});

test('inside a work tree: a tracked file or a folder that is not ignored is kept, an ignored one is deleted', () => {
  const inTree = (name) => {
    const s = setup();
    s.out = path.join(s.main, name);
    s.note({ dir: s.out });
    s.fill();
    return s;
  };
  const tracked = inTree('ignored');
  git(tracked.main, 'add', '-f', 'ignored/debug/app.bin');
  tracked.kept(/tracked file/);
  inTree('plain').kept(/does not ignore/);
  assert.equal(inTree('ignored').retire().folders[0].status, 'deleted');
});

test('a repository inside, a worktree inside, a drive root or a home folder is kept', () => {
  const repo = built();
  git(repo.at, 'init', path.join(repo.out, 'debug', 'clone'));
  repo.kept(/Git repository/);
  const bare = built();
  git(bare.at, 'init', '--bare', path.join(bare.out, 'debug', 'bare'));
  bare.kept(/Git repository/);
  const parent = setup();
  const forced = (s, dir) => {
    const { file, ...rec } = s.note({ dir: path.join(s.at, 'other') });
    fs.writeFileSync(file, JSON.stringify({ ...rec, dir, key: keyOf(dir) }));
    s.out = dir;
  };
  forced(parent, parent.at);
  parent.kept(/it holds a worktree|it is or holds/);
  const drive = setup();
  forced(drive, path.parse(root).root);
  // Listed only: a test never asks for the deletion of a folder outside its own temporary one.
  const listed = (s) => s.cli('--worktree', s.tree).folders[0];
  assert.deepEqual([listed(drive).status, listed(drive).reason], ['kept', 'a drive root']);
  const home = setup();
  forced(home, process.env.USERPROFILE);
  assert.equal(listed(home).status, 'kept');
  assert.match(listed(home).reason, /home folder/);
});

test('a folder that shows no sign of a build tool is kept', () => {
  const s = setup();
  s.note();
  write(path.join(s.out, 'main.c'));
  s.kept(/nothing in it shows/);
});

test('a lease that names the folder keeps it, whatever its spelling', () => {
  const s = built();
  const named = WINDOWS ? s.out.toUpperCase() : s.out;
  write(path.join(s.locks, 'v2', 'leases', 'x', 'lease.json'), JSON.stringify({ v: 2, reason: `build in ${named}` }));
  s.kept(/lease names it/);
});

test('a process that works in the folder or names it keeps it', async (t) => {
  for (const [label, args, cwd] of [['current folder', [], true], ['command line', ['PATH'], false]]) {
    const s = built();
    const child = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)', ...args.map(() => path.join(s.out, 'debug'))], { cwd: cwd ? path.join(s.out, 'debug') : root, stdio: ['ignore', 'pipe', 'ignore'] });
    t.after(() => child.kill());
    await new Promise((resolve) => child.stdout.once('data', resolve));
    s.kept(/in use or locked|process uses it/);
    assert.ok(fs.existsSync(path.join(s.out, 'debug', 'app.bin')), label);
    const ended = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await ended;
  }
});

test('an open file keeps the whole folder', () => {
  const s = built();
  const fd = fs.openSync(path.join(s.out, 'debug', 'app.bin'), 'r');
  try {
    // This process leaves itself out of the list, so on Windows only the refused move shows the open file.
    if (WINDOWS) s.kept(/in use or locked/);
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('long paths, read-only files and another letter case are handled', () => {
  const s = built();
  const deep = path.join(s.out, ...Array.from({ length: 12 }, (_, i) => `${i}`.padEnd(30, 'n')));
  write(path.join(deep, 'file.o'));
  assert.ok(deep.length > 300);
  fs.chmodSync(path.join(s.out, 'debug', 'app.bin'), 0o444);
  const r = s.cli('--worktree', WINDOWS ? s.tree.toUpperCase() : s.tree, '--delete');
  assert.equal(r.folders[0].status, 'deleted', r.out);
  assert.ok(!fs.existsSync(s.out));
});

test('a record that cannot be read stops the run', () => {
  const s = built();
  write(path.join(recordsDir(s.env), 'bad.json'), '{');
  assert.equal(s.retire().code, 2);
  assert.ok(fs.existsSync(s.out));
});

test('the command guard records the folder before it exists, with session and worktree', () => {
  const s = setup();
  const command = `cd "${s.tree}" && CARGO_TARGET_DIR="${s.out}" cargo build`;
  const r = runHookScript('git-guard', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, session_id: 'S', agent_id: 'a1', agent_type: 'doctrine:implementer', cwd: root }, s.env);
  assert.equal(r.status, 0, r.stderr);
  s.fill();
  assert.equal(s.retire().folders[0].status, 'deleted');
  assert.equal(s.log().at(-1).session, 'S');
});

test('--record makes the folder and records it', () => {
  const s = setup();
  const r = main(['--record', s.out, '--checkout', s.tree, '--session', 'A'], { env: s.env });
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(s.out, 'CACHEDIR.TAG')));
  write(path.join(s.out, 'app.o'));
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('what a command names', () => {
  const cwd = path.join(root, 'w');
  const abs = (n) => path.join(root, n);
  const of = (command, shell) => namedFolders(command, { cwd, shell });
  assert.deepEqual(of(`T="${root}"; CARGO_TARGET_DIR="$T/b" cargo build`), [{ dir: abs('b'), source: cwd }]);
  assert.deepEqual(of('cd sub && cargo build --target-dir=../b'), [{ dir: path.join(cwd, 'b'), source: path.join(cwd, 'sub') }]);
  assert.deepEqual(of('cmake -S src -B ../b'), [{ dir: abs('b'), source: path.join(cwd, 'src') }]);
  assert.deepEqual(of(`$env:CARGO_TARGET_DIR='${abs('b')}'; cargo build`, 'powershell'), [{ dir: abs('b'), source: cwd }]);
  assert.deepEqual(of(`$env:CARGO_TARGET_DIR = '${abs('b')}'; cargo build`, 'powershell'), [{ dir: abs('b'), source: cwd }]);
  assert.deepEqual(of(`(cd x && true); CARGO_TARGET_DIR="${abs('b')}" cargo build`), [{ dir: abs('b'), source: null }]);
  for (const text of ['echo CARGO_TARGET_DIR=/x', 'git commit -m "cargo --target-dir /x"', 'CARGO_TARGET_DIR=$UNKNOWN/x cargo build', 'rg -- --target-dir']) assert.deepEqual(of(text), [], text);
});
