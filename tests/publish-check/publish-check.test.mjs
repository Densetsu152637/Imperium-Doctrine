// The publish check against real git repositories in a temporary folder: clean tree, reviewed head, claimed paths,
// pointer against result file, PR body fields, and that nothing is pushed.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { parse } from '../../scripts/publish-check.mjs';
import { ATTRIBUTION, checkResult, main } from '../../scripts/publish-check-doctrine.mjs';
import { runCheck as toolCheck } from '../../scripts/publish-check/check.mjs';
import '../quiet-git.mjs';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** The pinned check with what Doctrine's wrapper passes it. */
const runCheck = (options) => toolCheck({ checkResult, attribution: ATTRIBUTION, ...options });

let root;
let repo;
let origin;
let reviewed;
let resultFile;

/** A result file with `passed` of `total` verdicts passing. */
function resultText(passed, total, sha) {
  const verdicts = Array.from({ length: total }, (_, i) => ({ goal: `check ${i + 1}`, pass: i < passed ? true : null, evidence: 'fixture' }));
  const block = { schema: 'doctrine-result/1', task_id: 'T1', status: 'ready for review', verdicts, commits: [sha.slice(0, 7)], paths: ['a.txt'], next_action: { action: 'Review', owner: 'root' }, lessons: [] };
  return `Done.\n\n\`\`\`json\n${JSON.stringify(block, null, 2)}\n\`\`\`\n`;
}
const pointer = (passed, total, file) => `RESULT T1 | ready for review | ${passed}/${total} pass | ${file}${passed < total ? ` | open: check ${passed + 1} (null)` : ''}`;
const base = () => ({ repo, branch: 'feat/x', reviewedHead: reviewed, claimedPaths: ['a.txt'], claimedResult: resultFile });

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-check-'));
  origin = path.join(root, 'origin');
  repo = path.join(root, 'repo');
  git(root, 'init', '-q', origin);
  write(path.join(origin, 'README.md'), 'r');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'init');
  git(root, 'clone', '-q', origin, repo);
  git(repo, 'checkout', '-q', '-b', 'feat/x');
  write(path.join(repo, 'a.txt'), 'a');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'a');
  reviewed = git(repo, 'rev-parse', 'HEAD');
  resultFile = path.join(root, 'T1.r1.md');
  write(resultFile, resultText(3, 8, reviewed));
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe('publish-check', () => {
  test('GIT_DIR and its companions, as inside a hook, do not move the check to another repository', () => {
    const other = path.join(root, 'other');
    git(root, 'init', '-q', other);
    write(path.join(other, 'other.txt'), 'o');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'other');
    const expected = runCheck(base());
    const inherited = { GIT_DIR: path.join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: path.join(other, '.git', 'index') };
    const saved = Object.fromEntries(Object.keys(inherited).map((name) => [name, process.env[name]]));
    Object.assign(process.env, inherited);
    try {
      assert.deepEqual(runCheck(base()), expected);
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
    assert.equal(expected.ok, true, expected.error);
  });

  test('a clean reviewed head with matching claims and pointer is ready', () => {
    const r = runCheck({ ...base(), pointer: pointer(3, 8, resultFile) });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.value.clean, true);
    assert.equal(r.value.reviewedHeadMatches, true);
    assert.equal(r.value.aheadOfReviewed, 0);
    assert.deepEqual(r.value.pathsClaimedNotInCommit, []);
    assert.deepEqual(r.value.pathsInCommitNotClaimed, []);
    assert.equal(r.value.pointerMatchesFile, true);
    assert.equal(r.value.pushRef, 'origin HEAD:refs/heads/feat/x');
    assert.equal(r.value.ready, true);
  });

  test('B5: a push destination requires this checkout, even at the same commit', () => {
    git(repo, 'tag', 'v1');
    git(repo, 'branch', 'other');
    for (const branch of ['v1', 'refs/tags/v1', 'other', reviewed, 'HEAD', 'HEAD~0', 'origin/main']) {
      assert.equal(runCheck({ ...base(), branch }).ok, false, branch);
    }
    git(repo, 'checkout', '-q', '-b', '+feat/x');
    try {
      assert.equal(runCheck({ ...base(), branch: '+feat/x' }).ok, false);
      git(repo, 'checkout', '-q', '--detach', reviewed);
      assert.equal(runCheck(base()).ok, false);
    } finally {
      git(repo, 'checkout', '-q', 'feat/x');
    }
  });

  test('B5: reject options, force and bulk refspecs as either destination component', () => {
    for (const name of ['--all', '--mirror', '--tags', '--force', '-f', '--force-with-lease', '+feat/x',
      'HEAD:refs/tags/v1', 'refs/tags/v1', 'origin --force', 'origin;echo', '*', '']) {
      assert.equal(runCheck({ ...base(), branch: name }).ok, false, name);
      assert.equal(runCheck({ ...base(), remote: name }).ok, false, name);
    }
  });

  test('a named remote still uses the explicit checked-out branch destination', () => {
    const result = runCheck({ ...base(), remote: 'team-fork' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.value.pushRef, 'team-fork HEAD:refs/heads/feat/x');
  });

  test('B2: a pointer count that differs from the result file is not a match', () => {
    const r = runCheck({ ...base(), pointer: pointer(4, 8, resultFile) });
    assert.equal(r.value.pointerMatchesFile, false);
    assert.match(r.value.pointerProblem, /counts differ/);
    assert.equal(r.value.ready, false);
  });

  test('B3: a claimed path absent from the commit is listed, and an unclaimed changed path too', () => {
    const r = runCheck({ ...base(), claimedPaths: ['a.txt', 'CHANGELOG.md'] });
    assert.deepEqual(r.value.pathsClaimedNotInCommit, ['CHANGELOG.md']);
    assert.equal(r.value.ready, false);
    const s = runCheck({ ...base(), claimedPaths: [] });
    assert.deepEqual(s.value.pathsInCommitNotClaimed, ['a.txt']);
    assert.equal(s.value.ready, false);
  });

  test('a dirty tree is not clean', () => {
    write(path.join(repo, 'stray.txt'), 's');
    const r = runCheck(base());
    fs.rmSync(path.join(repo, 'stray.txt'));
    assert.equal(r.value.clean, false);
    assert.equal(r.value.ready, false);
  });

  test('B1: a head past the reviewed head is not ready', () => {
    write(path.join(repo, 'b.txt'), 'b');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'b');
    try {
      const r = runCheck({ ...base(), claimedPaths: ['a.txt', 'b.txt'] });
      assert.equal(r.value.reviewedHeadMatches, false);
      assert.equal(r.value.aheadOfReviewed, 1);
      assert.equal(r.value.ready, false);
    } finally {
      git(repo, 'reset', '-q', '--hard', reviewed);
    }
  });

  test('PR body fields are checked when a body file is given', () => {
    const good = path.join(root, 'good.md');
    const bad = path.join(root, 'bad.md');
    write(good, 'Adds a.\n\nValidation: tests pass.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n');
    write(bad, 'Adds a.\n');
    const g = runCheck({ ...base(), prBody: good });
    assert.deepEqual(g.value.prBodyFields.map((f) => f.ok), [true, true, true]);
    assert.equal(g.value.ready, true);
    const b = runCheck({ ...base(), prBody: bad });
    assert.deepEqual(b.value.prBodyFields.filter((f) => !f.ok).map((f) => f.field), ['validation', 'attribution']);
    assert.equal(b.value.ready, false);
  });

  test('errors come back as Results, not exceptions', () => {
    assert.equal(runCheck({}).ok, false);
    assert.equal(runCheck({ ...base(), branch: 'nope' }).ok, false);
    assert.equal(runCheck({ ...base(), reviewedHead: 'deadbeef' }).ok, false);
    const missing = runCheck({ ...base(), claimedResult: path.join(root, 'missing.md') });
    assert.equal(missing.value.pointerMatchesFile, false);
  });

  test('check mode never pushes', () => {
    runCheck(base());
    assert.equal(git(origin, 'branch', '--list', 'feat/x'), '');
  });

  test('CLI: parse maps flags, main returns exit codes and prints bounded JSON', () => {
    const argv = ['--repo', repo, '--branch', 'feat/x', '--reviewed-head', reviewed, '--result', resultFile, '--claimed-path', 'a.txt'];
    assert.deepEqual(parse(argv).value.claimedPaths, ['a.txt']);
    assert.equal(parse(['--bogus']).ok, false);
    const out = []; const errs = [];
    const sink = { log: (s) => out.push(s), error: (s) => errs.push(s) };
    assert.equal(main(argv, sink), 0);
    assert.equal(JSON.parse(out[0]).ready, true);
    assert.equal(main([...argv.slice(0, 8), '--claimed-path', 'zzz'], sink), 1);
    assert.equal(main([], sink), 2);
    assert.equal(main([...argv, '--remote=--mirror'], sink), 2);
    assert.equal(out.length, 2);
  });

  test('CLI: --help prints usage and exits 0, not 2', () => {
    const out = []; const errs = [];
    const sink = { log: (s) => out.push(s), error: (s) => errs.push(s) };
    assert.deepEqual(parse(['--help']), { ok: true, help: true });
    assert.equal(main(['--help'], sink), 0);
    assert.match(out[0], /^usage: node scripts\/publish-check-doctrine\.mjs/);
    assert.deepEqual(errs, []);
  });

  test('a check without a PR body or pointer lists them as unchecked; a full check lists none', () => {
    const bare = runCheck(base());
    assert.deepEqual(bare.value.unchecked, ['prBody', 'pointer']);
    const bodyFile = path.join(root, 'body.md');
    write(bodyFile, 'Body.\n\nValidation: tests pass.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n');
    const full = runCheck({ ...base(), pointer: pointer(3, 8, resultFile), prBody: bodyFile });
    assert.equal(full.ok, true, full.error);
    assert.equal(full.value.unchecked, undefined);
  });
});
