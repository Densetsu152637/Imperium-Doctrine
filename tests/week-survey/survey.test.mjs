// The end-of-week survey (scripts/week-survey.mjs) against real git repositories in a temporary folder: branch
// classification, the retire sweep being a dry run, bounded lists, the memory index count, recorded processes, and
// the read-only guarantee (no ref, file or worktree changes). Remote-tracking refs are made with update-ref, so
// nothing is pushed and no remote is configured.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { main, USAGE } from '../../scripts/week-survey.mjs';
import { boundedSize, branchReport, defaultPidExists, diskReport, memoryReport, processReport, readBounded, survey, sweepReport, worktreeReport } from '../../scripts/week-survey/survey.mjs';
import { runCommand } from '../../scripts/retire.mjs';
import '../quiet-git.mjs';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const SCRIPT = path.resolve(import.meta.dirname, '../../scripts/week-survey.mjs');
const runCli = (args) => execFileSync(process.execPath, [SCRIPT, ...args], { env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** Run the CLI in-process; returns { code, report } (report parsed when the output is JSON). */
const cli = (args, deps) => {
  const r = main(args, deps);
  let report = null;
  try { report = JSON.parse(r.out); } catch { report = null; }
  return { code: r.code, out: r.out, report };
};

let root;
let repo;
let memory;

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'week-survey-'));
  repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  write(path.join(repo, 'a.txt'), 'a');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  const main0 = git(repo, 'rev-parse', 'HEAD');
  // pushed: one commit that a remote has; local-only: one commit no remote has; both are ahead of the integration ref.
  git(repo, 'checkout', '-q', '-b', 'pushed');
  write(path.join(repo, 'b.txt'), 'b');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'b');
  const pushedHead = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'checkout', '-q', '-b', 'local-only');
  write(path.join(repo, 'c.txt'), 'c');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'c');
  git(repo, 'checkout', '-q', 'main');
  // Remote-tracking refs stand in for a remote; no remote is configured, so nothing can be pushed.
  git(repo, 'update-ref', 'refs/remotes/origin/main', main0);
  git(repo, 'update-ref', 'refs/remotes/origin/pushed', pushedHead);
  memory = path.join(root, 'MEMORY.md');
  write(memory, '# Index\n- [One](one.md) first\n- [Two](two.md) second\nnot an entry\n');
});

after(() => fs.rmSync(root, { recursive: true, force: true }));

describe('branch classification', () => {
  test('unpushed means no remote has the commits; aheadOfIntegration means the integration ref lacks them', () => {
    const r = branchReport(runCommand, repo, 'origin', 50);
    assert.equal(r.ok, true);
    assert.equal(r.value.integration, 'origin/main');
    assert.deepEqual(r.value.unpushed.items, [{ branch: 'local-only', commits: 1 }]);
    assert.deepEqual(r.value.aheadOfIntegration.items.map((x) => x.branch).sort(), ['local-only', 'pushed']);
    assert.equal(r.value.unreviewed, undefined);
  });

  test('lists are bounded and say so', () => {
    const r = branchReport(runCommand, repo, 'origin', 1);
    assert.equal(r.value.aheadOfIntegration.total, 2);
    assert.equal(r.value.aheadOfIntegration.items.length, 1);
    assert.equal(r.value.aheadOfIntegration.truncated, true);
  });

  test('an integration ref that does not resolve is a Result error, not a throw', () => {
    const r = branchReport(runCommand, repo, 'nosuchremote', 50);
    assert.equal(r.ok, false);
    assert.match(r.error, /does not resolve/);
  });
});

describe('memory index', () => {
  test('counts the entry lines only', () => {
    const r = memoryReport(memory);
    assert.deepEqual(r, { ok: true, value: { entries: 2, pruneAt: 50, pruneDue: false } });
  });

  test('pruning is due above 50 entries', () => {
    const big = path.join(root, 'BIG.md');
    write(big, Array.from({ length: 51 }, (_, i) => `- [E${i}](e${i}.md) d`).join('\n'));
    const r = memoryReport(big);
    assert.equal(r.value.entries, 51);
    assert.equal(r.value.pruneDue, true);
  });

  test('a missing file is an error section', () => {
    const r = memoryReport(path.join(root, 'missing.md'));
    assert.equal(r.ok, false);
  });

  test('a file over the byte cap is refused, not read partially', () => {
    const f = path.join(root, 'cap.txt');
    write(f, 'abcdefghijklmnop');
    assert.equal(readBounded(f, 4).ok, false);
    assert.equal(readBounded(f, 64).value, 'abcdefghijklmnop');
  });
});

