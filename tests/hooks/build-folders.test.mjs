// The build folder clean-up deletes for real here: temporary repositories, worktrees, junctions and open files. Each
// case that must be kept also checks that the files are still there.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { main } from '../../scripts/build-folders.mjs';
import { confirm, keyOf, readCommand, readRecords, record, recordsDir, saveRecord } from '../../scripts/hooks/lib/build-record.mjs';
import { runCommand } from '../../scripts/retire.mjs';
import { HOOKS_DIR, makeTmp, rmTmp, runHookScript } from './helpers.mjs';

const WINDOWS = process.platform === 'win32';
const root = fs.realpathSync.native(makeTmp('doctrine-build-folders-'));
after(() => rmTmp(root));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const link = (target, at) => fs.symlinkSync(target, at, 'junction');
const CARGO_TAG = 'Signature: 8a477f597d28d172789f06886806bc55\n# This file is a cache directory tag created by cargo.\n';
/** A build script's unit: what it wrote lies in `out`, and Cargo writes `root-output` when it ended. */
const UNIT = 'debug/build/ssl-0123456789abcdef';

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
  s.storage = (...roots) => write(path.join(at, 'storage.md'), `# Storage\n${roots.map((r) => `Build root: \`${r}\`\n`).join('')}`);
  s.storage(path.join(at, 'out'));
  s.note = (over = {}) => record({ dir: s.out, source: tree, session: 'A', ...over }, env);
  s.seen = () => confirm({ dir: s.out, source: tree, session: 'A' }, env);
  /** What the build writes, without the hook that runs after it. */
  s.files = (dir = s.out) => { write(path.join(dir, 'CACHEDIR.TAG'), CARGO_TAG); write(path.join(dir, 'debug', '.cargo-lock'), ''); write(path.join(dir, 'debug', 'app.exe'), '12345'); s.depInfo(tree, dir); };
  /** Cargo names the sources of each program it built. */
  s.depInfo = (from, dir = s.out, name = 'app') => write(path.join(dir, 'debug', `${name}.d`), `${[path.join(dir, 'debug', `${name}.exe`), path.join(from, 'src', 'main.rs')].map((p) => p.replaceAll(' ', '\\ ')).join(': ')}\n`);
  s.fill = (dir) => { s.files(dir); s.seen(); };
  /** A later build of the same worktree that writes these files. */
  s.again = (build) => { s.note(); build(); s.seen(); };
  s.hook = (event, command, { cwd = tree, tool = 'Bash', id, ...extra } = {}) => {
    const r = runHookScript(event === 'PreToolUse' ? 'git-guard' : 'output-trim', { hook_event_name: event, tool_name: tool, tool_input: { command, ...extra }, tool_response: { stdout: '', stderr: '' }, session_id: 'S', tool_use_id: id, agent_id: 'a1', agent_type: 'doctrine:implementer', cwd }, env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '', command);
  };
  s.second = () => { const at2 = path.join(at, 'tree2'); git(main_, 'worktree', 'add', '-b', 'second', at2); return at2; };
  s.run = (cmd, args, opts) => {
    if (cmd !== 'gh') return runCommand(cmd, args, opts);
    assert.equal(args[args.indexOf('--base') + 1], 'main');
    return { ok: true, out: JSON.stringify(s.pulls) };
  };
  s.cli = (...args) => {
    const r = main(['--checkout', main_, '--integration', 'origin/main', '--hardware-root', s.locks, ...args], { env, run: s.run, storage: path.join(at, 'storage.md'), refuses: s.refuses });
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
  const size = CARGO_TAG.length + 5 + fs.statSync(path.join(s.out, 'debug', 'app.d')).size;
  const dry = s.cli('--worktree', s.tree).folders[0];
  assert.deepEqual([dry.status, dry.bytes], ['would delete', size]);
  assert.ok(fs.existsSync(s.out));
  const done = s.retire().folders[0];
  assert.equal(done.status, 'deleted', done.reason);
  assert.deepEqual(fs.readdirSync(path.dirname(s.out)), []);
  const last = s.log().at(-1);
  assert.deepEqual([last.event, last.path, last.bytes, last.session], ['deleted', s.out, size, 'A']);
  assert.deepEqual(s.cli().folders, []);
});

test('a live worktree that is not being retired keeps its folder', () => {
  const s = built();
  const [f] = s.cli('--delete').folders;
  assert.match(f.reason, /not being retired/);
  assert.ok(fs.existsSync(path.join(s.out, 'debug', 'app.exe')));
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
  confirm({ dir: session.out, source: session.tree, session: 'B' }, session.env);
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
  for (const [name, line] of [['config.toml', (d) => `[build]\ntarget-dir = '${d}'\n`], ['config.toml', (d) => `[build]\nbuild-dir = '${d}'\n`], ['config', () => 'build = { target-dir = "../out/build" }\n']]) {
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
  s.hook('PreToolUse', 'CARGO_TARGET_DIR="$D/build" cargo build', { cwd: tree2 });
  s.kept(/tree2 built into a folder that could not be read/);
  git(s.main, 'worktree', 'remove', tree2);
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('whatever form a command in another worktree has, the folder it names is kept', () => {
  const s = built();
  const tree2 = s.second();
  const x = s.out.replaceAll('\\', '/');
  const wrapped = [
    `timeout 600 cargo build --target-dir ${x}`, `time cargo build --target-dir ${x}`, `nice -n 5 cargo build --target-dir=${x}`, `sccache cargo build --target-dir ${x}`,
    `for i in 1 2; do cargo test --target-dir ${x}; done`, `if true; then cargo build --target-dir ${x}; fi`, `{ cargo build --target-dir ${x}; }`, `! cargo build --target-dir ${x}`,
    `env -u FOO CARGO_TARGET_DIR=${x} cargo build`, `declare -x CARGO_TARGET_DIR=${x}; cargo build`, `npx tauri build -- --target-dir ${x}`, `cargo-nextest run --target-dir ${x}`,
    `cmake -S . \\\n -B ${x}`, `cmake --build ${x}`, `cd ../out/build && cmake --build .`, `cd ${x} && cmake ../../tree2`, `(cd ../out/build && make)`, `cd ../out && ninja -C build`,
    `bash -c "cargo build --target-dir ${x}"`, `cargo build --config 'build.target-dir="${x}"'`, `cat > b.sh <<EOF\ncargo build --target-dir ${x}\nEOF\nbash b.sh`, `CARGO_BUILD_BUILD_DIR=${x} cargo build`,
    'timeout 600 cargo build --target-dir "$Q"', `bash -c 'cargo build --target-dir "$Q"'`, `cd ../out && timeout 600 npx cargo build --target-dir build`,
  ].map((c) => ['Bash', c]);
  const power = [
    `$r = cargo build --target-dir ${x}`, `\${env:CARGO_TARGET_DIR} = "${x}"; cargo build`, `Set-Item env:CARGO_TARGET_DIR ${x}; cargo build`,
    `$env:CARGO_TARGET_DIR = Join-Path ../out build; cargo build`,
    `$env:CARGO_TARGET_DIR = (Join-Path ../out build); cargo build`, `$d = Join-Path ../out build; cargo build --target-dir $d`,
  ].map((c) => ['PowerShell', c]);
  for (const [tool, command] of [...wrapped, ...power]) {
    const before = new Set(fs.readdirSync(recordsDir(s.env)));
    s.hook('PreToolUse', command, { cwd: tree2, tool });
    const [f] = s.retire().folders;
    assert.equal(f.status, 'kept', command);
    assert.match(f.reason, command.includes(x) ? /also named by another/ : /also named by another|could not be read from its command/, command);
    for (const n of fs.readdirSync(recordsDir(s.env))) if (!before.has(n)) fs.unlinkSync(path.join(recordsDir(s.env), n));
  }
  // Text that builds nothing marks nothing, and neither does a folder whose name only starts the same.
  for (const command of [`git commit -m "cargo --target-dir ${x}"`, `rg -- --target-dir ${x}`, `echo CARGO_TARGET_DIR=${x}`, `timeout 9 cargo build --target-dir ${x}-2`, 'unset CARGO_TARGET_DIR', 'ls "$CARGO_TARGET_DIR"']) s.hook('PreToolUse', command, { cwd: tree2 });
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('a build into an unknown folder from an unknown work tree keeps every older folder', () => {
  const s = built();
  s.hook('PreToolUse', 'cd "$W" && cargo build --target-dir "$Q"', { cwd: root });
  s.kept(/a work tree that is not known built into a folder that could not be read/);
  // No age shows that the other work tree stopped using it.
  const [mine, unknown] = [false, true].map((u) => readRecords(s.env).find((r) => Boolean(r.unknown) === u));
  saveRecord({ ...mine, at: Date.now() - 60 * 86_400_000 });
  saveRecord({ ...unknown, at: Date.now() - 50 * 86_400_000 });
  s.kept(/not known built/);
  // It was made after that command, so the command cannot mean it.
  saveRecord({ ...mine, at: Date.now() - 40 * 86_400_000 });
  assert.equal(s.retire().folders[0].status, 'deleted');
  assert.deepEqual(readRecords(s.env), [], 'a record that keeps nothing any more is dropped');
  // From inside another checkout the build is not charged to that checkout.
  const other = built();
  other.hook('PreToolUse', 'cd "$W" && cargo build --target-dir "$Q"');
  other.kept(/not known built/);
});

test('a build into an unknown folder in a live checkout of another repository keeps the older folders', () => {
  const s = built();
  s.hook('PreToolUse', 'cargo build --target-dir "$Q"', { cwd: setup().main });
  s.kept(/main built into a folder that could not be read/);
});

test('a file in another worktree that names the folder keeps it, tracked, new or ignored', () => {
  const files = [['b.sh', '#!/bin/sh\ncargo build --target-dir "$ROOT/BUILD"\n'], ['.vscode/settings.json', '{"dir": "F:\\\\x\\\\build"}'], ['.env', 'D=/out/build'], ['ci.ps1', "Join-Path $root 'build'"]];
  for (const [name, text] of files) {
    const s = built();
    const tree2 = s.second();
    write(path.join(s.main, '.git', 'info', 'exclude'), '.vscode/\n.env\n');
    write(path.join(tree2, name), text);
    s.kept(/a file in another worktree names it/);
    write(path.join(tree2, name), text.replace(/build(?=["']|$)/i, 'build-2'));
    assert.equal(s.retire().folders[0].status, 'deleted', name);
  }
  const broken = built();
  const dot = path.join(broken.second(), '.git');
  fs.unlinkSync(dot); // a hidden file: Windows refuses to write over it
  fs.writeFileSync(dot, 'gitdir: nowhere');
  broken.kept(/could not be searched/);
});

test('a Cargo build in another worktree that takes the folder from the environment keeps it', () => {
  const s = built();
  const tree2 = s.second();
  s.env.CARGO_TARGET_DIR = s.out;
  s.hook('PreToolUse', 'cargo build', { cwd: tree2 });
  delete s.env.CARGO_TARGET_DIR;
  s.kept(/also named by another/);
});

test('a command that names the folder while it is being judged keeps it', () => {
  const s = built();
  const { run } = s;
  s.run = (cmd, ...rest) => {
    if (!['git', 'gh'].includes(cmd)) s.note({ source: s.main, session: 'B' }); // the list of processes is the last check
    return run(cmd, ...rest);
  };
  s.kept(/also named by another/);
  assert.deepEqual(fs.readdirSync(path.dirname(s.out)), ['build']);
  assert.ok(fs.existsSync(path.join(s.out, 'debug', 'app.exe')));
});

test('without the list of shared caches, or with a line of it that cannot be read, nothing is deleted', () => {
  const s = built();
  const file = path.join(s.at, 'storage.md');
  const dry = () => JSON.parse(s.cli('--worktree', s.tree).out);
  fs.unlinkSync(file);
  assert.match(dry().storage, /not read: .* does not exist/);
  const refused = s.retire();
  assert.equal(refused.code, 2);
  assert.match(refused.out, /neither the build root nor the shared caches are known/);
  assert.equal(s.cli('--storage', file).code, 2);
  write(file, 'Keep the build root small.\n**Shared cache:** `x`\n');
  assert.match(dry().storage, /0 shared caches, 0 build roots; not understood: Keep.*; not understood: \*\*Shared/);
  assert.equal(s.retire().code, 2);
  assert.ok(fs.existsSync(s.out));
  write(file, `- Shared cache: \`${path.join(s.at, 'c')}\`, \`${s.out}\`\n1. Build root: \`${path.dirname(s.out)}\`\n`);
  assert.match(dry().storage, /read: 2 shared caches, 1 build roots$/);
  s.kept(/shared cache/);
  write(file, '# Storage\n');
  s.kept(/no build root is configured/);
  s.storage(path.dirname(s.out));
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('a build root that is a drive, or holds a worktree, allows nothing', () => {
  for (const pick of [(s) => path.parse(s.at).root, (s) => s.at]) {
    const s = built();
    s.storage(pick(s));
    s.kept(/is a drive, or holds a worktree/);
  }
});

