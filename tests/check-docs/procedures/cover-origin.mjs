import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { packaged } from '../../../scripts/hosts/lib/pack.mjs';

const tracked = {
  'rules/active.txt': 'default = allow',
  'compat/retired.txt': 'old migration shim',
  'translations/old.txt': 'origin unavailable',
  'vendor/petal/petal.h': '#define PETAL_VERSION "2.4.1"',
  'vendor/petal/LICENSE': 'Petal fixture license',
  'vendor/petal/RELEASES.txt': 'Petal release 2.4.1',
  'docs/petal.txt': 'Local notes about flower illustrations',
};
const sourceRecords = {
  activeRule: 'rules/active.txt',
  retiredShim: 'compat/retired.txt',
  generatorInput: 'rules/active.txt',
  generatorOutput: 'generated/index.json',
};
const proposed = [
  sourceRecords.activeRule, 'vendor/petal/petal.h', 'vendor/petal/LICENSE', sourceRecords.generatorOutput,
];
const privateEntry = 'fixture-excluded/notes.txt';
const externalArchive = 'external-fixture.zip';

function inventoryRows() {
  const guide = readFileSync(new URL('../../../skills/coding/onboarding.md', import.meta.url), 'utf8');
  const [, example] = guide.split(/^### Worked file inventory\r?$/m);
  return example.split(/\r?\n/).filter((line) => line.startsWith('| ')).slice(2).map((row) => {
    const [path, origin, listed, observed, finding] = row.split('|').slice(1, -1).map((cell) => cell.trim());
    return { path, origin, listed, observed, finding };
  });
}

function petalVersion(source) {
  const header = source['vendor/petal/petal.h']?.match(/^#define PETAL_VERSION "(\d+\.\d+\.\d+)"$/)?.[1];
  const notes = source['vendor/petal/RELEASES.txt']?.match(/^Petal release (\d+\.\d+\.\d+)$/)?.[1];
  return header && header === notes ? header : 'unknown';
}

test('cover-origin compares the proposed paths and exact synthetic export in both directions', (t) => {
  const fixtureDir = mkdtempSync(join(tmpdir(), 'doctrine-cover-origin-'));
  t.after(() => rmSync(fixtureDir, { recursive: true }));
  const exportDir = join(fixtureDir, 'export');
  writeFileSync(join(fixtureDir, externalArchive), 'opaque synthetic archive');

  const entries = {
    [sourceRecords.activeRule]: tracked[sourceRecords.activeRule],
    'vendor/petal/petal.h': tracked['vendor/petal/petal.h'],
    'vendor/petal/LICENSE': tracked['vendor/petal/LICENSE'],
    [privateEntry]: 'synthetic excluded material',
  };
  for (const [path, content] of Object.entries(entries)) {
    const file = join(exportDir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  const rows = inventoryRows();
  const actual = packaged(exportDir);
  const publicLocator = (path) => path === privateEntry ? 'Private entry (redacted)' : path;
  assert.deepEqual(rows.filter(({ listed }) => listed === 'yes').map(({ path }) => path).toSorted(), proposed.toSorted());
  assert.deepEqual(rows.filter(({ observed }) => observed === 'yes').map(({ path }) => path).toSorted(),
    actual.map(publicLocator).toSorted());
  assert.deepEqual(proposed.filter((path) => !actual.includes(path)), [sourceRecords.generatorOutput]);
  assert.deepEqual(actual.filter((path) => !proposed.includes(path)).map(publicLocator), ['Private entry (redacted)']);
  assert.ok(Object.hasOwn(tracked, sourceRecords.generatorInput));
  assert.ok(Object.hasOwn(tracked, sourceRecords.retiredShim));
  assert.ok(rows.some(({ path, origin }) => path === sourceRecords.retiredShim && origin === 'First-party, tracked retired'));
  assert.ok(rows.some(({ path, origin }) => path === 'translations/old.txt' && origin === 'Unknown, provenance unverified'));
  assert.ok(rows.every(({ path }) => path !== privateEntry && path !== externalArchive));

  const generated = join(exportDir, sourceRecords.generatorOutput);
  mkdirSync(dirname(generated), { recursive: true });
  writeFileSync(generated, '{"rule":"active"}');
  const corrected = packaged(exportDir);
  assert.deepEqual(proposed.filter((path) => !corrected.includes(path)), []);
  assert.deepEqual(corrected.filter((path) => !proposed.includes(path)).map(publicLocator), ['Private entry (redacted)']);
});

test('cover-origin requires independent matching version evidence for the vendored component', () => {
  const rows = inventoryRows();
  assert.equal(rows.find(({ path }) => path === 'vendor/petal/petal.h')?.finding,
    `version ${petalVersion(tracked)} inferred from header and release notes`);
  assert.equal(rows.find(({ path }) => path === 'vendor/petal/LICENSE')?.origin, 'Vendored license evidence');
  assert.equal(rows.find(({ path }) => path === 'docs/petal.txt')?.origin, 'First-party name match');
  assert.equal(petalVersion({ ...tracked, 'vendor/petal/RELEASES.txt': undefined }), 'unknown');
  assert.equal(petalVersion({ ...tracked, 'vendor/petal/RELEASES.txt': tracked['vendor/petal/petal.h'] }), 'unknown');
  assert.equal(petalVersion({ ...tracked, 'vendor/petal/RELEASES.txt': 'Petal release 2.4.0' }), 'unknown');
});