describe('processes root started', () => {
  test('reports whether each recorded pid exists, using the injected check', () => {
    const rec = path.join(root, 'procs.json');
    write(rec, JSON.stringify({ processes: [{ pid: 101, purpose: 'dev server' }, { pid: 202, purpose: 'watcher' }] }));
    const existing = new Set([101]);
    const r = processReport(rec, 50, (pid) => existing.has(pid));
    assert.equal(r.value.pidsExisting, 1);
    assert.deepEqual(r.value.items.map((e) => [e.pid, e.pidExists]), [[101, true], [202, false]]);
  });

  test('an invalid entry is marked, not counted alive, and a bad file is an error', () => {
    const rec = path.join(root, 'bad-entry.json');
    write(rec, JSON.stringify([{ pid: 'x' }, { pid: 0 }]));
    const r = processReport(rec, 50, () => true);
    assert.equal(r.value.pidsExisting, 0);
    assert.ok(r.value.items.every((e) => e.valid === false));
    const notJson = path.join(root, 'notjson.json');
    write(notJson, '{');
    assert.equal(processReport(notJson, 50).ok, false);
  });

  test('the default check sees this process as existing and a non-existent pid as not', () => {
    assert.equal(defaultPidExists(process.pid), true);
    assert.equal(defaultPidExists(4000000), false);
  });
});

describe('worktrees, sizes and disk', () => {
  test('boundedSize sums files and stops at its entry cap', () => {
    const dir = path.join(root, 'sized');
    write(path.join(dir, 'x', 'one.bin'), '1234');
    write(path.join(dir, 'two.bin'), '12');
    const full = boundedSize(dir, 1000);
    assert.equal(full.bytes, 6);
    assert.equal(full.truncated, false);
    const cut = boundedSize(dir, 2);
    assert.equal(cut.truncated, true);
  });

  test('worktreeReport lists the primary checkout with its size', () => {
    const r = worktreeReport(runCommand, repo, 50);
    assert.equal(r.ok, true);
    assert.equal(r.value.items[0].primary, true);
    assert.ok(r.value.bytesTotal > 0);
  });

  test('diskReport gives free and total bytes for a path', () => {
    const [d] = diskReport([root]);
    assert.equal(d.status, 'ok');
    assert.ok(d.freeBytes > 0 && d.totalBytes >= d.freeBytes);
  });
});

describe('the retire sweep and read-only guarantee', () => {
  test('the sweep is a dry run: a merged worktree is reported as would-retire and left in place', () => {
    const wt = path.join(root, 'wt-merged');
    git(repo, 'worktree', 'add', '-q', '-b', 'wt-merged', wt, 'main');
    write(path.join(wt, 'target', 'debug', 'big.bin'), 'b'.repeat(2048));
    const refsBefore = git(repo, 'for-each-ref', '--format=%(refname) %(objectname)');
    const r = cli(['--repo', repo, '--memory-index', memory]);
    assert.equal(fs.existsSync(path.join(wt, 'target', 'debug', 'big.bin')), true, 'build output must survive');
    assert.equal(git(repo, 'for-each-ref', '--format=%(refname) %(objectname)'), refsBefore, 'no ref may move or be deleted');
    const sweep = r.report.repositories[0].retireSweep;
    assert.equal(sweep.status, 'ok');
    assert.ok(sweep.records.items.some((x) => x.path.endsWith('wt-merged')), 'the sweep must classify the worktree');
    git(repo, 'worktree', 'remove', '--force', wt);
    git(repo, 'branch', '-q', '-D', 'wt-merged');
  });

  test('the whole run prints JSON with every section and deletes nothing', () => {
    const out = runCli(['--repo', repo, '--memory-index', memory, '--max', '5']);
    const report = JSON.parse(out);
    assert.equal(report.schema, 'week-survey/1');
    assert.equal(report.repositories[0].branches.status, 'ok');
    assert.equal(report.repositories[0].retireSweep.status, 'ok');
    assert.equal(report.memoryIndex.entries, 2);
    assert.equal(report.processes.status, 'not-given');
    assert.equal(fs.existsSync(path.join(repo, 'a.txt')), true);
  });
});

describe('usage and failures', () => {
  test('--help exits 0 and prints the usage text, through the real CLI', () => {
    assert.match(runCli(['--help']), /usage: node scripts\/week-survey\.mjs/);
    assert.equal(main(['--help']).code, 0);
    assert.equal(main(['--help']).out, USAGE);
  });

  test('usage errors exit 2 without a report', () => {
    assert.equal(cli([]).code, 2);
    assert.equal(cli(['--repo', repo, '--max', '0']).code, 2);
    assert.equal(cli(['--repo', repo, '--max', '501']).code, 2);
    assert.equal(cli(['--repo', repo, '--bogus']).code, 2);
    assert.match(cli([]).out, /give at least one --repo/);
  });

  test('a failing section is reported as an error and the rest still print, exit 1', () => {
    const notRepo = path.join(root, 'not-a-repo');
    fs.mkdirSync(notRepo);
    const r = cli(['--repo', notRepo, '--repo', repo, '--memory-index', path.join(root, 'missing.md')]);
    assert.equal(r.code, 1);
    assert.equal(r.report.repositories[0].branches.status, 'error');
    assert.equal(r.report.repositories[1].branches.status, 'ok');
    assert.equal(r.report.memoryIndex.status, 'error');
  });

  test('survey never throws when git cannot run at all', () => {
    const broken = () => ({ ok: false, out: 'git: not found' });
    const { failed, report } = survey({ repos: [repo], drives: [root], remote: 'origin', processRecord: null, memoryIndex: null, max: 5 }, { run: broken, cwd: repo });
    assert.equal(failed, true);
    assert.equal(report.repositories[0].branches.status, 'error');
    assert.equal(report.repositories[0].worktrees.status, 'error');
  });
});

