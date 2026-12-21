import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { run } from '../../.github/release-inventory.mjs';

const HOST_COUNTS = { antigravity: 479, 'claude-code': 454, codex: 483, generic: 365 };
const ORIGINAL = 'data/file-0.txt';
const REPLACEMENT = 'data/renamed.txt';

function packageFixture(directory, host, count, { hash, first = ORIGINAL }) {
  const paths = Array.from({ length: count }, (_, index) => index === 0 ? first : `data/file-${index}.txt`);
  const lock = {
    schema: 'doctrine-pack/1',
    host,
    files: Object.fromEntries(paths.map((path) => [path, hash])),
    missingInclude: [],
  };
  mkdirSync(join(directory, host), { recursive: true });
  writeFileSync(join(directory, host, 'generated.lock'), JSON.stringify(lock));
}

function inventories(t, { rename = false } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'doctrine-release-inventory-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const reviewed = join(temp, 'reviewed');
  const candidate = join(temp, 'candidate');
  for (const [host, count] of Object.entries(HOST_COUNTS)) {
    packageFixture(reviewed, host, count, { hash: 'a'.repeat(64) });
    packageFixture(candidate, host, count, {
      hash: 'b'.repeat(64),
      first: rename && host === 'codex' ? REPLACEMENT : ORIGINAL,
    });
  }
  return [reviewed, candidate];
}

test('accepts the same locked paths with different content hashes across all hosts', (t) => {
  assert.equal(run(inventories(t)).code, 0);
});

test('rejects a same-count file replacement and reports both paths', (t) => {
  const result = run(inventories(t, { rename: true }));
  assert.equal(result.code, 1);
  assert.equal(result.out, `error: codex: missing ${ORIGINAL}\nerror: codex: unexpected ${REPLACEMENT}\n`);
});

test('accepts only the reviewed host adjustment and detects stale adjustments', (t) => {
  const roots = inventories(t, { rename: true });
  const approved = { codex: { add: [REPLACEMENT], remove: [ORIGINAL] } };
  assert.equal(run(roots, approved).code, 0);
  const stale = run(roots, { codex: { remove: [REPLACEMENT] } });
  assert.equal(stale.code, 1);
  assert.equal(stale.out, `error: codex reviewed adjustment: already absent ${REPLACEMENT}\n`);
});

test('rejects a same-count host replacement', (t) => {
  const roots = inventories(t);
  rmSync(join(roots[1], 'generic'), { recursive: true, force: true });
  mkdirSync(join(roots[1], 'unreviewed'));
  const result = run(roots);
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: candidate package: missing generic\nerror: candidate package: unexpected unreviewed\n');
});

test('fails closed when an expected package has no lock', (t) => {
  const roots = inventories(t);
  rmSync(join(roots[1], 'generic', 'generated.lock'));
  const result = run(roots);
  assert.equal(result.code, 1);
  assert.match(result.out, /^error: candidate generic\/generated\.lock:/);
});
