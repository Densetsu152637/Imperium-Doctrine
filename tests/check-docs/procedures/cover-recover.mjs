import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const leaf = read('workflows/AGENTS.leaf.md');
const root = read('workflows/AGENTS.root.md');
const operations = read('skills/operations/SKILL.md');
const infrastructure = read('skills/operations/infrastructure.md');
const archiveSection = infrastructure.split('\n## Application archive recovery\n')[1]?.split('\n## ')[0];
const fence = '\x60\x60\x60';
const recoveryCode = archiveSection?.split(fence + 'javascript\n')[1]?.split('\n' + fence)[0];

function ownerRoute(index, cue) {
  const row = index.split('\n').find((line) => line.startsWith('| ') && line.split('|')[1].includes(cue));
  return row?.split('|')[2].trim();
}

test('checkout alert rehearsal follows observability for leaf and inherited root, while provider comparison routes to research', () => {
  const request = { text: 'Rehearse a checkout alert from the supplied timestamped service trace.', cue: 'observability' };
  const comparison = { text: 'Compare the cost of three deployment providers.', cue: 'comparing external options' };
  assert.match(root, /^Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.equal(ownerRoute(leaf, request.cue), '\x60doctrine:operations\x60', request.text);
  assert.equal(ownerRoute(leaf, comparison.cue), '\x60doctrine:research\x60', comparison.text);
  assert.match(operations, /\[Service alert rehearsal\]\(#service-alert-rehearsal\)/);
  assert.match(operations, /^## Service alert rehearsal$/m);
});

test('proposed standalone archive rehearsal ingress reaches the Operations backup contract', () => {
  const request = {
    text: 'Recover the supplied workshop archive into isolated scratch and return a receipt.',
    cue: 'standalone backup restore rehearsal',
  };
  const operationsRow = /^\| Upgrades .* \| \x60doctrine:operations\x60 \|$/m;
  assert.match(leaf, operationsRow);
  // Preview the separately owned shared route without treating it as installed evidence.
  const preview = leaf.replaceAll(request.cue, '').replace(operationsRow, (row) => row.replace(
    ' | \x60doctrine:operations\x60', ', ' + request.cue + ' | \x60doctrine:operations\x60',
  ));
  assert.equal(ownerRoute(preview, request.cue), '\x60doctrine:operations\x60', request.text);
  assert.equal(ownerRoute(preview.replace(', ' + request.cue, ''), request.cue), undefined);
  assert.match(root, /^Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.match(operations, /\[Application archive recovery\]\(infrastructure\.md#application-archive-recovery\)/);
  assert.match(archiveSection, /\[backup rehearsal contract\]\(SKILL\.md#backup-restore-rehearsal\)/);
  assert.match(operations, /^## Backup restore rehearsal$/m);
});

const session = { id: 'workshop-42', title: 'Clay basics' };
const member = (name, value) => ({ name, text: JSON.stringify(value) });
const manifest = member('manifest.json', { sequence: 42 });
const essential = member('session.json', session);
const archiveName = 'workshop.json.gz';

function makeArchive(root, members, target) {
  const source = join(root, archiveName);
  const compressed = gzipSync(JSON.stringify(members));
  writeFileSync(source, compressed, { flag: 'wx' });
  const digest = createHash('sha256').update(compressed).digest('hex');
  return { source, digest, minimumSequence: 42, target, approvedTarget: target };
}

async function recoveryExample() {
  assert.ok(recoveryCode, 'missing executable recovery example');
  return import('data:text/javascript,' + encodeURIComponent(recoveryCode));
}

test('archive rehearsal decodes a compressed export and reopens its essential workshop record in a fresh target', async () => {
  const { restoreArchive } = await recoveryExample();
  using source = mkdtempDisposableSync(join(tmpdir(), 'doctrine-archive-source-'));
  const target = mkdtempDisposableSync(join(tmpdir(), 'doctrine-archive-target-'));
  const destination = realpathSync(target.path);
  try {
    const input = makeArchive(source.path, [manifest, essential], destination);
    assert.deepEqual(await restoreArchive(input), { digest: input.digest, destination, sequence: 42, session });
    assert.deepEqual(readdirSync(destination), ['session.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(destination, 'session.json'), 'utf8')), session);
  } finally {
    target.remove();
  }
  assert.equal(existsSync(destination), false);
});

const rejectedArchives = [
  { name: 'stale point', members: [member('manifest.json', { sequence: 41 }), essential], cause: /stale or invalid archive/ },
  { name: 'missing member', members: [manifest], cause: /missing essential member/ },
  {
    name: 'incomplete essential record',
    members: [manifest, member('session.json', { id: session.id })],
    cause: /invalid session record/,
  },
  {
    name: 'malformed essential record',
    members: [manifest, { name: 'session.json', text: '{' }],
    cause: SyntaxError,
  },
  {
    name: 'escaping member',
    members: [manifest, essential, member(['..', 'outside.json'].join('/'), {})],
    cause: /unsafe member name/,
  },
  {
    name: 'duplicate member',
    members: [manifest, essential, essential],
    cause: /duplicate member/,
  },
  {
    name: 'wrong identity',
    members: [manifest, essential],
    digest: '0'.repeat(64),
    cause: /archive identity mismatch/,
  },
];

for (const { name, members, digest, cause } of rejectedArchives) {
  test('archive rehearsal rejects ' + name + ' before writing any file', async () => {
    const { restoreArchive } = await recoveryExample();
    using sandbox = mkdtempDisposableSync(join(tmpdir(), 'doctrine-archive-negative-'));
    using target = mkdtempDisposableSync(join(sandbox.path, 'restore-'));
    const destination = realpathSync(target.path);
    const input = makeArchive(sandbox.path, members, destination);
    await assert.rejects(restoreArchive({ ...input, digest: digest ?? input.digest }), cause);
    assert.deepEqual(readdirSync(destination), []);
    assert.deepEqual(readdirSync(sandbox.path).toSorted(), [archiveName, basename(target.path)].toSorted());
  });
}

test('bounded archive reads retain successive short reads until EOF', async () => {
  const { readBounded } = await recoveryExample();
  const source = Buffer.from('workshop fixture archive bytes');
  let cursor = 0;
  const shortReader = {
    async read(buffer, offset, length, position) {
      assert.equal(offset, cursor);
      assert.equal(length, buffer.length - offset);
      assert.equal(position, null);
      const end = Math.min(cursor + 3, source.length);
      const bytesRead = source.copy(buffer, offset, cursor, end);
      cursor = end;
      return { bytesRead };
    },
  };
  assert.deepEqual(await readBounded(shortReader), source);
});

for (const [bound, padding, level, cause] of [
  ['compressed', 16_384, 0, /archive size limit exceeded/],
  ['expanded', 32_768, 9, { code: 'ERR_BUFFER_TOO_LARGE' }],
]) {
  test('archive rehearsal rejects the ' + bound + ' size limit before writing', async () => {
    const { restoreArchive } = await recoveryExample();
    using sandbox = mkdtempDisposableSync(join(tmpdir(), 'doctrine-archive-limit-'));
    using target = mkdtempDisposableSync(join(sandbox.path, 'restore-'));
    const destination = realpathSync(target.path);
    const source = join(sandbox.path, archiveName);
    const bytes = gzipSync(' '.repeat(padding) + JSON.stringify([manifest, essential]), { level });
    assert.equal(bytes.length > 16_384, bound === 'compressed');
    writeFileSync(source, bytes, { flag: 'wx' });
    const digest = createHash('sha256').update(bytes).digest('hex');
    await assert.rejects(
      restoreArchive({ source, digest, minimumSequence: 42, target: destination, approvedTarget: destination }),
      cause,
    );
    assert.deepEqual(readdirSync(destination), []);
  });
}

function evaluateWindow(previous, row) {
  if (row.observed !== row.evaluated || row.attempts !== 20 || row.failed > row.attempts) {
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

test('service alert fires on complete fresh failures and clears after verified recovery despite a stale and an incomplete window', () => {
  const alert = operations.split('\n## Service alert rehearsal\n')[1];
  const rows = [...alert.matchAll(/^\| 14:(\d{2}) \| 14:(\d{2}) \| (\d+) \| (\d+) \| (yes|no) \| ([^|]+) \|$/gm)];
  assert.equal(rows.length, 8);
  const states = rows.reduce((trace, [, at, sample, total, failures, probe, expected]) => {
    const row = {
      evaluated: Number(at),
      observed: Number(sample),
      attempts: Number(total),
      failed: Number(failures),
      checkoutPassed: probe === 'yes',
    };
    const state = evaluateWindow(trace.at(-1) ?? { active: false, streak: 0 }, row);
    assert.equal(state.label, expected, 'alert at 14:' + at);
    return [...trace, { ...state, evaluated: row.evaluated }];
  }, []);
  assert.deepEqual(states.map(({ label }) => label), [
    'quiet', 'pending', 'firing', 'unknown (was firing)', 'firing', 'unknown (was firing)', 'firing', 'cleared',
  ]);
  assert.match(alert, /visible dashboard leaves delivery unconfirmed without an authorized destination receipt/);
  assert.match(alert, /keep paging disabled/);
});
