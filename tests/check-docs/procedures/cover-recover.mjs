import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';

const readGuide = (path) => readFileSync(new URL('../../../skills/' + path, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const operations = readGuide('operations/SKILL.md');
const infrastructure = readGuide('operations/infrastructure.md');
const archiveSection = infrastructure.split('\n## Application archive recovery\n')[1]?.split('\n## ')[0];
const fence = '\x60\x60\x60';
const recoveryCode = archiveSection?.split(fence + 'python\n')[1]?.split('\n' + fence)[0];

function python(program, ...args) {
  const [command, ...prefix] = process.platform === 'win32' ? ['py', '-3'] : ['python3'];
  const result = spawnSync(command, [...prefix, '-I', '-c', program, ...args], {
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 16_384,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

const createArchive = [
  'import json, sys',
  'from zipfile import ZipFile',
  'with ZipFile(sys.argv[1], "x") as archive:',
  '    for name, value in json.loads(sys.argv[2]):',
  '        archive.writestr(name, json.dumps(value))',
].join('\n');

const session = { id: 'workshop-42', title: 'Clay basics' };
const essentialMember = ['session.json', session];

function rehearse(root, target, records, expectedDigest) {
  assert.ok(recoveryCode, 'missing executable recovery example');
  const archive = join(root, 'workshop.zip');
  const created = python(createArchive, archive, JSON.stringify(records));
  assert.equal(created.status, 0, created.stderr);
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  const result = python(recoveryCode, archive, expectedDigest ?? digest, target, '42');
  return { result, digest };
}

test('Operations routes application archive recovery and service alert rehearsal to their worked procedures', () => {
  assert.match(operations, /\[Application archive recovery\]\(infrastructure\.md#application-archive-recovery\)/);
  assert.match(operations, /\[Service alert rehearsal\]\(#service-alert-rehearsal\)/);
  assert.match(archiveSection, /\[backup rehearsal contract\]\(SKILL\.md#backup-restore-rehearsal\)/);
  assert.match(operations, /^## Backup restore rehearsal$/m);
  assert.match(operations, /^## Service alert rehearsal$/m);
});

test('archive rehearsal opens a synthetic ZIP and reopens its essential workshop record in a fresh target', () => {
  using source = mkdtempDisposableSync(join(tmpdir(), 'doctrine-zip-source-'));
  const target = mkdtempDisposableSync(join(tmpdir(), 'doctrine-zip-target-'));
  const destination = realpathSync(target.path);
  try {
    const { result, digest } = rehearse(source.path, destination, [['manifest.json', { sequence: 42 }], essentialMember]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { sha256: digest, target: destination, sequence: 42, session });
    assert.deepEqual(readdirSync(destination), ['session.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(destination, 'session.json'), 'utf8')), session);
  } finally {
    target.remove();
  }
  assert.equal(existsSync(destination), false);
});

const manifest = ['manifest.json', { sequence: 42 }];
const rejectedArchives = [
  { name: 'stale point', records: [['manifest.json', { sequence: 41 }], essentialMember], cause: /stale archive/ },
  { name: 'missing record', records: [manifest], cause: /missing essential member/ },
  {
    name: 'escaping member',
    records: [manifest, essentialMember, [['..', 'outside.json'].join('/'), {}]],
    cause: /unsafe or duplicate member/,
  },
  {
    name: 'duplicate member',
    records: [manifest, essentialMember, essentialMember],
    cause: /unsafe or duplicate member/,
  },
  {
    name: 'wrong identity',
    records: [manifest, essentialMember],
    digest: '0'.repeat(64),
    cause: /archive size or identity mismatch/,
  },
];

for (const { name, records, digest, cause } of rejectedArchives) {
  test('archive rehearsal rejects ' + name + ' before writing any file', () => {
    using sandbox = mkdtempDisposableSync(join(tmpdir(), 'doctrine-zip-negative-'));
    using target = mkdtempDisposableSync(join(sandbox.path, 'restore-'));
    const { result } = rehearse(sandbox.path, realpathSync(target.path), records, digest);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, cause);
    assert.deepEqual(readdirSync(target.path), []);
    assert.deepEqual(readdirSync(sandbox.path).toSorted(), ['workshop.zip', basename(target.path)].toSorted());
  });
}

function evaluateWindow(previous, row) {
  if (row.observed !== row.evaluated) {
    const label = previous.active ? 'unknown (was firing)' : 'unknown';
    return { active: previous.active, streak: 0, label };
  }

  const aboveThreshold = row.failed >= 3;
  const qualifies = previous.active ? !aboveThreshold && row.checkoutPassed : aboveThreshold;
  const adjacent = row.evaluated - previous.evaluated === 1;
  const streak = qualifies ? (adjacent ? previous.streak : 0) + 1 : 0;
  if (streak === 2) {
    return { active: !previous.active, streak: 0, label: previous.active ? 'cleared' : 'firing' };
  }
  return { active: previous.active, streak, label: previous.active ? 'firing' : (qualifies ? 'pending' : 'quiet') };
}

test('service alert trace fires on fresh failures and clears only after verified recovery', () => {
  const alert = operations.split('\n## Service alert rehearsal\n')[1];
  const rows = [...alert.matchAll(/^\| 14:(\d{2}) \| 14:(\d{2}) \| (\d+) \| (yes|no) \| ([^|]+) \|$/gm)];
  assert.equal(rows.length, 6);
  const states = rows.reduce((trace, [, at, sample, failures, probe, expected]) => {
    const row = { evaluated: Number(at), observed: Number(sample), failed: Number(failures), checkoutPassed: probe === 'yes' };
    const state = evaluateWindow(trace.at(-1) ?? { active: false, streak: 0 }, row);
    assert.equal(state.label, expected, 'alert at 14:' + at);
    return [...trace, { ...state, evaluated: row.evaluated }];
  }, []);
  assert.deepEqual(states.map(({ label }) => label), ['quiet', 'pending', 'firing', 'unknown (was firing)', 'firing', 'cleared']);
  assert.match(alert, /visible dashboard leaves delivery unconfirmed without an authorized destination receipt/);
  assert.match(alert, /keep paging disabled/);
});
