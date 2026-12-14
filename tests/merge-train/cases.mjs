import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, halves, makeMerger, parseArgs, provenance } from '../../scripts/merge-train.mjs';

const args = (...a) => parseArgs(['--repo', 'o/n', '--base', 'main', '--checkout', '.', ...a]);
const cr = (name, conclusion, status = 'completed') => ({ name, status, conclusion });

test('parseArgs reads comma lists, positionals and repeatable options', () => {
  assert.deepEqual(args('--prs', '3,1', '2').prs, [3, 1, 2]);
  assert.equal(args('1').remote, 'origin');
  assert.equal(args('1', '--dry-run').dryRun, true);
  assert.deepEqual(args('1', '--require', 'CI gate', '--require', 'x').require, ['CI gate', 'x']);
  assert.deepEqual(args('1', '--allow-author', 'a', '--allow-author', 'b').allowAuthors, ['a', 'b']);
  assert.equal(args('1', '--allow-forks').allowForks, true);
});

test('parseArgs refuses bad input', () => {
  assert.throws(() => args(), /at least one PR/);
  assert.throws(() => args('1', '1'), /duplicate/);
  assert.throws(() => args('--prs', 'x'), /not a PR number/);
  assert.throws(() => args('1', '--timeout-min', '0'), /positive/);
  assert.throws(() => parseArgs(['--repo', 'bad', '--base', 'main', '--checkout', '.', '1']), /--repo/);
  assert.throws(() => parseArgs(['--repo', 'o/n', '--base', 'train/x', '--checkout', '.', '1']), /--base/);
  assert.throws(() => parseArgs(['--repo', 'o/n', '--base', '-x', '--checkout', '.', '1']), /--base/);
  assert.throws(() => parseArgs(['--repo', 'o/n', '--base', 'a:b', '--checkout', '.', '1']), /--base/);
  assert.throws(() => args('1', '--remote', '-x'), /--remote/);
  assert.throws(() => args('1', '--remote', 'a:b'), /--remote/);
  assert.throws(() => args('1', '--admin'), /unknown argument/);
});

test('halves splits down to single PRs', () => {
  assert.deepEqual(halves([1, 2, 3]), [[1, 2], [3]]);
  assert.deepEqual(halves([1, 2]), [[1], [2]]);
  assert.deepEqual(halves([1]), [[1], []]);
});

test('classify: green needs a success, tolerates skipped, waits on incomplete runs', () => {
  assert.equal(classify([]).state, 'none');
  assert.equal(classify([cr('a', null, 'in_progress')]).state, 'pending');
  assert.equal(classify([cr('a', 'skipped'), cr('b', 'success')]).state, 'green');
  assert.equal(classify([cr('a', 'skipped'), cr('b', 'neutral')]).state, 'stopped');
  assert.equal(classify([cr('a', 'success')], [], [{ name: 'wf', status: 'queued', conclusion: null }]).state, 'pending');
});

test('classify: only failure is red; infrastructure results stop and never name a culprit', () => {
  assert.deepEqual(classify([cr('a', 'failure'), cr('c', 'success')]), { state: 'red', failed: ['a'] });
  for (const c of ['cancelled', 'action_required', 'stale', 'timed_out']) {
    const r = classify([cr('a', c), cr('c', 'success')]);
    assert.equal(r.state, 'stopped', c);
    assert.deepEqual(r.failed, []);
  }
  assert.equal(classify([cr('a', 'success')], [], [{ name: 'wf', status: 'completed', conclusion: 'action_required' }]).state, 'stopped');
});

test('classify: --require checks must be present and successful', () => {
  assert.equal(classify([cr('a', 'success')], ['CI gate']).state, 'pending');
  assert.equal(classify([cr('a', 'success'), cr('CI gate', 'success')], ['CI gate']).state, 'green');
  assert.equal(classify([cr('a', 'success'), cr('CI gate', 'failure')], ['CI gate']).state, 'red');
  assert.equal(classify([cr('a', 'success'), cr('CI gate', 'skipped')], ['CI gate']).state, 'stopped');
});

test('provenance admits same-repo PRs by the owner or an allowed author only', () => {
  const o = { repo: 'Owner/n', allowAuthors: [], allowForks: false };
  assert.equal(provenance({ isCrossRepository: false, author: { login: 'owner' } }, o), null);
  assert.match(provenance({ isCrossRepository: true, author: { login: 'owner' } }, o), /refused: provenance/);
  assert.match(provenance({ isCrossRepository: false, author: { login: 'dependabot[bot]' } }, o), /refused: provenance/);
  assert.equal(provenance({ isCrossRepository: false, author: { login: 'Helper' } }, { ...o, allowAuthors: ['helper'] }), null);
  assert.match(provenance({ isCrossRepository: false, author: { login: 'owner' } }, { ...o, allowAuthors: ['helper'] }), /refused/);
  assert.equal(provenance({ isCrossRepository: true, author: { login: 'x' } }, { ...o, allowForks: true }), null);
});

