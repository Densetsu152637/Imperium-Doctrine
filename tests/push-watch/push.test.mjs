// Real pushes to local remotes: what the watch logs, and that every one of them goes through.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { remoteDigest } from '../../scripts/push-watch/hook/grants.mjs';
import { makeSandbox, tooOld, writeOwnHook } from './sandbox.mjs';

const summary = ({ strict, refs }) => [strict, ...refs.map(({ ref, kind, reason }) => `${ref} ${kind} ${reason}`)];

function installed(t) {
  const box = makeSandbox(t);
  box.install();
  return { box, project: box.repository() };
}

function pushed(box, cwd, args, extra) {
  const done = box.push(cwd, args, extra);
  assert.deepEqual([done.status, done.stdout, done.stderr], [0, '', ''], 'the push passes and the hook prints nothing');
  return box.records().at(-1);
}

describe('pushes of a process that Claude started', { skip: tooOld }, () => {
  test('each kind is logged with its verdict, and none is refused', (t) => {
    const { box, project } = installed(t);
    const commit = (...args) => box.git(project, 'commit', '-q', '--allow-empty', ...args);
    assert.deepEqual(summary(pushed(box, project, ['origin', 'work'])), ['pass', 'refs/heads/work create ordinary-branch']);
    box.git(project, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    commit('-m', 'second');
    assert.deepEqual(summary(pushed(box, project, ['origin', 'work'])), ['pass', 'refs/heads/work fast-forward ordinary-branch']);
    commit('--amend', '-m', 'changed');
    assert.deepEqual(summary(pushed(box, project, ['--force', 'origin', 'work'])), ['refuse', 'refs/heads/work rewrite not-a-fast-forward']);
    assert.deepEqual(summary(pushed(box, project, ['origin', 'work:main'])), ['refuse', 'refs/heads/main create protected-branch']);
    assert.deepEqual(summary(pushed(box, project, ['origin', 'work:trunk'])), ['refuse', 'refs/heads/trunk create protected-branch']);
    box.git(project, 'tag', '-a', 'v1', '-m', 'one');
    assert.deepEqual(summary(pushed(box, project, ['origin', 'v1', 'work:other'])), ['refuse', 'refs/tags/v1 tag tag', 'refs/heads/other create ordinary-branch']);
    assert.deepEqual(summary(pushed(box, project, ['--delete', 'origin', 'other'])), ['refuse', 'refs/heads/other delete deletes-a-ref']);
    assert.equal(box.records().length, 7);
    const id = box.git(project, 'rev-parse', 'work');
    assert.equal(box.git(box.at('project-remote.git'), 'rev-parse', 'main', 'work', 'trunk'), [id, id, id].join('\n'));
    assert.match(box.cli('report').stdout, /^7 pushes logged [^]*would have refused 5, /);
  });

  test('a record holds the agreed fields and nothing that names the folder, the session or a commit', (t) => {
    const { box, project } = installed(t);
    const record = pushed(box, project, ['origin', 'work:main']);
    assert.ok(Math.abs(Date.parse(record.time) - Date.now()) < 60_000);
    assert.deepEqual(record, {
      schema: 'doctrine-push/1', time: record.time, repository: 'project', remote: 'local:project-remote.git', strict: 'refuse', grant: 'missing',
      refs: [{ ref: 'refs/heads/main', kind: 'create', strict: 'refuse', reason: 'protected-branch' }], refCount: 1, refusedCount: 1,
    });
  });

  test('the default branch is found when the push names the URL, and an unknown one is not assumed harmless', (t) => {
    const { box, project } = installed(t);
    const url = box.at('project-remote.git');
    const next = () => box.git(project, 'commit', '-q', '--allow-empty', '-m', 'next');
    pushed(box, project, ['origin', 'work:trunk']);
    next();
    assert.deepEqual(summary(pushed(box, project, [url, 'work:trunk'])), ['refuse', 'refs/heads/trunk fast-forward default-branch-unknown']);
    box.git(project, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    next();
    assert.deepEqual(summary(pushed(box, project, [url, 'work:trunk'])), ['refuse', 'refs/heads/trunk fast-forward protected-branch']);
  });

  test('a followed branch passes, but is not called ordinary while the default branch is unknown', (t) => {
    const { box, project } = installed(t);
    box.git(project, 'config', 'init.defaultBranch', 'start');
    box.git(project, 'branch', '-q', '-m', 'trunk');
    pushed(box, project, ['-u', 'origin', 'trunk']);
    box.git(project, 'commit', '-q', '--allow-empty', '-m', 'next');
    assert.deepEqual(summary(pushed(box, project, ['origin', 'trunk'])), ['pass', 'refs/heads/trunk fast-forward followed-branch-default-unknown']);
    assert.match(box.cli('report').stdout, /would have refused 0,[^]*\n1 push passed although it may go to the default branch/);
  });

  test('an integration branch named by the session and the first-branch setting are protected', (t) => {
    const { box, project } = installed(t);
    box.git(project, 'config', 'init.defaultBranch', 'start');
    const record = pushed(box, project, ['origin', 'work:release', 'work:start', 'work:topic'], { DOCTRINE_INTEGRATION_BRANCH: 'x, Release' });
    const verdicts = record.refs.map(({ ref, strict }) => `${ref} ${strict}`).sort();
    assert.deepEqual(verdicts, ['refs/heads/release refuse', 'refs/heads/start refuse', 'refs/heads/topic pass']);
  });

  test('an old remote commit that is not here is reported as such', (t) => {
    const { box, project } = installed(t);
    pushed(box, project, ['origin', 'work']);
    const other = box.at('other');
    box.git(box.root, 'clone', '-q', '--branch', 'work', box.at('project-remote.git'), other);
    box.git(other, 'commit', '-q', '--allow-empty', '-m', 'elsewhere');
    pushed(box, other, ['origin', 'work']);
    assert.deepEqual(summary(pushed(box, project, ['--force', 'origin', 'work'])), ['refuse', 'refs/heads/work rewrite old-commit-missing']);
  });

  test('a worktree is logged under the name of its repository', (t) => {
    const { box, project } = installed(t);
    box.git(project, 'worktree', 'add', '-q', '-b', 'topic', box.at('elsewhere'));
    const record = pushed(box, box.at('elsewhere'), ['origin', 'topic']);
    assert.deepEqual([record.repository, record.strict], ['project', 'pass']);
  });

  test('a grant is seen and used once', (t) => {
    const { box, project } = installed(t);
    const url = box.at('project-remote.git');
    const grants = path.join(box.data, 'push-watch', 'grants');
    fs.mkdirSync(grants);
    fs.writeFileSync(path.join(grants, 'one.json'), JSON.stringify({
      schema: 'doctrine-push-grant/1', session: 'test-session', remoteDigest: remoteDigest(url), ref: 'refs/heads/main',
      commit: box.git(project, 'rev-parse', 'work'), created: Date.now(), expires: Date.now() + 100_000,
    }));
    assert.equal(pushed(box, project, ['origin', 'work:topic']).grant, 'not-needed');
    assert.equal(pushed(box, project, ['origin', 'work:main']).grant, 'matched');
    box.git(url, 'update-ref', '-d', 'refs/heads/main');
    assert.equal(pushed(box, project, ['origin', 'work:main']).grant, 'missing');
  });

  test('a push of more refs than a pipe holds is counted whole and logged in part', (t) => {
    const { box, project } = installed(t);
    const head = box.git(project, 'rev-parse', 'work');
    const input = Array.from({ length: 900 }, (_, i) => `create refs/tags/many/tag-with-a-long-name-${i} ${head}\n`).join('');
    assert.equal(box.run('git', ['update-ref', '--stdin'], { cwd: project, input }).status, 0);
    const record = pushed(box, project, ['origin', 'refs/tags/many/*', 'work']);
    assert.deepEqual([record.refCount, record.refusedCount, record.refs.length], [901, 900, 20]);
  });

  test('two pushes at the same moment are both logged', (t) => {
    const { box, project } = installed(t);
    const both = 'git push -q origin work:one & git push -q origin work:two & wait';
    assert.equal(box.run('sh', ['-c', both], { cwd: project, extra: box.claude }).status, 0);
    assert.deepEqual(box.records().map(({ refs }) => refs[0].ref).sort(), ['refs/heads/one', 'refs/heads/two']);
  });

  const shells = [['PowerShell', ['powershell.exe', '-NoProfile', '-Command']], ['cmd', ['cmd.exe', '/d', '/c']], ['sh', ['sh', '-c']]];
  for (const [shell, [program, ...options]] of shells) {
    test(`from ${shell}`, { skip: shell !== 'sh' && process.platform !== 'win32' && 'Windows only' }, (t) => {
      const { box, project } = installed(t);
      const done = box.run(program, [...options, 'git push -q origin work:main'], { cwd: project, extra: box.claude });
      assert.equal(done.status, 0, done.stderr);
      assert.deepEqual(summary(box.records().at(-1)), ['refuse', 'refs/heads/main create protected-branch']);
    });
  }
});

describe('hooks of the repository', { skip: tooOld }, () => {
  const setups = [
    ['in .git/hooks', (box, project) => writeOwnHook(path.join(project, '.git', 'hooks'), box.at('own.txt'))],
    ['in core.hooksPath', (box, project) => {
      writeOwnHook(box.at('shared hooks'), box.at('own.txt'));
      box.git(project, 'config', 'core.hooksPath', box.at('shared hooks'));
    }],
    ['through a husky-style wrapper in the project', (box, project) => {
      writeOwnHook(path.join(project, '.husky'), box.at('own.txt'));
      fs.mkdirSync(path.join(project, '.husky', '_'));
      fs.writeFileSync(path.join(project, '.husky', '_', 'pre-push'), '#!/bin/sh\nsh -e "$(dirname "$0")/../pre-push" "$@"\n', { mode: 0o755 });
      box.git(project, 'config', 'core.hooksPath', '.husky/_');
    }],
    ['in the configuration', (box, project) => {
      writeOwnHook(box.at('configured'), box.at('own.txt'));
      box.git(project, 'config', 'hook.own.command', `sh '${box.at('configured')}/pre-push'`);
      box.git(project, 'config', 'hook.own.event', 'pre-push');
    }],
  ];
  for (const [name, setUp] of setups) {
    for (const [who, isClaude] of [['Claude', true], ['anyone else', false]]) {
      test(`${name}, pushed by ${who}: it runs, gets its input and may refuse`, (t) => {
        const { box, project } = installed(t);
        setUp(box, project);
        const push = (refspec, extra) => box.run('git', ['push', '-q', 'origin', refspec], { cwd: project, extra: { ...(isClaude ? box.claude : {}), ...extra } });
        assert.notEqual(push('work:refused', { OWN_EXIT: '3' }).status, 0);
        assert.equal(box.git(box.at('project-remote.git'), 'for-each-ref'), '', 'the refused push changed nothing');
        assert.equal(push('work').status, 0);
        const id = box.git(project, 'rev-parse', 'work');
        assert.equal(fs.readFileSync(box.at('own.txt'), 'utf8'), `origin\nrefs/heads/work ${id} refs/heads/work ${'0'.repeat(40)}\n`);
        assert.equal(box.records().length, isClaude ? 2 : 0);
      });
    }
  }

  const noLfs = spawnSync('git', ['lfs', 'version']).status !== 0 && 'git-lfs is not installed';
  test('Git LFS still uploads its files', { skip: noLfs }, (t) => {
    const { box, project } = installed(t);
    box.git(project, 'lfs', 'install', '--local');
    box.git(project, 'lfs', 'track', '*.bin');
    fs.writeFileSync(path.join(project, 'a.bin'), 'content');
    box.git(project, 'add', '.');
    box.git(project, 'commit', '-q', '-m', 'large');
    const done = box.push(project, ['origin', 'work']);
    assert.equal(done.status, 0, done.stderr);
    const stored = fs.readdirSync(box.at('project-remote.git', 'lfs', 'objects'), { recursive: true });
    assert.ok(stored.some((name) => /[0-9a-f]{64}$/.test(name)));
    assert.equal(box.records().length, 1);
  });
});
