// Grants, the size of the log, and the report.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { remoteDigest, useGrants } from '../../scripts/push-watch/hook/grants.mjs';
import { appendRecord, readRecords } from '../../scripts/push-watch/hook/log.mjs';
import { renderReport } from '../../scripts/push-watch/report.mjs';

const folderFor = (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'push-watch-records-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
};

describe('grants', () => {
  const now = 1_000_000;
  const id = 'b'.repeat(40);
  const url = 'https://example.invalid/repo.git';
  const push = { session: 's1', url, now, updates: [{ ref: 'refs/heads/main', newId: id }] };
  const grant = { schema: 'doctrine-push-grant/1', session: 's1', remoteDigest: remoteDigest(url), ref: 'refs/heads/main', commit: id, created: now - 1000, expires: now + 1000 };
  const write = (folder, name, content) => fs.writeFileSync(path.join(folder, name), typeof content === 'string' ? content : JSON.stringify(content));

  test('a matching grant covers one push only', (t) => {
    const folder = folderFor(t);
    write(folder, 'a.json', grant);
    assert.equal(useGrants(folder, push), true);
    assert.equal(useGrants(folder, push), false);
    assert.deepEqual(fs.readdirSync(folder), []);
  });

  const others = [
    ['another session', { session: 's2' }], ['another remote', { remoteDigest: remoteDigest('x') }], ['another ref', { ref: 'refs/heads/mainly' }],
    ['another commit', { commit: 'c'.repeat(40) }], ['expired', { expires: now }], ['not yet valid', { created: now + 1 }],
    ['valid for longer than two minutes', { created: now - 1, expires: now + 120_000 }], ['no times', { created: undefined, expires: undefined }],
    ['another format', { schema: 'x' }],
  ];
  for (const [name, change] of others) {
    test(`does not match: ${name}`, (t) => {
      const folder = folderFor(t);
      write(folder, 'a.json', { ...grant, ...change });
      assert.equal(useGrants(folder, push), false);
    });
  }

  test('a push with one uncovered ref uses none of its grants', (t) => {
    const folder = folderFor(t);
    write(folder, 'a.json', grant);
    write(folder, 'broken.json', '{');
    const updates = [...push.updates, { ref: 'refs/tags/v1', newId: id }];
    assert.equal(useGrants(folder, { ...push, updates }), false);
    assert.equal(useGrants(folder, push), true);
  });

  test('no session and no folder mean no grant', (t) => {
    const folder = folderFor(t);
    write(folder, 'a.json', { ...grant, session: undefined });
    assert.equal(useGrants(folder, { ...push, session: undefined }), false);
    assert.equal(useGrants(path.join(folder, 'none'), push), false);
  });
});

describe('the log', () => {
  const record = (number) => ({ schema: 'doctrine-push/1', number, refs: [], filler: 'x'.repeat(100_000) });

  test('stays bounded and keeps the newest records in order', (t) => {
    const folder = folderFor(t);
    for (let i = 0; i < 60; i += 1) appendRecord(folder, record(i), 1_700_000_000_000 + i);
    const bytes = fs.readdirSync(folder).reduce((sum, name) => sum + fs.statSync(path.join(folder, name)).size, 0);
    assert.ok(bytes < 3.2 * 1024 * 1024, `${bytes} bytes`);
    const numbers = readRecords(folder).records.map(({ number }) => number);
    assert.deepEqual(numbers, Array.from({ length: numbers.length }, (_, i) => 60 - numbers.length + i));
    assert.ok(numbers.length >= 24);
  });

  test('a cut line is counted and the others are read', (t) => {
    const folder = folderFor(t);
    appendRecord(folder, { schema: 'doctrine-push/1', refs: [] }, 1);
    fs.appendFileSync(path.join(folder, 'push.jsonl'), '{"schema":"doctr\n');
    const { records, unreadable } = readRecords(folder);
    assert.deepEqual([records.length, unreadable], [1, 1]);
  });
});

describe('the report', () => {
  const pass = { ref: 'refs/heads/a', kind: 'create', strict: 'pass', reason: 'ordinary-branch' };
  const refuse = { ref: 'refs/heads/main\u001b', kind: 'fast-forward', strict: 'refuse', reason: 'protected-branch' };
  const push = (time, refs, grant = 'missing') => {
    const refusedCount = refs.filter(({ strict }) => strict === 'refuse').length;
    return { time, repository: 'project', remote: 'local:r.git', strict: refusedCount ? 'refuse' : 'pass', grant, refs, refCount: refs.length, refusedCount };
  };

  test('counts, reasons and the refused pushes only', () => {
    const text = renderReport({ records: [push('t1', [pass]), push('t2', [refuse, pass]), push('t3', [refuse], 'matched')], unreadable: 2 }, false);
    assert.match(text, /^3 pushes logged from t1 to t3\.\nStrict rules would have refused 2, of which a grant would have covered 1\./);
    assert.match(text, /2 log lines could not be read/);
    assert.match(text, /2 {2}create[^]*2 {2}goes to a protected or default branch/);
    assert.match(text, /t2 {2}project -> local:r\.git\n {4}refs\/heads\/main\?: fast-forward, goes to a protected or default branch\n {2}t3/);
    assert.doesNotMatch(text, / t1 {2}project|\u001b/);
  });

  test('counts and lists the passes that may have gone to the default branch', () => {
    const uncertain = { ref: 'refs/heads/trunk', kind: 'fast-forward', strict: 'pass', reason: 'followed-branch-default-unknown' };
    const text = renderReport({ records: [push('t1', [pass]), push('t2', [uncertain, pass], 'not-needed'), push('t3', [uncertain], 'not-needed'), push('t4', [refuse, uncertain])], unreadable: 0 }, false);
    assert.match(text, /\n2 pushes passed although they may go to the default branch, which was not known there\.\n/);
    const [refused, passed] = text.split('Pushes that passed but may have gone to the default branch:');
    assert.match(passed, /t2 {2}project -> local:r\.git\n {4}refs\/heads\/trunk: fast-forward, [^\n]*\n {2}t3 /);
    assert.doesNotMatch(passed, /refs\/heads\/a|t4/);
    assert.match(refused, / t4 {2}/);
    assert.doesNotMatch(renderReport({ records: [push('t1', [pass])], unreadable: 0 }, false), /default branch/);
  });

  test('lists the newest hundred unless all are asked for', () => {
    const records = Array.from({ length: 101 }, (_, i) => push(`time-${i}.`, [refuse]));
    assert.doesNotMatch(renderReport({ records, unreadable: 0 }, false), / {2}time-0\. {2}/);
    assert.match(renderReport({ records, unreadable: 0 }, true), / {2}time-0\. {2}/);
  });

  test('an empty log says so', () => assert.equal(renderReport({ records: [], unreadable: 0 }, false), 'No push has been logged yet.'));
});