// Stubbed gh and git: `state.base` is the remote base SHA, `state.merges` the merge commits gh will report.
function harness({ base = 'B0', moveAfter = {}, fail405 = 0, parents = null, moveOnRetry = null } = {}) {
  const state = { base, calls: [], n: 0, fail405, parents: parents || {}, expectParent: null };
  const summary = { merged: [], stopped: null };
  const tryRun = (cmd, a) => {
    state.calls.push([cmd, ...a].join(' '));
    if (cmd === 'git' && a[0] === 'ls-remote') return { ok: true, out: `${state.base}\trefs/heads/main` };
    if (cmd === 'gh' && a[1] === 'merge') {
      if (state.fail405 > 0) { state.fail405--; if (moveOnRetry) state.base = moveOnRetry; return { ok: false, out: 'Base branch was modified. Review and try the merge again.' }; }
      const pr = a[2];
      state.parents[`M${pr}`] ??= state.prevBase ?? state.base;
      state.prevBase = null;
      state.last = `M${pr}`;
      state.base = moveAfter[pr] ?? `M${pr}`;
      return { ok: true, out: '' };
    }
    if (cmd === 'gh' && a[0] === 'api') return { ok: true, out: state.parents[a[1].split('/').pop()] ?? state.expectParent };
    if (cmd === 'gh' && a[1] === 'view') return { ok: true, out: JSON.stringify({ mergeCommit: { oid: `M${a[2]}` } }) };
    return { ok: false, out: 'unexpected' };
  };
  const mergeAll = makeMerger({ o: { remote: 'origin', base: 'main', repo: 'o/n', checkout: '.' }, tryRun, sleep: async () => {}, log: () => {}, summary });
  return { state, summary, mergeAll };
}
const train = (prs, baseSha = 'B0') => ({ baseSha, mergedPrs: prs, heads: Object.fromEntries(prs.map((p) => [p, `H${p}`])) });

test('merger merges in order while the base follows each merge commit', async () => {
  const h = harness();
  assert.equal(await h.mergeAll(train([1, 2])), true);
  assert.deepEqual(h.summary.merged, [1, 2]);
  assert.ok(h.state.calls.some((c) => c.includes('--match-head-commit H1')));
});

test('merger merges nothing when the base moved since the train was cut', async () => {
  const h = harness({ base: 'OTHER' });
  assert.equal(await h.mergeAll(train([1, 2])), false);
  assert.deepEqual(h.summary.merged, []);
  assert.equal(h.summary.stopped.status, 'base moved');
});

test('merger stops when someone else lands a commit between two merges', async () => {
  // Another merge lands right after PR 1: the base is no longer PR 1's merge commit.
  const h2 = harness({ moveAfter: { 1: 'INTRUDER' } });
  assert.equal(await h2.mergeAll(train([1, 2])), false);
  assert.deepEqual(h2.summary.merged, [1]);
  assert.equal(h2.summary.stopped.status, 'base moved');
  assert.deepEqual(h2.summary.stopped.notMerged, [2]);
});

test('merger retries a transient 405 and then merges', async () => {
  const h = harness({ fail405: 2 });
  assert.equal(await h.mergeAll(train([1])), true);
  assert.deepEqual(h.summary.merged, [1]);
  const h3 = harness({ fail405: 9 });
  assert.equal(await h3.mergeAll(train([1])), false);
  assert.equal(h3.summary.stopped.status, 'merge failed');
});

test('merger stops when a foreign commit landed before our squash (parent is not the tested base)', async () => {
  // The tip equals our merge commit M1, but M1's parent is FOREIGN, not B0: the combination was never tested.
  const h = harness({ parents: { M1: 'FOREIGN' } });
  assert.equal(await h.mergeAll(train([1, 2])), false);
  assert.deepEqual(h.summary.merged, [1]);
  assert.equal(h.summary.stopped.status, 'base moved');
  assert.deepEqual(h.summary.stopped.notMerged, [2]);
});

test('merger rechecks the base before a 405 retry', async () => {
  const h = harness({ fail405: 1, moveOnRetry: 'INTRUDER' });
  assert.equal(await h.mergeAll(train([1])), false);
  assert.deepEqual(h.summary.merged, []);
  assert.equal(h.summary.stopped.status, 'base moved');
});
