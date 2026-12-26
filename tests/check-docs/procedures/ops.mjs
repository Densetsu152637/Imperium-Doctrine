import assert from 'node:assert/strict';
import { existsSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

function section(doc, heading) {
  const [, body] = doc.split(`\n## ${heading}\n`);
  assert.ok(body, `Missing Operations section: ${heading}`);
  return body.split('\n## ')[0];
}

function fencedExample(doc, language) {
  const fence = '\x60\x60\x60';
  const [, code] = doc.split(`${fence}${language}\n`);
  assert.ok(code, `Missing ${language} example`);
  return code.split(`\n${fence}`)[0];
}

test('both role entrances reach Operations for infrastructure work, while release tagging keeps its own procedure', () => {
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  const leaf = read('workflows/AGENTS.leaf.md');
  assert.match(leaf, /^\| [^\n]*(?:[Ii]nfrastructure)[^\n]+\| `doctrine:operations` \|$/m);
  const operations = read('skills/operations/SKILL.md');
  assert.match(operations, /Load when:.*backup restore rehearsal/);
  assert.match(operations, /\[Release\]\(release\.md\): versioning, tagging/);
  assert.match(operations, /\[Backup restore rehearsal\]\(#backup-restore-rehearsal\)/);
  assert.match(operations, /\[Service supervision\]\(#service-supervision\)/);
});

test('the supervised web process and worker have separate readiness and restart settings', () => {
  const supervision = section(read('skills/operations/SKILL.md'), 'Service supervision');
  const { apps } = JSON.parse(fencedExample(supervision, 'json'));
  assert.deepEqual(apps.map(({ name, script }) => [name, script]), [
    ['orders-web', './src/web.mjs'],
    ['orders-worker', './src/worker.mjs'],
  ]);
  for (const app of apps) {
    assert.equal(app.wait_ready, true);
    assert.ok(app.listen_timeout > 0);
    assert.ok(app.kill_timeout > 0);
    assert.equal(app.autorestart, true);
  }
  assert.match(supervision, /port or runtime conflict.*before starting/);
  assert.match(supervision, /unrelated process.*identity/);
});

function evidenceRows(doc) {
  return doc.split('\n').filter((line) => line.startsWith('| ')).slice(2)
    .map((line) => line.slice(2, -2).split(' | ').map((cell) => cell.replaceAll('\x60', '')));
}

test('supervision checks attribution before changing service state', () => {
  const supervision = section(read('skills/operations/SKILL.md'), 'Service supervision');
  const attribution = supervision.indexOf('Before any lifecycle action');
  const stop = supervision.indexOf('Stop only the verified entry');
  assert.ok(attribution >= 0 && attribution < stop);
  for (const fact of ['supervisor instance', 'working directory', 'executable', 'task authority', 'process-cleanup']) {
    assert.ok(supervision.slice(attribution, stop).includes(fact), `missing attribution fact: ${fact}`);
  }

  const rows = evidenceRows(supervision);
  const [, matched, collision, finished] = rows;
  const [, expectedEntry, expectedWorker, expectedBystander] = rows[0];
  assert.equal(matched[1], expectedEntry);
  assert.equal(matched[2], expectedWorker);
  assert.equal(matched[3], expectedBystander);
  assert.match(matched[4], /^Stop verified entry 7 and restart after drain/);
  assert.equal(collision[1], expectedEntry);
  assert.notEqual(collision[2], expectedWorker);
  assert.equal(collision[3], expectedBystander);
  assert.match(collision[4], /^Hold before stop or restart/);
  assert.equal(finished[3], expectedBystander);
  assert.match(finished[4], /queue probe consumed the test job/);
});

test('staged snapshots keep ingress on the old service until placement, readiness and rollback are verified', () => {
  const rollout = section(read('skills/operations/SKILL.md'), 'Staged service rollout');
  const expectedDigest = rollout.match(/candidate image `(sha256:[a-f0-9]{64})`/)?.[1];
  assert.ok(expectedDigest, 'Missing candidate image digest');
  const steps = rollout.match(/^\d\. .*$/gm);
  assert.ok(steps, 'missing ordered rollout steps');
  const verify = steps.findIndex((step) => step.includes('Before switching ingress'));
  const switchRoute = steps.findIndex((step) => step.includes('Switch ingress only after'));
  assert.ok(verify >= 0 && verify < switchRoute);
  for (const gate of ['running image digest', 'volume', 'recovery point', 'readiness', 'rollback target']) {
    assert.ok(steps[verify].includes(gate), `missing ingress gate: ${gate}`);
  }

  const [staging, wrongVolume, noRollback, complete] = evidenceRows(rollout);
  assert.match(complete[1], /^host-b \/ orders-b \/ /);
  assert.ok(complete[1].includes(expectedDigest), 'Observed image must match the staged candidate');
  assert.match(complete[2], /^HTTP 200, sequence 84$/);
  assert.match(complete[3], /orders-v1.*reachable/);
  assert.equal(complete[4], 'orders-v1 to orders-v2');

  const gateCases = [[staging, 2], [wrongVolume, 1], [noRollback, 3]];
  for (const [snapshot, failingColumn] of gateCases) {
    assert.notEqual(snapshot[failingColumn], complete[failingColumn]);
    for (const passedColumn of [1, 2, 3].filter((column) => column !== failingColumn)) {
      assert.equal(snapshot[passedColumn], complete[passedColumn]);
    }
    assert.equal(snapshot[4], 'orders-v1 stays live');
  }
});

async function prepareRestore(directory) {
  const full = join(directory, 'full.sqlite');
  const increment = join(directory, 'increment.sql');
  using source = new DatabaseSync(':memory:');
  source.exec("CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT NOT NULL); INSERT INTO orders VALUES (101, 'open');");
  await backup(source, full);
  writeFileSync(increment, "BEGIN; INSERT INTO orders VALUES (102, 'open'), (103, 'cancelled'); COMMIT;");
  return { full, increment };
}

async function restoreExample() {
  const guide = section(read('skills/operations/SKILL.md'), 'Backup restore rehearsal');
  const code = fencedExample(guide, 'javascript');
  return import(`data:text/javascript,${encodeURIComponent(code)}`);
}

test('SQLite rehearsal restores a native full backup and increment, passes the order read, and disposes the target', async (context) => {
  const { restoreFixture } = await restoreExample();
  using files = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-source-'));
  const backupFiles = await prepareRestore(files.path);
  const recoveryTimeObjectiveMs = 30000;
  const startedAt = performance.now();
  const target = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-target-'));
  try {
    const approvedTarget = realpathSync(target.path);
    const receipt = restoreFixture({ ...backupFiles, target: target.path, approvedTarget });
    const elapsedMs = Math.round(performance.now() - startedAt);
    assert.ok(elapsedMs <= recoveryTimeObjectiveMs);
    assert.equal(receipt.recoveredThrough, 103);
    assert.deepEqual(receipt.openOrders, [101, 102]);
    assert.ok(existsSync(join(target.path, 'restored.sqlite')));
    context.diagnostic(`Recovered through order ${receipt.recoveredThrough} in ${elapsedMs} ms`);
  } finally {
    target.remove();
  }
  assert.equal(existsSync(target.path), false);
});

test('SQLite rehearsal refuses a missing increment before copying the full backup', async () => {
  const { restoreFixture } = await restoreExample();
  using files = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-source-'));
  const backupFiles = await prepareRestore(files.path);
  using target = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-target-'));
  assert.throws(() => restoreFixture({
    ...backupFiles,
    increment: join(files.path, 'missing.sql'),
    target: target.path,
    approvedTarget: realpathSync(target.path),
  }), { code: 'ENOENT' });
  assert.equal(existsSync(join(target.path, 'restored.sqlite')), false);
});

test('SQLite rehearsal refuses a mismatched restore destination without writing to either target', async () => {
  const { restoreFixture } = await restoreExample();
  using files = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-source-'));
  const backupFiles = await prepareRestore(files.path);
  using approved = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-target-'));
  using other = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-other-'));
  assert.throws(() => restoreFixture({
    ...backupFiles,
    target: other.path,
    approvedTarget: realpathSync(approved.path),
  }), /unexpected restore target/);
  assert.equal(existsSync(join(other.path, 'restored.sqlite')), false);
  assert.equal(existsSync(join(approved.path, 'restored.sqlite')), false);
});

test('SQLite rehearsal rejects a valid increment that restores the wrong application state', async () => {
  const { restoreFixture } = await restoreExample();
  using files = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-source-'));
  const backupFiles = await prepareRestore(files.path);
  writeFileSync(backupFiles.increment, "INSERT INTO orders VALUES (102, 'cancelled'), (103, 'cancelled');");
  using target = mkdtempDisposableSync(join(tmpdir(), 'doctrine-ops-target-'));
  assert.throws(() => restoreFixture({
    ...backupFiles,
    target: target.path,
    approvedTarget: realpathSync(target.path),
  }), /unexpected open orders/);
});