test('the record of another session for its own worktree is not touched', () => {
  const s = built();
  const tree2 = s.second();
  const theirs = path.join(s.at, 'out', 'theirs');
  s.note({ dir: theirs, source: tree2, session: 'B' });
  s.fill(theirs);
  assert.deepEqual(s.retire().folders.map((f) => [f.path, f.status]), [[s.out, 'deleted']]);
  assert.ok(fs.existsSync(path.join(theirs, 'debug', 'app.exe')));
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
  fs.unlinkSync(path.join(s.out, 'debug', 'link')); // a junction or a symbolic link: the link alone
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
  assert.ok(fs.existsSync(path.join(source, 'debug', 'app.exe')));
});

test('a parent replaced by a junction makes the path another folder', () => {
  const s = setup();
  s.note();
  const source = path.join(s.at, 'source');
  s.fill(path.join(source, 'build'));
  link(source, path.dirname(s.out));
  s.kept(/leads to another folder/);
  assert.ok(fs.existsSync(path.join(source, 'build', 'debug', 'app.exe')));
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
    s.storage(path.join(s.main, name));
    s.out = path.join(s.main, name, 'build');
    s.note({ dir: s.out });
    s.fill();
    s.kept(/inside another work tree/);
  }
});

test('the build root, a folder around it and one outside it are kept; one inside it is deleted', () => {
  const at = (rootOf) => {
    const s = built();
    s.storage(rootOf(s));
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

test("a folder without Cargo's own marker is only listed", () => {
  const cases = [
    ['main.c', 'x'], ['CACHEDIR.TAG', 'x'], ['CMakeCache.txt', 'x'], ['.rustc_info.json', '{}'],
    ['CACHEDIR.TAG', CARGO_TAG.replace('created by cargo', 'created by hand')], ['CACHEDIR.TAG/a', CARGO_TAG], ['debug/CACHEDIR.TAG', CARGO_TAG],
  ];
  for (const [name, text] of cases) {
    const s = setup();
    s.note();
    write(path.join(s.out, name), text);
    s.seen();
    s.kept(/no marker/);
  }
  const empty = setup();
  empty.note();
  fs.mkdirSync(empty.out, { recursive: true });
  empty.seen();
  empty.kept(/no marker/);
});

test('a build folder that holds any file Cargo does not write is kept, wherever it lies', () => {
  const s = built();
  const holds = (name, text = 'x') => {
    const file = path.join(s.out, name);
    write(file, text);
    s.kept(/holds something Cargo does not write/);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
    fs.unlinkSync(file);
  };
  const cases = [
    'src/main.rs', 'Cargo.toml', 'my-notes.txt', 'results/run1.csv', 'other-1a2b3c4d/.rustc_info.json', 'bin/main.rs', 'debug/CACHEDIR.TAG', 'x/CMakeCache.txt',
    'tmp/Cargo.toml', 'tmp/src/main.rs', 'tmp/a/b/Cargo.toml', 'debug/tool/Cargo.toml', 'debug/one.py', 'debug/deps/a/b/c/lib.RS', 'package/mine/main.rs', 'doc/guide.md', 'release/NOTES', 'debug/a/out/x.c',
    'debug/fix.patch', 'debug/shader.wgsl', 'debug/page.html', 'tmp/plan.toml', 'release/results.csv', 'release/data/app.sqlite',
    'tmp/run.txt', 'debug/app.sqlite', 'debug/notes', 'debug/other.exe', 'debug/deps/results.csv', 'debug/examples/plan', 'debug/.fingerprint/app-0123456789abcdef/a.csv',
    'debug/incremental/app-1x/s-a-b/notes.txt', 'debug/build/ssl-0123456789abcdef/notes', 'debug/build/mine/out/x.c', 'debug/build/ssl-0123456789abcdef/out/x.c',
    // A time stamp or another number may look like Cargo's hash.
    'results/run-2026122812000000', 'results/model-0123456789abcdef.a', 'notes/todo-0123456789abcdef', 'debug/app-2026122812000000', 'debug/deps/app-2026122812000000', 'debug/notes/todo-0123456789abcdef', 'runs/build/ssl-0123456789abcdef/output',
    'doc/page.html', 'doc/data.js', 'package/app-1.0.0/src/fix.rs', 'criterion/run/estimates.json', 'cargo-timings/notes.html',
  ];
  for (const name of cases) holds(name);
  holds('debug/main.d', 'void main() { writeln("x"); }\n'); // the language, not dep-info
  assert.equal(s.retire().folders[0].status, 'deleted', 'each file alone was the reason');
  // Put beside a build script's output after the script had ended.
  const late = built();
  write(path.join(late.out, UNIT, 'root-output'));
  fs.utimesSync(path.join(late.out, UNIT, 'root-output'), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  write(path.join(late.out, UNIT, 'out', 'mine.c'));
  late.kept(/does not write \(.*mine\.c\)/);
});

test('everything Cargo writes itself, in both of its layouts, does not keep the folder', () => {
  const s = built();
  const [hash, page] = ['0123456789abcdef', '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="generator" content="rustdoc">'];
  const rule = 'debug/deps/x: src/lib.rs\n\nsrc/lib.rs:\n';
  const files = {
    '.rustc_info.json': '{}', '.doctrine-owner': 'T-1', 'x86_64-pc-windows-msvc/CACHEDIR.TAG': CARGO_TAG, 'x86_64-pc-windows-msvc/dist/.cargo-lock': '',
    [`x86_64-pc-windows-msvc/dist/.fingerprint/app-${hash}/dep-test-lib-app`]: 'x', [`debug/.fingerprint/app-${hash}/run-build-script-build-script-build.json`]: '{}', [`debug/.fingerprint/app-${hash}/invoked.timestamp`]: '',
    [`debug/deps/libapp-${hash}.rlib`]: 'x', [`debug/deps/app-${hash}`]: 'x', [`debug/deps/app-${hash}.d`]: rule, [`debug/deps/app-${hash}.app.1a2b-cgu.0.rcgu.o`]: 'x',
    'debug/deps/my_tool.d': rule, 'debug/my-tool.exe': 'x', 'debug/my_tool.pdb': 'x', [`debug/examples/show-${hash}.exe`]: 'x', [`debug/examples/show-${hash}.d`]: rule,
    'debug/incremental/app-1x2y/s-abc-def-ghi/dep-graph.bin': 'x', 'debug/incremental/app-1x2y/s-abc-def-ghi/1z2y3x.o': 'x', 'debug/incremental/app-1x2y/s-abc-def.lock': '',
    [`${UNIT}/out/ssl/CMakeLists.txt`]: 'x', [`${UNIT}/out/bind.rs`]: 'x', [`${UNIT}/root-output`]: 'x', [`${UNIT}/stderr`]: '',
    [`debug/build/zip/${hash}/fingerprint/lib-zip`]: 'x', [`debug/build/zip/${hash}/out/libzip-${hash}.rlib`]: 'x', [`debug/build/zip/${hash}/out/zip-${hash}.d`]: rule,
    [`debug/build/ring/${hash}/out/x.c`]: 'x', [`debug/build/ring/${hash}/run/root-output`]: 'x', [`debug/build/ring/${hash}/run/stdout`]: '',
    'doc/src/app/lib.rs.html': page, 'doc/search-index.js': 'x', 'doc/static.files/SourceSerif4-LICENSE-a2cfd9d5.md': 'x', 'package/app-1.0.0.crate': 'x', 'cargo-timings/cargo-timing.html': 'x',
  };
  s.again(() => Object.entries(files).forEach(([name, text]) => write(path.join(s.out, name), text)));
  fs.mkdirSync(path.join(s.out, 'tmp'));
  const [f] = s.retire().folders;
  assert.equal(f.status, 'deleted', f.reason);
});

test('a folder whose dep-info shows another work tree, or none, is kept without any record of that use', () => {
  const s = built();
  s.depInfo(s.second(), s.out, 'other');
  s.kept(/built from sources outside its worktree \(.*tree2/);
  const env = built(); // a library's dep-info has relative paths, but may name the package's folder
  [env.tree, env.second()].forEach((tree, i) => write(path.join(env.out, 'debug', 'deps', `lib-${i}123456789abcdef.d`), `x.rlib: src/lib.rs\n\n# env-dep:CARGO_MANIFEST_DIR=${tree.replaceAll('\\', '\\\\')}\n`));
  env.kept(/built from sources outside its worktree \(.*tree2/);
  const none = built();
  write(path.join(none.out, 'debug', 'app.d'), 'debug/app.exe: src/main.rs\n');
  none.kept(/shows from which worktree/);
  const tools = built();
  tools.env.CARGO_HOME = path.join(tools.at, 'cargo home');
  tools.again(() => tools.depInfo(path.join(tools.at, 'cargo home', 'registry'), tools.out, 'dep'));
  assert.equal(tools.retire().folders[0].status, 'deleted');
});

test('a build that no recorded command ran keeps the folder, before or after the last recorded one', async () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 60));
  const hash = 'fedcba9876543210';
  /** `cargo check` of a workspace package from another worktree: no absolute path, so only the time shows it. */
  const foreign = (s) => {
    const files = { [`debug/deps/app-${hash}.d`]: `debug/deps/libapp-${hash}.rmeta: src/lib.rs\n\nsrc/lib.rs:\n`, [`debug/deps/libapp-${hash}.rmeta`]: 'x', [`debug/.fingerprint/app-${hash}/invoked.timestamp`]: '' };
    for (const [name, text] of Object.entries(files)) write(path.join(s.out, name), text);
  };
  const last = built();
  last.second();
  await pause();
  foreign(last);
  last.kept(/used while no recorded command ran/);
  const between = built();
  between.second();
  await pause();
  foreign(between);
  await pause();
  between.again(() => between.files());
  between.kept(/used while no recorded command ran/);
  const own = built();
  await pause();
  own.again(() => foreign(own));
  assert.equal(own.retire().folders[0].status, 'deleted', 'the same files from a recorded command');
});

test('each command ends its own run, and one that never ended keeps the folder', () => {
  const s = built();
  const command = `cargo build --target-dir "${s.out}"`;
  const use = (event, id, text = command) => s.hook(event, text, { id });
  use('PreToolUse', 'one');
  use('PreToolUse', 'two');
  use('PostToolUse', 'one');
  s.kept(/no known end/);
  use('PostToolUseFailure', 'two');
  const program = `"${path.join(s.out, 'debug', 'app.exe')}"`; // only uses the folder
  use('PreToolUse', 'three', program);
  s.kept(/no known end/);
  use('PostToolUse', 'three', program);
  const relative = 'cd sub && cargo build --target-dir ../../out/build';
  s.hook('PreToolUse', relative, { id: 'four' });
  s.hook('PostToolUse', relative, { id: 'four', cwd: path.join(s.tree, 'sub') }); // the shell stays where the command went
  const lists = () => fs.readdirSync(recordsDir(s.env)).filter((n) => n.endsWith('.open'));
  assert.deepEqual(lists(), []);
  for (const [id, days] of [['old', 8], ['new', 0]]) {
    const file = path.join(recordsDir(s.env), `${id}.open`);
    write(file, '[]');
    fs.utimesSync(file, new Date(), new Date(Date.now() - days * 86_400_000));
  }
  assert.equal(s.retire().folders[0].status, 'deleted');
  assert.deepEqual(lists(), ['new.open']);
});

test('a use recorded under another plugin installation is seen', () => {
  const s = setup();
  const home = path.join(s.at, 'home');
  const hook = (event, env, cwd) => {
    const from = { ...s.env, HOME: home, USERPROFILE: home, ...env };
    delete from.DOCTRINE_DATA_DIR;
    const input = { hook_event_name: event, tool_name: 'Bash', tool_input: { command: `cargo check --target-dir "${s.out}"` }, tool_response: { stdout: '', stderr: '' }, session_id: 'S', cwd };
    const r = spawnSync(process.execPath, [path.join(HOOKS_DIR, event === 'PreToolUse' ? 'git-guard.mjs' : 'output-trim.mjs')], { input: JSON.stringify(input), env: from, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const data = (name) => ({ CLAUDE_PLUGIN_DATA: path.join(s.at, 'plugins', name) });
  hook('PreToolUse', data('doctrine-imperium-doctrine'), s.tree);
  s.files();
  hook('PostToolUse', data('doctrine-imperium-doctrine'), s.tree);
  const run = () => {
    const env = { ...s.env, HOME: home, USERPROFILE: home, ...data('doctrine-imperium-doctrine') };
    delete env.DOCTRINE_DATA_DIR;
    const script = path.resolve(import.meta.dirname, '..', '..', 'scripts', 'build-folders.mjs');
    return JSON.parse(execFileSync(process.execPath, [script, '--checkout', s.main, '--integration', 'main', '--hardware-root', s.locks, '--storage', path.join(s.at, 'storage.md'), '--worktree', s.tree], { env, encoding: 'utf8' })).folders;
  };
  assert.equal(run()[0].status, 'would delete');
  const tree2 = s.second();
  hook('PreToolUse', data('doctrine-inline'), tree2);
  assert.match(run()[0].reason, /also named by another/);
});

/** Do `act` while the running processes are listed for the `nth` time, which is after the content was read. */
const whileListing = (s, act, nth = 1) => {
  const { run } = s;
  let n = 0;
  s.run = (cmd, ...rest) => {
    const listed = run(cmd, ...rest);
    if (!['powershell', 'ps'].includes(cmd) || (n += 1) !== nth) return listed;
    return act(listed) ?? listed;
  };
  return s;
};
const beside = (s) => fs.readdirSync(path.dirname(s.out)).filter((n) => n.includes('.deleting-')).map((n) => path.join(path.dirname(s.out), n));

test('what is written into the folder after its content was read keeps it, back in its place', () => {
  const app = (s) => path.join(s.out, 'debug', 'app.exe');
  const cases = {
    'a source': (s) => write(path.join(s.out, 'src', 'main.rs'), 'fn main() {}'),
    'a build of another worktree': (s) => s.depInfo(s.other, s.out, 'other'),
    'other text of the same length': (s) => write(app(s), '54321'),
    'other text of the same length and time': (s) => {
      const { atime, mtime } = fs.statSync(app(s));
      write(app(s), '54321');
      fs.utimesSync(app(s), atime, mtime);
    },
    'an empty folder': (s) => { fs.mkdirSync(path.join(s.out, 'mine')); },
    'a link': (s) => link(path.join(s.out, 'debug'), path.join(s.out, 'latest')),
    'a file less': (s) => fs.unlinkSync(path.join(s.out, 'debug', 'app.d')),
  };
  for (const [name, act] of Object.entries(cases)) {
    const s = built();
    s.other = s.second();
    let left;
    whileListing(s, () => { act(s); left = fs.readdirSync(s.out, { recursive: true }).sort(); });
    s.kept(/changed while it was being judged/);
    assert.deepEqual(fs.readdirSync(s.out, { recursive: true }).sort(), left, name);
    assert.deepEqual(beside(s), [], name);
  }
});

test('a command of the same worktree that starts while the folder is judged keeps it', () => {
  const s = built();
  whileListing(s, () => { s.note(); });
  s.kept(/used it while it was being judged/);
  assert.deepEqual(beside(s), []);
  s.kept(/no known end/); // its run was not lost
});

test('where a rename does not refuse open files, the processes are asked again after it, and the content after them', () => {
  const open = built();
  open.refuses = false;
  whileListing(open, () => ({ ok: true, out: `/bin/x\n${path.join(beside(open)[0], 'debug', 'app.exe')}` }), 2);
  open.kept(/a running process uses it/);
  assert.deepEqual(beside(open), []);
  const wrote = built();
  wrote.refuses = false;
  whileListing(wrote, () => write(path.join(beside(wrote)[0], 'src', 'main.rs')), 2);
  wrote.kept(/changed while it was being judged/);
  assert.ok(fs.existsSync(path.join(wrote.out, 'src', 'main.rs')));
  const quiet = built();
  quiet.refuses = false;
  assert.equal(quiet.retire().folders[0].status, 'deleted');
});

test('a folder whose place was taken stays beside it and is never taken for a half deleted one', () => {
  const s = built();
  s.refuses = false;
  whileListing(s, () => { write(path.join(beside(s)[0], 'debug', 'notes'), 'mine'); write(path.join(s.out, 'new.txt')); }, 2);
  s.kept(/changed while it was being judged.*its place is taken/);
  const [aside] = beside(s);
  s.kept(/its place is taken/);
  assert.equal(fs.readFileSync(path.join(aside, 'debug', 'notes'), 'utf8'), 'mine');
  fs.rmSync(s.out, { recursive: true });
  s.kept(/holds something Cargo does not write \(.*notes\)/);
  assert.deepEqual(beside(s), []);
});

test('a run that ended between the rename and the last check deletes nothing unchecked: the next one starts again', () => {
  const s = built();
  s.again(() => write(path.join(s.out, 'debug', 'notes'), 'mine'));
  const aside = `${s.out}.deleting-1`;
  saveRecord({ ...readRecords(s.env)[0], aside });
  fs.renameSync(s.out, aside);
  assert.match(s.cli('--worktree', s.tree).folders[0].reason, /an interrupted run moved it/);
  assert.ok(fs.existsSync(aside), 'listing moves nothing');
  s.kept(/holds something Cargo does not write \(.*notes\)/);
  assert.equal(fs.readFileSync(path.join(s.out, 'debug', 'notes'), 'utf8'), 'mine');
  fs.unlinkSync(path.join(s.out, 'debug', 'notes'));
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('a folder that was moved aside is handled before another record of its place, whichever comes first', () => {
  for (const name of ['0.json', 'zz.json']) for (const deleting of [undefined, true]) {
    const s = built();
    const aside = `${s.out}.deleting-1`;
    saveRecord({ ...readRecords(s.env)[0], aside, deleting });
    fs.renameSync(s.out, aside);
    const second = s.second();
    s.hook('PreToolUse', `cargo build --target-dir "${s.out}"`, { cwd: second });
    s.files();
    s.hook('PostToolUse', `cargo build --target-dir "${s.out}"`, { cwd: second });
    const other = readRecords(s.env).find((r) => r.branch === 'second');
    fs.renameSync(other.file, path.join(recordsDir(s.env), name)); // the order of the file names is chance
    const list = (...args) => s.cli(...args).folders.map((f) => [f.branch, f.status, f.reason]);
    if (deleting) { // what is left of the old folder and the new one in its place are each listed; both worktrees are there
      assert.deepEqual(s.cli('--delete').folders.map((f) => [f.branch, f.path, f.status]), [['work', aside, 'kept'], ['second', s.out, 'kept']]);
      assert.ok([aside, s.out].every((dir) => fs.existsSync(path.join(dir, 'debug', 'app.exe'))));
      continue;
    }
    assert.match(list('--delete')[0][2], /it lies at .*deleting-1, because its place is taken/);
    fs.rmSync(s.out, { recursive: true });
    assert.match(list()[0][2], /an interrupted run moved it to .*deleting-1/);
    assert.match(list('--delete')[0][2], /also named by another worktree/);
    assert.ok(fs.existsSync(path.join(s.out, 'debug', 'app.exe')), 'back in its place');
    assert.deepEqual(beside(s), []);
  }
});

test('a worktree of another repository is never judged with the branches of this one', () => {
  const theirs = built({ merged: false });
  const here = setup();
  const ask = () => main(['--checkout', here.main, '--integration', 'origin/main', '--hardware-root', theirs.locks, '--worktree', theirs.tree, '--delete'], { env: theirs.env, run: theirs.run, storage: path.join(theirs.at, 'storage.md') });
  for (const gone of [false, true]) {
    if (gone) git(theirs.main, 'worktree', 'remove', theirs.tree);
    const [f] = JSON.parse(ask().out).folders;
    assert.equal(f.status, 'kept');
    assert.match(f.reason, /belongs to another repository/);
    assert.ok(fs.existsSync(path.join(theirs.out, 'debug', 'app.exe')));
  }
  theirs.kept(/not shown as merged/);
});

test('a command the host reports as denied never ran: its run is dropped, and it made nothing', () => {
  const s = setup();
  const command = `cargo build --target-dir "${s.out}"`;
  s.hook('PreToolUse', command, { id: 'denied' });
  s.hook('PermissionDenied', command, { id: 'denied' });
  s.hook('PreToolUse', command, { id: 'ran' });
  s.files();
  s.hook('PostToolUse', command, { id: 'ran' });
  const [f] = s.retire().folders;
  assert.equal(f.status, 'deleted', f.reason);
  const byHand = setup();
  const same = `cargo build --target-dir "${byHand.out}"`;
  byHand.hook('PreToolUse', same, { id: 'denied' });
  byHand.files();
  byHand.hook('PermissionDenied', same, { id: 'denied' });
  byHand.kept(/not known to be the folder/);
});

test('a refused deletion leaves the record as it was: later use from another worktree is seen', { skip: !WINDOWS && 'only Windows refuses the move' }, () => {
  for (const use of ['inherited', 'cmake --build', 'program']) {
    const s = built();
    const tree2 = s.second();
    const fd = fs.openSync(path.join(s.out, 'debug', 'app.exe'), 'r');
    try { s.kept(/in use or locked/); } finally { fs.closeSync(fd); }
    if (use === 'inherited') s.env.CARGO_TARGET_DIR = s.out;
    s.hook('PreToolUse', { inherited: 'cargo build', 'cmake --build': `cmake --build "${s.out}"`, program: `"${path.join(s.out, 'debug', 'app.exe')}"` }[use], { cwd: tree2 });
    delete s.env.CARGO_TARGET_DIR;
    s.kept(/also named by another/);
  }
});

test('a place aside counts only while it is there', () => {
  const s = built();
  const [rec] = readRecords(s.env);
  saveRecord({ ...rec, aside: `${s.out}.deleting-1` }); // written, but the move never happened or was undone
  s.hook('PreToolUse', `cmake --build "${s.out}"`, { cwd: s.second() });
  s.kept(/also named by another/);
});

test('a command in another worktree that uses the folder by its path, or may get it from the environment, keeps it', () => {
  const s = built();
  const tree2 = s.second();
  const x = s.out.replaceAll('\\', '/');
  const forms = [
    `cargo test && ${x}/debug/app.exe`, `${x}/debug/app.exe --version`, `cp a.csv ${x}/debug/`, '../out/build/debug/app.exe', 'cd ../out && ./build/debug/app.exe', 'cd ../out/build/debug && ./app.exe',
    '"$W/out/build/debug/app.exe"', `npm test -- --app=${x}/debug/app.exe`,
  ].map((c) => [c, {}]);
  forms.push(['./app.exe', { cwd: path.join(s.out, 'debug') }], ['npm run tauri build', { env: true }], ['./compile.sh', { env: true }], ['npm start', { env: true }]);
  const clean = () => fs.readdirSync(recordsDir(s.env)).filter((n) => n.endsWith('.json'));
  const before = clean();
  for (const [command, { cwd = tree2, env }] of forms) {
    if (env) s.env.CARGO_TARGET_DIR = s.out;
    s.hook('PreToolUse', command, { cwd });
    delete s.env.CARGO_TARGET_DIR;
    const [f] = s.retire().folders;
    assert.equal(f.status, 'kept', command);
    assert.match(f.reason, /also named by another/, command);
    for (const n of clean()) if (!before.includes(n)) fs.unlinkSync(path.join(recordsDir(s.env), n));
  }
  for (const command of ['git status', `ls ${x}`, 'npm run build', 'cat ../out/other/a']) s.hook('PreToolUse', command, { cwd: tree2 });
  assert.equal(s.retire().folders[0].status, 'deleted');
});

test('the list of names only saves reading: without it, or with half a line, a use is still seen', () => {
  for (const text of [null, '["', '\n["x.json",null,null]\n[1']) {
    const s = built();
    const list = path.join(recordsDir(s.env), 'names.list');
    if (text === null) fs.unlinkSync(list); else fs.writeFileSync(list, text);
    s.hook('PreToolUse', `"${path.join(s.out, 'debug', 'app.exe')}"`, { cwd: s.second() });
    s.kept(/also named by another/);
  }
});

test('a worktree that was moved, or whose repository cannot be read, is not gone', () => {
  const unknown = () => {
    const s = built();
    const tree2 = s.second();
    s.hook('PreToolUse', 'cargo build --target-dir "$Q"', { cwd: tree2 });
    return [s, tree2];
  };
  const [s, tree2] = unknown();
  git(s.main, 'worktree', 'move', tree2, path.join(s.at, 'tree3'));
  s.kept(/could not be read from its command/);
  s.kept(/could not be read from its command/); // the first run did not drop the record
  git(s.main, 'worktree', 'remove', path.join(s.at, 'tree3'));
  assert.equal(s.retire().folders[0].status, 'deleted');
  const [away] = unknown();
  const [rec] = readRecords(away.env).filter((r) => r.unknown);
  saveRecord({ ...rec, worktree: path.join(away.at, 'no', 'tree'), repo: path.join(away.at, 'no', 'repo'), admin: path.join(away.at, 'no', 'repo', 'worktrees', 'tree') });
  away.kept(/could not be read from its command/);
  const own = built();
  git(own.main, 'worktree', 'move', own.tree, path.join(own.at, 'moved'));
  git(path.join(own.at, 'moved'), 'switch', '--detach');
  own.kept(/Git does not show that its worktree was removed/);
});

test('a moved worktree is still searched for files that name the folder', () => {
  const s = built();
  const other = setup();
  record({ dir: path.join(other.at, 'out', 'own'), source: other.tree, session: 'B' }, s.env);
  write(path.join(other.tree, 'build.sh'), `T=${s.out.replaceAll('\\', '/')}\n`);
  git(other.main, 'worktree', 'move', other.tree, path.join(other.at, 'moved'));
  s.kept(/a file in another worktree names it \(.*moved/);
});

test('a build root line permits only what stands there alone', () => {
  const s = built();
  const other = path.join(s.at, 'else');
  for (const line of [`Build root: \`${other}\` (never clean \`${path.dirname(s.out)}\`)`, `Build root: \`${path.dirname(s.out)}\` until May`, `Build root: not \`${path.dirname(s.out)}\``]) {
    write(path.join(s.at, 'storage.md'), `${line}\n`);
    assert.equal(s.retire().code, 2, line);
    assert.ok(fs.existsSync(s.out));
    assert.equal(s.cli('--worktree', s.tree).folders[0].status, 'kept', line);
  }
  s.storage(`${other}\`, \`${path.dirname(s.out)}`);
  assert.equal(s.retire().folders[0].status, 'deleted');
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
  background.kept(/not known to be the folder/); // nothing tells when it ended, or whether it did
  const later = built();
  later.hook('PreToolUse', command(later));
  later.hook('PostToolUse', command(later), { run_in_background: true });
  later.kept(/no known end/);
});

/** One command line of the worktree: the hooks before and after it, and between them `act`, whose last step builds. */
const chained = (s, command, act, extra) => {
  s.hook('PreToolUse', command, extra);
  act();
  s.hook('PostToolUse', command, extra);
};
const commit = (s, name) => { write(path.join(s.tree, `${name}.txt`)); git(s.tree, 'add', '.'); git(s.tree, 'commit', '-m', name); return git(s.tree, 'rev-parse', 'HEAD'); };
/** The worktree and its branch are gone; a merged pull request held these commits. */
const gone = (s, ...merged) => {
  git(s.main, 'worktree', 'remove', '--force', s.tree);
  git(s.main, 'branch', '-D', 'work');
  s.pulls = [{ headRefOid: merged.at(-1), commits: merged.map((oid) => ({ oid })) }];
};
/** Kept both while the worktree is retired and after it was removed. */
const keptAlways = (s, reason) => {
  s.kept(reason);
  git(s.main, 'worktree', 'remove', '--force', s.tree);
  s.kept(reason);
};

test('a command that switches the branch before it builds keeps the folder, also when it switches back', () => {
  for (const back of [false, true]) for (const first of [false, true]) {
    const s = first ? setup() : built();
    chained(s, `git switch -c next && git commit -m n && cargo build --target-dir "${s.out}"${back ? ' && git switch work' : ''}`, () => {
      git(s.tree, 'switch', '-c', 'next');
      commit(s, 'next');
      s.files();
      if (back) git(s.tree, 'switch', 'work');
    });
    if (back) keptAlways(s, /more than one branch/);
    else {
      git(s.main, 'worktree', 'remove', s.tree);
      s.kept(/more than one branch/);
    }
  }
  // A branch change that leaves no line in the log of HEAD is seen too.
  const quiet = built();
  chained(quiet, `git symbolic-ref HEAD refs/heads/main; cargo build --target-dir "${quiet.out}"; git symbolic-ref HEAD refs/heads/work`, () => {
    git(quiet.tree, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    quiet.files();
    git(quiet.tree, 'symbolic-ref', 'HEAD', 'refs/heads/work');
  });
  keptAlways(quiet, /more than one branch/);
});

test('a command that commits before it builds is judged by its own commits, not by the one before it', () => {
  const run = (merged, act = (s) => { commit(s, 'later'); s.files(); }) => {
    const s = built({ merged: false });
    const one = git(s.tree, 'rev-parse', 'HEAD');
    chained(s, `git commit -m later && cargo build --target-dir "${s.out}"`, () => act(s));
    const end = git(s.tree, 'rev-parse', 'HEAD');
    gone(s, ...merged(one, end));
    return s;
  };
  run((one) => [one]).kept(/no merged pull request .* holds/);
  assert.equal(run((one, end) => [one, end]).retire().folders[0].status, 'deleted');
  // Built from a commit that the same command took back: the branch ends where it began, or before that.
  run((one) => [one], (s) => { commit(s, 'later'); s.files(); git(s.tree, 'reset', '--hard', 'HEAD~1'); }).kept(/no merged pull request .* holds/);
  run((one, end) => ['x', end], (s) => { s.files(); git(s.tree, 'reset', '--hard', 'HEAD~1'); }).kept(/no merged pull request .* holds/);
});

test('the first commit of a branch, made by the command that builds, needs no pull request that holds the base', () => {
  const s = setup();
  const base = git(s.main, 'rev-parse', 'main');
  git(s.tree, 'reset', '--hard', base);
  let end;
  chained(s, `git commit -m later && cargo build --target-dir "${s.out}"`, () => { end = commit(s, 'later'); s.files(); });
  gone(s, end);
  const [f] = s.retire().folders;
  assert.equal(f.status, 'deleted', f.reason);
});

test('a merged branch whose command committed and built still loses its folder', () => {
  const s = built();
  chained(s, `git commit -m later && cargo build --target-dir "${s.out}"`, () => { commit(s, 'later'); s.files(); });
  s.kept(/not shown as merged/);
  git(s.main, 'merge', '--no-ff', '-m', 'again', 'work');
  git(s.main, 'push', 'origin', 'main');
  const [f] = s.retire().folders;
  assert.equal(f.status, 'deleted', f.reason);
});

test('a command that only uses the folder, was denied or overlaps a build does not hide the commit it was built from', () => {
  const after = (act) => {
    const s = built({ merged: false });
    const one = git(s.tree, 'rev-parse', 'HEAD');
    const name = `cargo build --target-dir "${s.out}"`;
    act(s, name);
    gone(s, one);
    s.kept(/no merged pull request .* holds/);
  };
  const later = (s, name) => {
    chained(s, name, () => { commit(s, 'later'); s.files(); }, { id: 'later' });
    git(s.tree, 'reset', '--hard', 'HEAD~1');
  };
  after((s, name) => { later(s, name); chained(s, `"${path.join(s.out, 'debug', 'app.exe')}"`, () => {}, { id: 'use' }); });
  after((s, name) => { later(s, name); s.hook('PreToolUse', name, { id: 'no' }); s.hook('PermissionDenied', name, { id: 'no' }); });
  after((s, name) => {
    s.hook('PreToolUse', name, { id: 'other' });
    later(s, name);
    s.hook('PostToolUse', name, { id: 'other' });
  });
});

test('when Git does not show what a command did to the branch, the folder is kept', () => {
  const log = (s) => path.join(git(s.tree, 'rev-parse', '--absolute-git-dir'), 'logs', 'HEAD');
  const cases = [
    (s) => { fs.rmSync(log(s)); s.files(); },
    (s) => { fs.truncateSync(log(s), 0); s.files(); },
    (s) => { commit(s, 'later'); fs.writeFileSync(log(s), fs.readFileSync(log(s), 'utf8').replaceAll(/\b\w{40} /g, '')); s.files(); },
    (s) => { git(s.main, 'update-ref', 'refs/heads/work', 'main'); s.files(); }, // from another worktree
  ];
  for (const act of cases) {
    const s = built();
    chained(s, `cargo build --target-dir "${s.out}"`, () => act(s));
    git(s.main, 'worktree', 'remove', '--force', s.tree);
    s.kept(/does not show from which commits/);
  }
  const none = setup();
  fs.rmSync(log(none));
  chained(none, `cargo build --target-dir "${none.out}"`, () => none.files());
  none.kept(/does not show from which commits/);
  const left = built(); // the command itself removed the worktree
  chained(left, `cargo build --target-dir "${left.out}"; cd ../main; git worktree remove ../tree`, () => { left.files(); git(left.main, 'worktree', 'remove', left.tree); });
  left.kept(/does not show from which commits/);
});

/** Merge the branch `work` as it is now, and push. */
const land = (s) => { git(s.main, 'merge', '--no-ff', '-m', 'land', 'work'); git(s.main, 'push', 'origin', 'main'); };
/** One recorded build of the worktree, through the hooks. */
const build = (s, act = () => s.files()) => chained(s, `cargo build --target-dir "${s.out}"`, act);
/** Built from a commit that `act` then leaves to another branch; `work` without it is merged. */
const split = (act) => {
  const s = setup({ merged: false });
  const one = git(s.tree, 'rev-parse', 'HEAD');
  commit(s, 'extra');
  build(s);
  act(s);
  git(s.tree, 'reset', '--hard', one);
  land(s);
  return { s, one };
};
const OF_NEXT = /built from a commit of next, which is not merged/;

test('a merged branch does not take the build of a commit that lives on another unmerged branch', () => {
  const trial = setup({ merged: false });
  git(trial.tree, 'switch', '-c', 'next');
  commit(trial, 'next');
  git(trial.tree, 'switch', 'work');
  chained(trial, `git merge --ff-only next && cargo build --target-dir "${trial.out}"; git reset --hard ORIG_HEAD`, () => {
    git(trial.tree, 'merge', '--ff-only', 'next');
    trial.files();
    git(trial.tree, 'reset', '--hard', 'ORIG_HEAD');
  });
  land(trial);
  keptAlways(trial, OF_NEXT);

  keptAlways(split((s) => git(s.tree, 'branch', 'next')).s, OF_NEXT);
  // Only the remote has it: also under the branch's own name, that branch is not merged there.
  keptAlways(split((s) => git(s.tree, 'push', 'origin', 'work:next')).s, /built from a commit of origin\/next, which is not merged/);
  keptAlways(split((s) => git(s.tree, 'push', 'origin', 'work')).s, /built from a commit of origin\/work, which is not merged/);
  // Another worktree works on it without a branch.
  keptAlways(split((s) => git(s.main, 'worktree', 'add', '--detach', path.join(s.at, 'loose'), 'work')).s, /built from a commit of the worktree .*loose, which is not merged/);

  const again = setup({ merged: false });
  build(again);
  git(again.main, 'worktree', 'remove', again.tree);
  git(again.main, 'branch', '-m', 'work', 'next');
  git(again.main, 'switch', '-c', 'work');
  write(path.join(again.main, 'new.txt'));
  git(again.main, 'add', '.');
  git(again.main, 'commit', '-m', 'new');
  git(again.main, 'switch', 'main');
  land(again);
  again.kept(OF_NEXT);
});

test('a later command that builds nothing does not hide the commit of another unmerged branch', () => {
  const { s, one } = split((x) => git(x.tree, 'branch', 'next'));
  chained(s, `cargo metadata --target-dir "${s.out}"`, () => {});
  keptAlways(s, OF_NEXT);
  git(s.main, 'branch', '-D', 'work');
  s.pulls = [{ headRefOid: one, commits: [{ oid: one }] }];
  s.kept(OF_NEXT);
});

test('when Git cannot say which branches hold a commit it was built from, the folder is kept', () => {
  for (const name of ['rev-list', 'for-each-ref']) {
    const { s } = split(() => {});
    const run = s.run;
    s.run = (cmd, args, opts) => (args[0] === name && !args.includes('--first-parent') ? { ok: false, out: 'no' } : run(cmd, args, opts));
    s.kept(/could not say which branches hold/);
    s.run = run;
    assert.equal(s.retire().folders[0].status, 'deleted', 'the commit was only taken back');
  }
});

test('a merged branch loses its folder after a rebase, and with an unmerged branch stacked on it', () => {
  const deleted = (s) => { const [f] = s.retire().folders; assert.equal(f.status, 'deleted', f.reason); };
  const rebased = setup({ merged: false });
  build(rebased);
  write(path.join(rebased.main, 'other.txt'));
  git(rebased.main, 'add', '.');
  git(rebased.main, 'commit', '-m', 'other');
  git(rebased.tree, 'rebase', 'main');
  land(rebased);
  deleted(rebased);

  const stacked = () => {
    const s = setup({ merged: false });
    build(s);
    git(s.tree, 'switch', '-c', 'next');
    commit(s, 'next');
    git(s.tree, 'switch', 'work');
    return s;
  };
  for (const removed of [false, true]) {
    const s = stacked();
    land(s);
    if (removed) git(s.main, 'worktree', 'remove', s.tree);
    deleted(s);
  }
  // A squash merge leaves the commits outside the base; the pull request holds them, with the branch or without it.
  for (const without of [false, true]) {
    const s = stacked();
    const one = git(s.tree, 'rev-parse', 'HEAD');
    if (without) gone(s, one); else s.pulls = [{ headRefOid: one }];
    deleted(s);
  }
});

test('a folder moved into the named place was not made by the command; one it made again was', async () => {
  const s = setup();
  const theirs = path.join(s.at, 'theirs');
  s.files(theirs);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const moved = `mv "${theirs}" "${s.out}" && cargo build --target-dir "${s.out}"`;
  s.hook('PreToolUse', moved);
  fs.mkdirSync(path.dirname(s.out), { recursive: true });
  fs.renameSync(theirs, s.out);
  s.hook('PostToolUse', moved);
  s.kept(/not known to be the folder/);
  const again = built();
  const command = `rm -rf "${again.out}"; cargo build --target-dir "${again.out}"`;
  again.hook('PreToolUse', command);
  fs.renameSync(again.out, path.join(again.at, 'old')); // keeps the inode in use, so the new folder has another one
  again.files();
  again.hook('PostToolUse', command);
  assert.equal(again.retire().folders[0].status, 'deleted');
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
    assert.ok(fs.existsSync(path.join(s.out, 'debug', 'app.exe')), label);
    const ended = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await ended;
  }
});

test('an open file keeps the whole folder', () => {
  const s = built();
  const fd = fs.openSync(path.join(s.out, 'debug', 'app.exe'), 'r');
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
  const deep = path.join(s.out, UNIT, 'out', ...Array.from({ length: 12 }, (_, i) => `${i}`.padEnd(30, 'n')));
  s.again(() => { write(path.join(deep, 'file.o')); write(path.join(s.out, UNIT, 'root-output')); });
  assert.ok(deep.length > 300);
  fs.chmodSync(path.join(s.out, 'debug', 'app.exe'), 0o444);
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
  s.again(() => {
    for (let d = 0; d < 40; d += 1) for (let f = 0; f < 100; f += 1) write(path.join(s.out, UNIT, 'out', `${d}`, `${f}`));
    write(path.join(s.out, UNIT, 'root-output'));
  });
  const script = path.resolve(import.meta.dirname, '..', '..', 'scripts', 'build-folders.mjs');
  const child = spawn(process.execPath, [script, '--checkout', s.main, '--integration', 'main', '--hardware-root', s.locks, '--storage', path.join(s.at, 'storage.md'), '--worktree', s.tree, '--delete'], { env: s.env, stdio: 'ignore' });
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

test('--record notes a use the guard does not see: such a folder is only listed, and one of another worktree is shared', () => {
  const use = (s, source) => assert.equal(main(['--record', s.out, '--checkout', source, '--session', 'B'], { env: s.env }).code, 0);
  const s = setup();
  use(s, s.tree);
  assert.ok(!fs.existsSync(s.out));
  s.files();
  s.kept(/not known to be the folder/);
  const shared = built();
  use(shared, shared.main);
  shared.kept(/also named by another/);
});

test('what a command names', () => {
  const cwd = path.join(root, 'w');
  const abs = (n) => path.join(root, n);
  const of = (command, shell) => readCommand(command, { cwd, shell }).found;
  assert.deepEqual(of(`T="${root}"; CARGO_TARGET_DIR="$T/b" cargo build`), [{ dir: abs('b'), source: cwd }]);
  assert.deepEqual(of('cd sub && cargo build --target-dir=../b'), [{ dir: path.join(cwd, 'b'), source: path.join(cwd, 'sub') }]);
  assert.deepEqual(of('cmake -S src -B ../b'), [{ dir: abs('b'), source: path.join(cwd, 'src') }]);
  assert.deepEqual(of(`$env:CARGO_TARGET_DIR='${abs('b')}'; cargo build`, 'powershell'), [{ dir: abs('b'), source: cwd }]);
  assert.deepEqual(of(`$env:CARGO_TARGET_DIR = '${abs('b')}'; cargo build`, 'powershell'), [{ dir: abs('b'), source: cwd }]);
  assert.deepEqual(of(`(cd x && true); CARGO_TARGET_DIR="${abs('b')}" cargo build`), [{ dir: abs('b'), source: null }]);
  for (const text of ['echo CARGO_TARGET_DIR=/x', 'git commit -m "cargo --target-dir /x"', '$env:CARGO_TARGET_DIR=$null', 'CARGO_TARGET_DIR= cargo build', 'rg -- --target-dir']) assert.deepEqual(of(text, text.startsWith('$env') ? 'powershell' : 'bash'), [], text);
  assert.deepEqual(of('CARGO_TARGET_DIR=$UNKNOWN/x cargo build'), [{ dir: null, source: cwd }]);
  // A worktree's own folder is recorded in these forms too, so it is cleaned up.
  for (const text of ['timeout 600 cargo build --target-dir ../b', 'for i in 1 2; do cargo test --target-dir=../b; done', `env -u FOO CARGO_TARGET_DIR="${abs('b')}" cargo build`, `npx tauri build -- --target-dir "${abs('b')}"`, 'cmake -S . \\\n -B ../b']) assert.deepEqual(of(text), [{ dir: abs('b'), source: cwd }], text);
  assert.deepEqual(of('$r = cargo build --target-dir ../b', 'powershell'), [{ dir: abs('b'), source: cwd }]);
  assert.deepEqual(of('cmake --build ../b'), [{ dir: abs('b'), source: cwd, used: true }]);
  assert.equal(of("[Environment]::SetEnvironmentVariable('CARGO_TARGET_DIR', 'F:/b'); cargo build", 'powershell')[0].dir, null);
  // Where a relative path starts is not known here.
  for (const text of ['npx tauri build -- --target-dir ../b', '(cd x && true); cargo build --target-dir ../b', 'if x; then cd y; fi; cargo build --target-dir ../b', 'cargo -C sub build --target-dir ../b']) assert.equal(of(text)[0].dir, null, text);
  assert.deepEqual(of(`env -C ../t cargo build --target-dir "${abs('b')}"`), [{ dir: abs('b'), source: null }]);
});