describe('review of round 1 findings', () => {
  test('F1: the pointer command with all three flags evaluates the memory and process sections', () => {
    const rec = path.join(root, 'procs-f1.json');
    write(rec, JSON.stringify({ processes: [{ pid: process.pid, purpose: 'this test' }] }));
    const r = cli(['--repo', repo, '--memory-index', memory, '--process-record', rec]);
    assert.equal(r.report.processes.status, 'ok');
    assert.equal(r.report.processes.pidsExisting, 1);
    assert.equal(r.report.memoryIndex.status, 'ok');
    assert.equal(r.report.memoryIndex.entries, 2);
  });

  test('F2: one walk budget is shared by every worktree, and rows past it are listed unsized', () => {
    const many = path.join(root, 'many');
    fs.mkdirSync(many);
    const mrepo = path.join(many, 'repo');
    fs.mkdirSync(mrepo);
    git(mrepo, 'init', '-q', '-b', 'main');
    write(path.join(mrepo, 'f.txt'), 'f');
    git(mrepo, 'add', '-A');
    git(mrepo, 'commit', '-q', '-m', 'init');
    for (let i = 0; i < 30; i++) git(mrepo, 'worktree', 'add', '-q', '-b', `wt${i}`, path.join(many, `wt${i}`), 'main');
    const r = worktreeReport(runCommand, mrepo, 10, { left: 60 });
    assert.equal(r.ok, true);
    assert.ok(r.value.entriesVisited <= 60, `visited ${r.value.entriesVisited}`);
    assert.ok(r.value.items.some((x) => x.sized === false), 'a row past the budget must be unsized');
    assert.equal(r.value.total, 31);
    assert.equal(r.value.items.length, 10);
    assert.equal(r.value.truncated, true);
  });

  test('F3: the sweep and branches use the same remote when it is not origin', () => {
    const calls = [];
    const recording = (cmd, args, opts) => { calls.push(args.join(' ')); return runCommand(cmd, args, opts); };
    git(repo, 'update-ref', 'refs/remotes/upstream/main', 'main');
    const { report } = survey({ repos: [repo], drives: [root], remote: 'upstream', processRecord: null, memoryIndex: null, max: 5 }, { run: recording, cwd: repo });
    git(repo, 'update-ref', '-d', 'refs/remotes/upstream/main');
    assert.equal(report.repositories[0].branches.status, 'ok');
    assert.equal(report.repositories[0].branches.integration, 'upstream/main');
    assert.ok(calls.some((c) => c.includes('refs/remotes/upstream/HEAD')), 'branches or sweep must read the upstream HEAD');
    assert.ok(!calls.some((c) => /origin/.test(c)), 'no call may name origin');
  });

  test('F4: a record of 150 entries is truncated and says how many were evaluated', () => {
    const rec = path.join(root, 'many-procs.json');
    write(rec, JSON.stringify(Array.from({ length: 150 }, (_, i) => ({ pid: 1000 + i, purpose: 'p' }))));
    const r = processReport(rec, 50, () => false);
    assert.equal(r.value.total, 150);
    assert.equal(r.value.evaluated, 100);
    assert.equal(r.value.truncated, true);
    assert.equal(r.value.items.length, 50);
    assert.equal(r.value.itemsTruncated, true);
  });

  test('F5: a sweep whose git output names no worktree is a Result error, not a throw', () => {
    const empty = () => ({ ok: true, out: '' });
    const r = sweepReport(repo, 5, repo, empty, 'origin');
    assert.equal(r.ok, false);
    assert.match(r.error, /retire sweep/);
  });
});

describe('no section throws', () => {
  test('a runner that throws becomes section errors, and the report still prints', () => {
    const thrower = () => { throw new Error('boom'); };
    const { failed, report } = survey({ repos: [repo], drives: [root], remote: 'origin', processRecord: null, memoryIndex: null, max: 5 }, { run: thrower, cwd: repo });
    assert.equal(failed, true);
    assert.equal(report.repositories[0].branches.status, 'error');
    assert.match(report.repositories[0].branches.error, /boom/);
  });
});
