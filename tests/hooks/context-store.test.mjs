import { existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStore } from '../../scripts/context/store.mjs';
import { makeTmp, rmTmp } from './helpers.mjs';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function source(number, time, ...texts) {
  return {
    id: number.toString(16).padStart(64, '0'),
    tool: 'Bash',
    time,
    bytes: Buffer.byteLength(texts.join('')),
    chunks: texts.map((text, part) => ({ part, start: part + 1, end: part + 1, text })),
  };
}

function scopeFor(t) {
  const directory = makeTmp();
  t.after(() => rmTmp(directory));
  return { file: join(directory, 'context.sqlite') };
}

test('a durable retry keeps the original metadata and one copy of each indexed chunk', (t) => {
  const scope = scopeFor(t);
  const now = Date.now();
  const evidence = source(1, now - 100, 'imperfect telemetry\n', 'success diagnostic 🛰');
  const store = openStore(scope);
  try {
    assert.equal(store.put(evidence), true);
    assert.equal(store.put({ ...evidence, time: now }), true);
    assert.equal(store.put(source(1, now, 'different evidence')), false);
  } finally {
    store.close();
  }

  const reopened = openStore(scope, { readOnly: true });
  try {
    assert.deepEqual(reopened.list(), [{
      id: evidence.id, tool: 'Bash', bytes: evidence.bytes, time: evidence.time, parts: 2,
    }]);
    assert.deepEqual(reopened.read(evidence.id, 1), { id: evidence.id, ...evidence.chunks[1] });
    assert.deepEqual(reopened.search('diagnostic').map(({ score, ...chunk }) => chunk), [
      { id: evidence.id, ...evidence.chunks[1] },
    ]);
  } finally {
    reopened.close();
  }
});

test('expired chunks disappear from every read path without a subsequent write', (t) => {
  const scope = scopeFor(t);
  const now = Date.now();
  const stale = source(1, now - WEEK_MS + 1000, 'obsolete endpoint');
  const current = source(2, now, 'current endpoint');
  t.mock.method(Date, 'now', () => now);
  const store = openStore(scope);
  try {
    assert.equal(store.put(stale), true);
    assert.equal(store.put(current), true);
    assert.equal(store.search('endpoint').length, 2);
    Date.now.mock.mockImplementation(() => now + 1000);

    assert.deepEqual(store.list().map(({ id }) => id), [current.id]);
    assert.equal(store.read(stale.id, 0), null);
    assert.deepEqual(store.search('endpoint').map(({ id }) => id), [current.id]);
    assert.deepEqual(store.search('obsolete'), []);
  } finally {
    store.close();
  }
});

test('retention and explicit deletion remove search hits for removed sources', (t) => {
  const scope = scopeFor(t);
  const now = Date.now();
  const oldest = source(1, now - 1000, 'obsolete alpha');
  const store = openStore(scope);
  try {
    assert.equal(store.put(oldest), true);
    for (let number = 2; number <= 33; number += 1) {
      assert.equal(store.put(source(number, now - 1000 + number, 'healthy beta')), true);
    }
    const newest = store.list()[0];
    assert.equal(store.list(100).length, 32);
    assert.equal(store.read(oldest.id, 0), null);
    assert.deepEqual(store.search('alpha'), []);
    assert.equal(store.remove(newest.id), true);
    assert.equal(store.remove(newest.id), false);
    assert.equal(store.search('beta', 32).some(({ id }) => id === newest.id), false);
    assert.equal(store.list().length, 31);
    const replacement = source(34, now, 'replacement gamma');
    assert.equal(store.put(replacement), true);
    assert.deepEqual(store.search('gamma').map(({ id }) => id), [replacement.id]);
    assert.equal(store.search('beta', 32).some(({ id }) => id === replacement.id), false);
  } finally {
    store.close();
  }
});

test('retention enforces the combined raw-byte budget even below the source-count cap', (t) => {
  const scope = scopeFor(t);
  const now = Date.now();
  const part = '🛰'.repeat(600);
  const chunks = Array(1450).fill(part);
  const sources = [1, 2, 3, 4, 5].map((number) => source(number, now - 100 + number, ...chunks));
  const store = openStore(scope);
  try {
    for (const evidence of sources) assert.equal(store.put(evidence), true);
    const live = store.list();
    assert.deepEqual(live.map(({ id }) => id), sources.slice(1).reverse().map(({ id }) => id));
    assert.ok(live.reduce((total, { bytes }) => total + bytes, 0) <= 16 * 1024 * 1024);
    assert.equal(store.read(sources[0].id, 0), null);
  } finally {
    store.close();
  }
});

test('a failed write rolls back source metadata, chunk text and both search indexes', (t) => {
  const scope = scopeFor(t);
  const evidence = source(1, Date.now(), 'atomic marker', 'fail this part');
  const writer = openStore(scope);
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const probe = new DatabaseSync(scope.file);
  try {
    probe.exec("CREATE TRIGGER reject_second_part BEFORE INSERT ON chunks WHEN NEW.part = 1 " +
      "BEGIN SELECT RAISE(ABORT, 'fixture insert failure'); END");
    assert.throws(() => writer.put(evidence), /fixture insert failure/u);
    const reader = openStore(scope, { readOnly: true });
    try {
      assert.deepEqual(reader.list(), []);
      assert.deepEqual(reader.search('atomic'), []);
      assert.equal(reader.read(evidence.id, 0), null);

      probe.exec('DROP TRIGGER reject_second_part');
      assert.equal(writer.put(evidence), true);
      assert.deepEqual(reader.search('atomic').map(({ id }) => id), [evidence.id]);
    } finally {
      reader.close();
    }
  } finally {
    probe.close();
    writer.close();
  }
});

test('opening an absent scope for lookup does not create a database', (t) => {
  const scope = scopeFor(t);
  assert.throws(() => openStore(scope, { readOnly: true }));
  assert.equal(existsSync(scope.file), false);
});
