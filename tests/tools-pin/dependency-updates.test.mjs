import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkStaged, hasProposal, nextRelease, releaseFragment, updatePinGuide } from '../../.github/dependency-updates.mjs';

const repo = 'Densetsu152637/Ratio';
const current = { version: '0.9.0', commit: 'a'.repeat(40) };
const next = 'b'.repeat(40);

function fixture({ tag = 'v0.10.0', draft = false, prerelease = false, commit = next, forward = 'ahead', onMain = 'identical' } = {}) {
  const routes = new Map([
    [repo + '/releases/latest', { tag_name: tag, draft, prerelease }],
    [repo + '/commits/refs/tags/' + tag, { sha: commit }],
    [repo + '/compare/' + current.commit + '...' + next, { status: forward }],
    [repo + '/compare/' + next + '...main', { status: onMain }],
  ]);
  return (path) => {
    assert.ok(routes.has(path), path);
    return routes.get(path);
  };
}

test('the release proposal pins the newer stable tag to a full SHA on main', () => {
  assert.deepEqual(nextRelease(repo, current, fixture()), { version: '0.10.0', commit: next });
  assert.deepEqual(nextRelease(repo, current, fixture({ onMain: 'ahead' })), { version: '0.10.0', commit: next });
  for (const tag of ['v0.8.99', 'v0.9.0']) {
    assert.equal(nextRelease(repo, current, fixture({ tag })), null);
  }
});

test('unpublished versions, malformed pins and rewritten release histories fail closed', () => {
  for (const options of [{ draft: true }, { prerelease: true }, { tag: 'v0.11.0-rc.1' }, { tag: 'v1.0.0\nkey=value' }]) {
    assert.throws(() => nextRelease(repo, current, fixture(options)), /stable|version/);
  }
  assert.throws(() => nextRelease(repo, current, fixture({ commit: 'HEAD' })), /commit SHA/);
  for (const options of [{ forward: 'behind' }, { forward: 'diverged' }, { onMain: 'diverged' }]) {
    assert.throws(() => nextRelease(repo, current, fixture(options)), /advance/);
  }
});

test('only a proposal from the same repository blocks another proposal for that dependency', () => {
  const pulls = [{ head: { ref: 'ci/update-ratio-v0.10.0', repo: { full_name: 'Densetsu152637/Imperium-Doctrine' } } }];
  assert.equal(hasProposal('ratio', pulls), true);
  assert.equal(hasProposal('tools', pulls), false);
  assert.equal(hasProposal('ratio', [{ head: { ref: pulls[0].head.ref, repo: { full_name: 'fork/Doctrine' } } }]), false);
});

test('Tools updates keep the documented scope and historical versions intact', () => {
  const guide = 'The current `0.5.0` pin covers plan. Pins below `0.3.0` use fewer files.\n';
  assert.equal(updatePinGuide(guide, '0.5.0', '0.5.1'),
    'The current `0.5.1` pin covers plan. Pins below `0.3.0` use fewer files.\n');
  for (const stale of ['', guide + guide, guide.replace('0.5.0', '0.4.0')]) {
    assert.throws(() => updatePinGuide(stale, '0.5.0', '0.5.1'), /does not match/);
  }
});

test('generated PRs contain exactly the expected release fragment and dependency files', () => {
  const ratio = releaseFragment('ratio', '0.12.0');
  assert.deepEqual(ratio, {
    path: 'changelog.d/update-ratio-0-12-0.md',
    text: '---\nsection: Changed\n---\n- Updated the Ratio checks to use 0.12.0.\n',
  });
  const tools = releaseFragment('tools', '0.5.1');
  assert.deepEqual(tools, {
    path: 'changelog.d/update-tools-0-5-1.md',
    text: '---\nsection: Changed\n---\n- Updated the bundled Imperium-Tools scripts to 0.5.1.\n',
  });
  assert.throws(() => releaseFragment('../tools', '0.5.1'), /Invalid dependency/);
  assert.throws(() => releaseFragment('ratio', '0.1.1/../x'), /Invalid dependency/);
  const pin = '.github/ratio-pin.json';
  checkStaged([pin, ratio.path], pin, ratio.path, []);
  for (const paths of [[pin], [ratio.path], [pin, tools.path], [pin, ratio.path, tools.path], [pin, ratio.path, 'scripts/other.mjs']]) {
    assert.throws(() => checkStaged(paths, pin, ratio.path, []), /Unexpected dependency/);
  }
  const lock = 'scripts/imperium-tools.lock.json';
  checkStaged([lock, tools.path, 'scripts/plan.mjs'], lock, tools.path, ['scripts/plan.mjs']);
});

test('the Ratio pin consumed by CI has a stable version and an immutable commit', () => {
  const pin = JSON.parse(readFileSync(new URL('../../.github/ratio-pin.json', import.meta.url), 'utf8'));
  assert.equal(nextRelease(repo, pin, fixture({ tag: 'v' + pin.version })), null);
});
