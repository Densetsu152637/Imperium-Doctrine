// The recorded facts of pushes, each with the verdict strict rules must give, and how a remote is named in the log.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeUpdate, parseUpdates } from '../../scripts/push-watch/hook/rules.mjs';
import { cleanRemote } from '../../scripts/push-watch/hook/remote.mjs';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const NONE = '0'.repeat(40);
const KNOWN = { names: ['trunk'], defaultKnown: true, ownUpstream: null };
const UNKNOWN = { names: [], defaultKnown: false, ownUpstream: 'refs/heads/followed' };

const judge = ({ ref, oldId = OLD, newId = NEW, history, branches = KNOWN }) => {
  const { kind, strict, reason } = judgeUpdate({ ref, oldId, newId }, history, branches);
  return [kind, strict, reason];
};

describe('strict rules', () => {
  const cases = [
    ['a new branch', { ref: 'refs/heads/topic', oldId: NONE }, ['create', 'pass', 'ordinary-branch']],
    ['a fast-forward of a branch', { ref: 'refs/heads/topic', history: 'fast-forward' }, ['fast-forward', 'pass', 'ordinary-branch']],
    ['a rewritten branch', { ref: 'refs/heads/topic', history: 'rewrite' }, ['rewrite', 'refuse', 'not-a-fast-forward']],
    ['an old commit that is not here', { ref: 'refs/heads/topic', history: 'old-commit-missing' }, ['rewrite', 'refuse', 'old-commit-missing']],
    ['a history that could not be compared', { ref: 'refs/heads/topic', history: 'unknown' }, ['unknown', 'refuse', 'history-not-compared']],
    ['a deleted branch', { ref: 'refs/heads/topic', newId: NONE }, ['delete', 'refuse', 'deletes-a-ref']],
    ['a deleted tag', { ref: 'refs/tags/v1', newId: NONE }, ['delete', 'refuse', 'deletes-a-ref']],
    ['a new tag', { ref: 'refs/tags/v1', oldId: NONE }, ['tag', 'refuse', 'tag']],
    ['a moved tag', { ref: 'refs/tags/v1' }, ['tag', 'refuse', 'tag']],
    ['notes', { ref: 'refs/notes/commits', history: 'fast-forward' }, ['fast-forward', 'refuse', 'not-a-branch']],
    ['a forced update of main names the branch', { ref: 'refs/heads/main', history: 'rewrite' }, ['rewrite', 'refuse', 'protected-branch']],
    ['a first push of master', { ref: 'refs/heads/master', oldId: NONE }, ['create', 'refuse', 'protected-branch']],
    ['experimental', { ref: 'refs/heads/experimental', history: 'fast-forward' }, ['fast-forward', 'refuse', 'protected-branch']],
    ['the default branch in another case', { ref: 'refs/heads/Trunk', history: 'fast-forward' }, ['fast-forward', 'refuse', 'protected-branch']],
    ['a name that only starts like main', { ref: 'refs/heads/main-menu', history: 'fast-forward' }, ['fast-forward', 'pass', 'ordinary-branch']],
    ['a branch folder named main', { ref: 'refs/heads/topic/main', history: 'fast-forward' }, ['fast-forward', 'pass', 'ordinary-branch']],
    ['an existing branch, default unknown', { ref: 'refs/heads/topic', history: 'fast-forward', branches: UNKNOWN }, ['fast-forward', 'refuse', 'default-branch-unknown']],
    ['the followed branch, default unknown', { ref: 'refs/heads/followed', history: 'fast-forward', branches: UNKNOWN }, ['fast-forward', 'pass', 'followed-branch-default-unknown']],
    ['a new branch, default unknown', { ref: 'refs/heads/topic', oldId: NONE, branches: UNKNOWN }, ['create', 'pass', 'ordinary-branch']],
  ];
  for (const [name, facts, verdict] of cases) test(name, () => assert.deepEqual(judge(facts), verdict));
});

test('the local ref may hold spaces, and a line that does not fit is left out', () => {
  const sha256 = 'c'.repeat(64);
  const text = `HEAD^{/fix the bug} ${NEW} refs/heads/a ${OLD}\n(delete) ${NONE} refs/heads/b ${OLD}\nx ${sha256} refs/heads/c ${sha256}\nnonsense\n`;
  assert.deepEqual(parseUpdates(text), [
    { newId: NEW, ref: 'refs/heads/a', oldId: OLD }, { newId: NONE, ref: 'refs/heads/b', oldId: OLD }, { newId: sha256, ref: 'refs/heads/c', oldId: sha256 },
  ]);
});

describe('a remote in the log holds no credentials and no local folders', () => {
  const cases = [
    ['https://user:secret@example.invalid/owner/repo.git', 'https://example.invalid/owner/repo.git'],
    ['https://secret@example.invalid/owner/repo.git?key=secret#secret', 'https://example.invalid/owner/repo.git'],
    ['https://user:se/cret@example.invalid/owner/repo', 'https://example.invalid/owner/repo'],
    ['https://user:se@cret@example.invalid/owner/repo', 'https://example.invalid/owner/repo'],
    ['ssh://git:secret@example.invalid:22/owner/repo', 'ssh://example.invalid:22/owner/repo'],
    ['git@example.invalid:owner/repo.git', 'ssh:example.invalid:owner/repo.git'],
    ['helper::secret', 'helper::'],
    ['C:/Users/person/remote.git', 'local:remote.git'],
    ['C:\\Users\\person\\remote.git', 'local:remote.git'],
    ['/home/person/remote.git/', 'local:remote.git'],
    ['file:///home/person/remote.git', 'local:remote.git'],
    ['../remote.git', 'local:remote.git'],
    ['https://example.invalid/a\u001b[31m', 'https://example.invalid/a?[31m'],
  ];
  for (const [url, expected] of cases) test(expected, () => assert.equal(cleanRemote(url), expected));
});
