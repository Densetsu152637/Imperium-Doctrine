// The build folder clean-up deletes for real here: temporary repositories, worktrees, junctions and open files. Each
// case that must be kept also checks that the files are still there.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { main } from '../../scripts/build-folders.mjs';
import { confirm, keyOf, namedFolders, record, recordsDir } from '../../scripts/hooks/lib/build-record.mjs';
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
  fs.mkdirSync(s.locks);
  s.note = (over = {}) => record({ dir: s.out, source: tree, session: 'A', ...over }, env);
  s.seen = () => confirm({ dir: s.out, source: tree, session: 'A' }, env);
  /** What the build writes, without the hook that runs after it. */
  s.files = (dir = s.out) => { write(path.join(dir, 'CACHEDIR.TAG')); write(path.join(dir, 'debug', 'app.bin'), '12345'); };
  s.fill = (dir) => { s.files(dir); s.seen(); };
  s.hook = (event, command, { cwd = tree, ...extra } = {}) => {
    const r = runHookScript(event === 'PreToolUse' ? 'git-guard' : 'output-trim', { hook_event_name: event, tool_name: 'Bash', tool_input: { command, ...extra }, tool_response: { stdout: '', stderr: '' }, session_id: 'S', agent_id: 'a1', agent_type: 'doctrine:implementer', cwd }, env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
  };
  s.second = () => { const at2 = path.join(at, 'tree2'); git(main_, 'worktree', 'add', '-b', 'second', at2); return at2; };
  s.run = (cmd, args, opts) => {
    if (cmd !== 'gh') return runCommand(cmd, args, opts);
    assert.equal(args[args.indexOf('--base') + 1], 'main');
    return { ok: true, out: JSON.stringify(s.pulls) };
  };
  s.cli = (...args) => {
    const r = main(['--checkout', main_, '--integration', 'origin/main', '--hardware-root', s.locks, ...args], { env, run: s.run, storage: path.join(at, 'storage.md') });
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

test('after the branch is gone only a merged pull request that holds the recorded commit proves the merge', () => {
  const s = built({ merged: false });
  const oid = git(s.tree, 'rev-parse', 'HEAD');
  git(s.main, 'worktree', 'remove', s.tree);
  git(s.main, 'branch', '-D', 'work');
  s.pulls = [{ headRefOid: 'x', commits: [{ oid: 'y' }] }]; // later work under the same branch name
  assert.match(s.cli('--delete').folders[0].reason, /work is gone, and no merged pull request/);
  assert.ok(fs.existsSync(s.out));
  s.pulls = [{ headRefOid: 'x', commits: [{ oid }, { oid: 'x' }] }];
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

test('a folder another worktree named, or one inside it, is kept; a later session in the same worktree is no other', () => {
  const session = built();
  session.note({ session: 'B' });
  assert.equal(session.retire().folders[0].status, 'deleted');
  const other = built();
  other.note({ source: other.main });
  other.kept(/also named by another/);
  const inner = built();
  inner.note({ dir: path.join(inner.out, 'debug'), source: null });
  inner.kept(/also named by another/);
  const branch = built();
  git(branch.tree, 'switch', '-c', 'more');
  branch.note();
  git(branch.tree, 'switch', 'work');
  branch.kept(/more than one branch/);
});

test('a folder another worktree uses through its Cargo configuration is kept', () => {
  for (const [name, line] of [['config.toml', (d) => `[build]\ntarget-dir = '${d}'\n`], ['config', () => 'build = { target-dir = "../out/build" }\n']]) {
    const s = built();
    write(path.join(s.second(), '.cargo', name), line(s.out));
    s.kept(/Cargo configuration in .*tree2 names it/);
  }
  const above = built();
  write(path.join(above.at, '.cargo', 'config.toml'), `[build]\ntarget-dir = '${above.out}'\n`);
  above.kept(/Cargo configuration/);
});

test('a folder another worktree named in a way that cannot be read keeps the older ones while that worktree exists', () => {
  const s = built();
  const tree2 = s.second();
  s.hook('PreToolUse', `D="$(dirname '${s.out.replaceAll('\\', '/')}')"; CARGO_TARGET_DIR="$D/build" cargo build`, { cwd: tree2 });
  s.kept(/tree2 built into a folder that could not be read/);
  git(s.main, 'worktree', 'remove', tree2);
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('the record of another session for its own worktree is not touched', () => {
  const s = built();
  const tree2 = s.second();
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

test('a folder inside another work tree is kept, ignored or not: builds there name no folder', () => {
  for (const name of ['ignored', 'plain']) {
    const s = setup();
    s.out = path.join(s.main, name);
    s.note({ dir: s.out });
    s.fill();
    s.kept(/inside another work tree/);
  }
});

test('the build root, a folder around it and one outside it are kept; one inside it is deleted', () => {
  const at = (rootOf) => {
    const s = built();
    write(path.join(s.at, 'storage.md'), `# Storage\nBuild root: \`${rootOf(s)}\`\n`);
    return s;
  };
  at((s) => s.out).kept(/is or holds the build root/);
  at((s) => path.join(s.out, 'debug')).kept(/is or holds the build root/);
  at((s) => path.join(s.at, 'elsewhere')).kept(/outside the build root/);
  assert.equal(at((s) => path.dirname(s.out)).retire().folders[0].status, 'deleted');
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
  s.seen();
  s.kept(/nothing in it shows/);
});

test('a build folder that also holds source, notes or another build is kept', () => {
  for (const name of ['src/main.rs', 'Cargo.toml', 'my-notes.txt', 'results/run1.csv', 'other-1a2b3c4d/.rustc_info.json']) {
    const s = built();
    write(path.join(s.out, name));
    s.kept(new RegExp(`did not make \\(${name.split('/')[0]}\\)`));
  }
  const target = built();
  write(path.join(target.out, 'x86_64-pc-windows-msvc', 'dist', '.fingerprint', 'a'));
  assert.equal(target.retire().folders[0].status, 'deleted');
  const cmake = (name) => {
    const s = setup();
    s.note();
    write(path.join(s.out, 'CMakeCache.txt'));
    write(path.join(s.out, name));
    s.seen();
    return s;
  };
  cmake('src/main.c').kept(/did not make \(src\)/);
  cmake('CMakeLists.txt').kept(/did not make/);
  assert.equal(cmake('src/CMakeFiles/a.o').retire().folders[0].status, 'deleted');
});

test('only the folder the command itself made is deleted', () => {
  const command = (s) => `cargo build --target-dir "${s.out}"`;
  const refused = setup();
  refused.hook('PreToolUse', command(refused));
  refused.files(); // made by hand: the command never ran
  refused.kept(/not known to be the folder/);
  refused.hook('PreToolUse', command(refused));
  refused.hook('PostToolUse', command(refused));
  refused.kept(/existed before/);
  const again = built();
  fs.rmSync(again.out, { recursive: true });
  again.files();
  again.kept(/not known to be the folder/);
  const failed = setup();
  failed.hook('PreToolUse', command(failed));
  failed.files();
  failed.hook('PostToolUseFailure', command(failed));
  assert.equal(failed.retire().folders[0].status, 'deleted');
  const background = setup();
  background.hook('PreToolUse', command(background));
  background.hook('PostToolUse', command(background), { run_in_background: true });
  background.files();
  assert.equal(background.retire().folders[0].status, 'deleted');
});

test('a lease that names the folder keeps it, whatever its spelling', () => {
  const s = built();
  const named = WINDOWS ? s.out.toUpperCase() : s.out;
  write(path.join(s.locks, 'v2', 'leases', 'x', 'lease.json'), JSON.stringify({ v: 2, reason: `build in ${named}` }));
  s.kept(/lease names it/);
});

test('a lease whose text is cut inside the path, or that a session which built there holds, keeps the folder', () => {
  const lease = (body) => { const s = built(); write(path.join(s.locks, 'v2', 'leases', 'x', 'lease.json'), JSON.stringify(body(s))); return s; };
  lease((s) => ({ sessionId: 'Z', reason: `export CARGO_TARGET_DIR=${s.out.slice(0, -3)}` })).kept(/cut short/);
  lease(() => ({ sessionId: 'A', agentId: '', reason: 'nightly' })).kept(/holds or waits/);
  assert.equal(lease(() => ({ sessionId: 'A', agentId: 'other', reason: 'nightly' })).retire().folders[0].status, 'deleted');
});

test('a missing lock folder is an error when it was named, and is said when it was not', () => {
  const s = built();
  fs.rmdirSync(s.locks);
  assert.equal(s.retire().code, 2);
  const home = path.join(s.at, 'home');
  fs.mkdirSync(home);
  const script = path.resolve(import.meta.dirname, '..', '..', 'scripts', 'build-folders.mjs');
  const out = execFileSync(process.execPath, [script, '--checkout', s.main, '--integration', 'main'], { env: { ...s.env, HOME: home, USERPROFILE: home }, encoding: 'utf8' });
  assert.match(JSON.parse(out).leases, /not checked: .* does not exist/);
  assert.ok(fs.existsSync(s.out));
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
  const deep = path.join(s.out, 'debug', ...Array.from({ length: 12 }, (_, i) => `${i}`.padEnd(30, 'n')));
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
  const r = s.retire();
  assert.equal(r.code, 2);
  assert.match(r.out, /bad\.json is not a readable/);
  assert.ok(fs.existsSync(s.out));
  assert.ok(!fs.readdirSync(recordsDir(s.env)).some((n) => n.endsWith('.tmp')));
});

test('one folder that cannot be judged is kept and does not hide what was deleted', () => {
  const s = built();
  const bad = s.note({ dir: path.join(s.at, 'zz') });
  fs.writeFileSync(bad.file, JSON.stringify({ ...bad, dir: `${path.join(s.at, 'zz')}\0`, key: `${bad.key}z` }));
  const r = s.retire();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.folders.map((f) => f.status).sort(), ['deleted', 'kept']);
  assert.match(r.folders.find((f) => f.status === 'kept').reason, /could not be checked/);
});

test('a run killed in the middle of a deletion is finished by the next one', async () => {
  const s = built();
  for (let d = 0; d < 40; d += 1) for (let f = 0; f < 100; f += 1) write(path.join(s.out, 'debug', `${d}`, `${f}`));
  const script = path.resolve(import.meta.dirname, '..', '..', 'scripts', 'build-folders.mjs');
  const child = spawn(process.execPath, [script, '--checkout', s.main, '--integration', 'main', '--hardware-root', s.locks, '--worktree', s.tree, '--delete'], { env: s.env, stdio: 'ignore' });
  const ended = new Promise((resolve) => child.once('exit', resolve));
  const left = () => fs.readdirSync(path.dirname(s.out)).find((n) => n.includes('.deleting-'));
  while (!left() && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 2));
  child.kill('SIGKILL');
  await ended;
  assert.ok(left(), 'killed before the end');
  const r = s.retire();
  assert.equal(r.folders[0].status, 'deleted', r.out);
  assert.deepEqual(fs.readdirSync(path.dirname(s.out)), []);
});

test('the command guard records the folder before it exists, with session and worktree', () => {
  const s = setup();
  const command = `cd "${s.tree}" && CARGO_TARGET_DIR="${s.out}" cargo build`;
  s.hook('PreToolUse', command, { cwd: root });
  s.files();
  s.hook('PostToolUse', command, { cwd: root });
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
  for (const text of ['echo CARGO_TARGET_DIR=/x', 'git commit -m "cargo --target-dir /x"', '$env:CARGO_TARGET_DIR=$null', 'CARGO_TARGET_DIR= cargo build', 'rg -- --target-dir']) assert.deepEqual(of(text, text.startsWith('$env') ? 'powershell' : 'bash'), [], text);
  assert.deepEqual(of('CARGO_TARGET_DIR=$UNKNOWN/x cargo build'), [{ dir: null, source: cwd }]);
});
