import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const sourceRevision = 'f28cd97865683a2a0c4beed99ca8246bafaecb0a';
const sourcePathSha256 = '399ccdc2fa032c76f8ac34102486d3174144205e1e3ba0fb5e9a161faae90433';
const sourceIdentitySha256 = '7bb8fbae921b3cd80c6682ed4dee1117897ccbd5387de0a8522083b8c9b5179d';
const sourceCount = 233;
const manifestPath = new URL('./coverage.json', import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function expectedTarget(source) {
  return source.startsWith('tests/repo/')
    ? `tests/imperium-tools/repo/${source.slice('tests/repo/'.length)}`
    : source;
}

const sandboxPreloadTargets = new Set([
  'tests/cas/cas.test.mjs', 'tests/cas/hook.test.mjs', 'tests/cas/lock.test.mjs',
  'tests/changelog/assemble.test.mjs', 'tests/code-find/answers.test.mjs', 'tests/code-find/cli.test.mjs',
  'tests/context/aggregate.test.mjs', 'tests/context/chunks.test.mjs', 'tests/context/cli.test.mjs',
  'tests/context/core.test.mjs', 'tests/context/policy.test.mjs', 'tests/context/quality.test.mjs',
  'tests/context/ranking.test.mjs', 'tests/context/stats.test.mjs', 'tests/context/store.test.mjs',
  'tests/context/windows.test.mjs', 'tests/docs/check.test.mjs', 'tests/docs/find.test.mjs',
  'tests/docs/sync.test.mjs', 'tests/find-program/runners.test.mjs', 'tests/imperium-tools/coverage.test.mjs',
  'tests/merge-check/merge-check.test.mjs', 'tests/merge-train/merge-train.test.mjs',
  'tests/merge-train/refusals.test.mjs', 'tests/plan/accept.test.mjs', 'tests/plan/claims.test.mjs',
  'tests/plan/concurrency.test.mjs', 'tests/plan/external-compat.test.mjs', 'tests/plan/external.test.mjs',
  'tests/plan/forest-group.test.mjs', 'tests/plan/forest-ops.test.mjs', 'tests/plan/forest-work.test.mjs',
  'tests/plan/forest.test.mjs', 'tests/plan/formats.test.mjs', 'tests/plan/live-primary.test.mjs',
  'tests/plan/live.test.mjs', 'tests/plan/plan.test.mjs', 'tests/plan/policy.test.mjs',
  'tests/plan/previous-release.test.mjs', 'tests/plan/primary-commit.test.mjs', 'tests/plan/primary-moved.test.mjs',
  'tests/plan/publish-busy.test.mjs', 'tests/plan/publish-crash-late.test.mjs', 'tests/plan/publish-crash.test.mjs',
  'tests/plan/publish-merge.test.mjs', 'tests/plan/publish-model.test.mjs', 'tests/plan/publish-older.test.mjs',
  'tests/plan/publish-remote.test.mjs', 'tests/plan/publish.test.mjs', 'tests/plan/rename.test.mjs',
  'tests/plan/requirements.test.mjs', 'tests/plan/roadmap.test.mjs', 'tests/plan/shared.test.mjs',
  'tests/plan/status.test.mjs', 'tests/plan/sync.test.mjs', 'tests/plan/transaction.test.mjs',
  'tests/plan/usable.test.mjs', 'tests/plan/view-model.test.mjs', 'tests/plan/view.test.mjs',
  'tests/publish-check/publish-check.test.mjs', 'tests/retire/refusals.test.mjs', 'tests/retire/retire.test.mjs',
  'tests/retire/short-paths.test.mjs', 'tests/usage-report/entry.test.mjs', 'tests/usage-report/usage-report.test.mjs',
  'tests/imperium-tools/repo/check-repo.test.mjs', 'tests/imperium-tools/repo/ci-scope.test.mjs',
  'tests/imperium-tools/repo/codex-skills.test.mjs', 'tests/imperium-tools/repo/entry.test.mjs',
  'tests/imperium-tools/repo/hardware-trace.test.mjs', 'tests/imperium-tools/repo/workflows.test.mjs',
]);

function expectedMapping(source) {
  const target = expectedTarget(source);
  const existing = source.startsWith('tests/repo/')
    ? 'repo-relocation'
    : source.startsWith('tests/hw_trace/')
      ? 'existing-identical'
      : source === 'tests/quiet-git.mjs'
        ? 'existing-adapted'
        : 'same-path';
  if (!sandboxPreloadTargets.has(target)) return existing;
  return existing === 'same-path' ? 'sandbox-preload' : `${existing}+sandbox-preload`;
}

test('coverage manifest is pinned to the complete source test asset inventory', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.source.repository, 'Imperium-Tools');
  assert.equal(manifest.source.revision, sourceRevision);
  assert.equal(manifest.source.assetCount, sourceCount);
  assert.equal(manifest.entries.length, sourceCount);

  const sources = manifest.entries.map((entry) => entry.source);
  assert.equal(new Set(sources).size, sourceCount, 'source paths must be unique');
  assert.equal(new Set(manifest.entries.map((entry) => entry.target)).size, sourceCount, 'target paths must be unique');
  assert.equal(createHash('sha256').update(`${sources.join('\n')}\n`).digest('hex'), sourcePathSha256);
  assert.equal(manifest.source.sourcePathSha256, sourcePathSha256);
  const sourceIdentities = manifest.entries.map((entry) => `${entry.source}\t${entry.sourceBlob}\t${entry.sourceSha256}\n`).join('');
  assert.equal(createHash('sha256').update(sourceIdentities).digest('hex'), sourceIdentitySha256);

  for (const entry of manifest.entries) {
    assert.equal(entry.target, expectedTarget(entry.source), `${entry.source} target mapping`);
    assert.match(entry.sourceSha256, /^[0-9a-f]{64}$/, `${entry.source} source digest`);
    assert.match(entry.sourceBlob, /^[0-9a-f]{40}$/, `${entry.source} source Git blob`);
    assert.equal(entry.mapping, expectedMapping(entry.source), `${entry.source} mapping provenance`);
  }
});

