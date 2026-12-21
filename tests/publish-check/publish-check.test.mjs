// The publish check against real git repositories in a temporary folder: clean tree, reviewed head, claimed paths,
// pointer against result file, PR body fields, and that nothing is pushed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { main, parse } from '../../scripts/publish-check.mjs';
import { runCheck } from '../../scripts/publish-check/check.mjs';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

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
  origin = path.join(root, 'origin.git');
  repo = path.join(root, 'repo');
  git(root, 'init', '--bare', '-q', origin);
  git(root, 'clone', '-q', origin, repo);
  write(path.join(repo, 'README.md'), 'r');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'push', '-q', 'origin', 'HEAD:main');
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
  test('a clean reviewed head with matching claims and pointer is ready', () => {
    const r = runCheck({ ...base(), pointer: pointer(3, 8, resultFile) });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.value.clean, true);
    assert.equal(r.value.reviewedHeadMatches, true);
    assert.equal(r.value.aheadOfReviewed, 0);
    assert.deepEqual(r.value.pathsClaimedNotInCommit, []);
    assert.deepEqual(r.value.pathsInCommitNotClaimed, []);
    assert.equal(r.value.pointerMatchesFile, true);
    assert.equal(r.value.pushRef, `origin ${reviewed}:refs/heads/feat/x`);
    assert.equal(r.value.ready, true);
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
  });

  test('CLI: --help prints usage and exits 0, not 2', () => {
    const out = []; const errs = [];
    const sink = { log: (s) => out.push(s), error: (s) => errs.push(s) };
    assert.deepEqual(parse(['--help']), { ok: true, help: true });
    assert.equal(main(['--help'], sink), 0);
    assert.match(out[0], /^usage: node scripts\/publish-check\.mjs/);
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
