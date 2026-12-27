// A commit in a test repository starts no background maintenance (tests/quiet-git.mjs).
import '../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../quiet-git.mjs';

test('a commit starts no maintenance with the inherited test configuration', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'quiet-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet', dir]);
  const commit = spawnSync('git', [
    '-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    'commit', '--quiet', '--allow-empty', '-m', 'a',
  ],
    { env: { ...process.env, GIT_TRACE: '1' }, encoding: 'utf8' });
  assert.equal(commit.status, 0, commit.stderr);
  assert.match(commit.stderr, /built-in: git commit/);
  assert.doesNotMatch(commit.stderr, /maintenance run|\bgc --auto/);
});