test('sandbox preload adaptations preserve each source test payload', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(sandboxPreloadTargets.size, 71);
  for (const target of sandboxPreloadTargets) {
    const content = await readFile(path.resolve(root, target), 'utf8');
    const relativeImport = target.startsWith('tests/imperium-tools/repo/')
      ? '../../sandbox-home.mjs'
      : '../sandbox-home.mjs';
    const preload = `import '${relativeImport}';`;
    assert.ok(content.startsWith(`${preload}\n`) || content.startsWith(`${preload}\r\n`), `${target} directly loads the sandbox first`);

    if (target === 'tests/imperium-tools/coverage.test.mjs') {
      assert.equal(manifest.entries.some((entry) => entry.target === target), false, 'the Doctrine verifier is not part of the upstream test inventory');
      continue;
    }
    const entry = manifest.entries.find((candidate) => candidate.target === target);
    assert.ok(entry, `${target} has a coverage provenance entry`);
    if (entry.mapping !== 'sandbox-preload') continue;
    const payload = content.slice(content.indexOf('\n') + 1);
    assert.equal(createHash('sha256').update(payload).digest('hex'), entry.sourceSha256, `${target} retains its pinned source payload`);
  }
});

test('every source asset remains at its assigned destination', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  for (const entry of manifest.entries) {
    const destination = path.resolve(root, entry.target);
    assert.ok(destination.startsWith(`${root}${path.sep}`), `${entry.target} must remain inside the repository`);
    let info;
    try {
      info = await stat(destination);
    } catch (error) {
      assert.fail(`${entry.source} is missing at ${entry.target}: ${error.message}`);
    }
    assert.ok(info.isFile(), `${entry.target} must be a regular file`);
  }
});
