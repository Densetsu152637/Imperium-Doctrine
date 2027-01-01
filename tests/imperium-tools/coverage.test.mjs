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

function expectedMapping(source) {
  if (source.startsWith('tests/repo/')) return 'repo-relocation';
  if (source.startsWith('tests/hw_trace/')) return 'existing-identical';
  if (source === 'tests/quiet-git.mjs') return 'existing-adapted';
  return 'same-path';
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
