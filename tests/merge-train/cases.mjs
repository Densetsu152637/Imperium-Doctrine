import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, halves, parseArgs } from '../../scripts/merge-train.mjs';

const ok = { repo: 'o/n', base: 'main', checkout: '.' };
const args = (...a) => parseArgs(['--repo', 'o/n', '--base', 'main', '--checkout', '.', ...a]);

test('parseArgs reads comma lists and positionals in order', () => {
  assert.deepEqual(args('--prs', '3,1', '2').prs, [3, 1, 2]);
  assert.equal(args('1').remote, 'origin');
  assert.equal(args('1', '--dry-run').dryRun, true);
});

test('parseArgs refuses bad input', () => {
  assert.throws(() => args(), /at least one PR/);
  assert.throws(() => args('1', '1'), /duplicate/);
  assert.throws(() => args('--prs', 'x'), /not a PR number/);
  assert.throws(() => args('1', '--timeout-min', '0'), /positive/);
  assert.throws(() => parseArgs(['--repo', 'bad', '--base', 'main', '--checkout', '.', '1']), /--repo/);
  assert.throws(() => parseArgs(['--repo', 'o/n', '--base', 'train/x', '--checkout', '.', '1']), /--base/);
  assert.throws(() => args('1', '--admin'), /unknown argument/);
  assert.equal(ok.repo, 'o/n');
});

test('halves splits down to single PRs', () => {
  assert.deepEqual(halves([1, 2, 3]), [[1, 2], [3]]);
  assert.deepEqual(halves([1, 2]), [[1], [2]]);
  assert.deepEqual(halves([1]), [[1], []]);
});

test('classify treats skipped and neutral as green and waits on incomplete runs', () => {
  assert.equal(classify([]).state, 'none');
  assert.equal(classify([{ name: 'a', status: 'in_progress', conclusion: null }]).state, 'pending');
  assert.equal(classify([{ name: 'a', status: 'completed', conclusion: 'skipped' }, { name: 'b', status: 'completed', conclusion: 'success' }]).state, 'green');
  const red = classify([{ name: 'a', status: 'completed', conclusion: 'failure' }, { name: 'b', status: 'completed', conclusion: 'cancelled' }, { name: 'c', status: 'completed', conclusion: 'success' }]);
  assert.deepEqual(red, { state: 'red', failed: ['a', 'b'] });
});
