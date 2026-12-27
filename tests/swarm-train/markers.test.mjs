// swarm-train.mjs in a temporary repository: valid, stale and damaged markers, merged as Git says it, and progress age.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { mark, status } from '../../scripts/swarm-train.mjs';

const base = mkdtempSync(join(tmpdir(), 'swarm-train-'));
after(() => rmSync(base, { recursive: true, force: true }));
const repo = join(base, 'repo');
const state = join(base, 'state');
const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const commit = (file) => {
  writeFileSync(join(repo, file), file);
  git('add', file);
  git('commit', '-qm', file);
  return git('rev-parse', 'HEAD');
};
mkdirSync(repo);
git('init', '-q', '-b', 'main');
commit('base');
git('checkout', '-qb', 'node/a');
const a = commit('a');
git('checkout', '-qb', 'node/b', 'main');
const b = commit('b');
git('checkout', '-qb', 'swarm/x', 'main');
git('merge', '-q', '--no-ff', '-m', 'join a', 'node/a');
const head = git('rev-parse', 'HEAD');
const reply = (name, value) => {
  const file = join(base, `${name}.json`);
  writeFileSync(file, JSON.stringify(value));
  return file;
};

test('status proves markers against Git and prints the resume argument', () => {
  const finding = { severity: 'high', where: 'a:1', scenario: 'breaks', fix: 'f', test: 't' };
  mark({ state, kind: 'built', id: 'a', sha: a, mode: 'zerg' });
  mark({ state, kind: 'built', id: 'b', sha: b });
  mark({ state, kind: 'built', id: 'gone', sha: 'deadbeef' });
  mark({ state, kind: 'review', id: 'a', sha: a, file: reply('ra', { findings: [finding, { ...finding, scenario: 'second' }, { ...finding, scenario: '' }], coveredAll: true }) });
  mark({ state, kind: 'fixed', id: 'critic-a-1', sha: head });
  mark({ state, kind: 'finding', id: 'audit-alpha', sha: head, file: reply('au', { findings: [], coveredAll: true }) });
  mark({ state, kind: 'green', id: 'alpha', sha: head, file: reply('g', { failures: [] }) });
  writeFileSync(join(state, 'built', 'torn.json'), '{"id":');
  writeFileSync(join(state, 'progress.jsonl'), '{}\n');

  const found = status({ state, repo, train: 'swarm/x', name: 'alpha' });
  assert.equal(found.resume.mode, 'zerg');
  assert.deepEqual(Object.keys(found.resume.forests).sort(), ['a', 'b']);
  assert.equal(found.resume.forests.a.merged, true);
  assert.equal(found.resume.forests.a.reviewed, true);
  assert.equal(found.resume.forests.b.merged, false);
  assert.deepEqual(found.resume.findings.map((x) => x.id), ['critic-a-2']);
  assert.deepEqual(found.resume.trains.alpha, { head, audited: head, carried: [] });
  assert.deepEqual(found.damaged, ['built/torn.json']);
  assert.deepEqual(found.stale, ['built/gone.json']);
  assert.ok(found.progressAgeSeconds >= 0);
});

test('mark refuses an unknown kind, a missing commit and a relative state folder', () => {
  assert.throws(() => mark({ state, kind: 'x', id: 'a', sha: a }), /unknown kind/);
  assert.throws(() => mark({ state, kind: 'built', id: 'a', sha: '<head sha>' }), /--sha/);
  assert.throws(() => mark({ state: 'rel', kind: 'built', id: 'a', sha: a }), /absolute/);
});
