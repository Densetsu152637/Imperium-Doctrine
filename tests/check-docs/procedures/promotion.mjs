import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('../../../', import.meta.url);
const guidePath = 'skills/ci-and-hardware/native-os-ci.md';
const read = (path) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
const guide = read(guidePath);
const start = guide.indexOf('\n### Experimental promotion for new repositories\n');
assert.notEqual(start, -1, 'promotion guidance must have its own section');
const policy = guide.slice(start + 1).split('\n## ')[0];

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function commit(cwd, name, contents) {
  writeFileSync(join(cwd, name), contents);
  git(cwd, 'add', name);
  git(cwd, '-c', 'user.name=Promotion Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', name);
}

test('new-repository guidance initializes experimental from main and keeps main default', (t) => {
  assert.match(policy, /keep `main` as the default/);
  assert.match(policy, /git switch --create experimental origin\/main/);
  assert.match(policy, /git push --set-upstream origin experimental/);
  assert.match(policy, /full main suite[\s\S]*exact current candidate tree/);
  assert.match(policy, /same repository, non-draft PR, base, head and resulting tree/);
  assert.match(policy, /superseded or ambiguous required checks hold the PR/);
  assert.match(policy, /isolated from untrusted PR code/);
  assert.match(policy, /Dependency PRs and other heads are never auto-merged/);

  const base = mkdtempSync(join(tmpdir(), 'doctrine-promotion-fresh-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const remote = join(base, 'remote.git');
  const work = join(base, 'work');
  git(base, 'init', '--bare', remote);
  mkdirSync(work);
  git(work, 'init', '-b', 'main');
  git(work, 'config', 'user.name', 'Promotion Fixture');
  git(work, 'config', 'user.email', 'fixture@example.test');
  commit(work, 'base.txt', 'verified main tip\n');
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'push', '--set-upstream', 'origin', 'main');
  git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(work, 'fetch', 'origin', 'main');
  git(work, 'switch', '--create', 'experimental', 'origin/main');
  git(work, 'push', '--set-upstream', 'origin', 'experimental');

  assert.equal(git(work, 'branch', '--show-current'), 'experimental');
  assert.equal(git(work, 'rev-parse', 'experimental'), git(work, 'rev-parse', 'main'));
  assert.equal(git(remote, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
});

test('recommendation leaves existing experimental history and defaults to owner choice', () => {
  assert.match(policy, /not a migration instruction/);
  assert.match(policy, /keep their current default branch, experimental history, CI placement and opt-out/);
  assert.match(policy, /do not change Doctrine or Models/);
  assert.match(read('skills/operations/release.md'), /protected-branch merge gate, not release evidence/);
});
