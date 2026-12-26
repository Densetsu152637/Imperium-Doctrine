import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANIFEST_NAME, verifyInstall } from '../../../scripts/hosts/lib/install.mjs';
import { LOCK_NAME, sha256 } from '../../../scripts/hosts/lib/pack.mjs';
import { run as install } from '../../../scripts/hosts/host-install.mjs';
import { runWorkflow } from '../../../scripts/orchestrations/runtime.mjs';
import { valueProblems } from '../../../scripts/orchestrations/schema.mjs';

const root = new URL('../../../', import.meta.url);
const workflow = readFileSync(new URL('workflows/release-gates.js', root), 'utf8');
const contract = JSON.parse(readFileSync(new URL('orchestrations/release-gates/contract.json', root), 'utf8'));
const copy = 'Version 1.4.0 is ready for review.';
const identity = {
  destination: 'sample/preview', version: '1.4.0', revision: 'a'.repeat(40),
  artifactDigest: 'b'.repeat(64), url: 'https://example.test/sample/preview', copy,
};
const candidate = { ...identity, minObservedAt: '2026-01-01T12:00:00.000Z' };
const approved = { ...identity, decision: 'approved' };
const observed = { ...identity, observedAt: '2026-01-01T12:05:00.000Z' };
const packet = { candidate, approvals: [approved], readbacks: [observed] };

async function review(input) {
  const args = { mode: 'evidence', packages: [], packet: input };
  assert.deepEqual(valueProblems(contract.args, args), []);
  const run = await runWorkflow({ source: workflow, args });
  assert.equal(run.error, null);
  assert.deepEqual(run.trace, []);
  assert.deepEqual(valueProblems(contract.returns, run.result), []);
  assert.equal(run.result.mode, 'evidence');
  assert.equal(run.result.verified, false);
  assert.equal(run.result.authorized, false);
  assert.equal(run.result.published, false);
  assert.equal(run.result.pushed, false);
  return run.result;
}

test('operator release-gates mode matches exact supplied facts without authority', async () => {
  assert.deepEqual(await review(packet), {
    mode: 'evidence', order: [], rows: [], packages: [], advice: [], problems: [], verified: false, remaining: [],
    published: false, pushed: false, authorizes: 'root', status: 'match', reasons: [], authorized: false,
  });
});

test('operator release-gates mode holds changed, stale, deferred and ambiguous records', async () => {
  const proposals = [
    [{ ...packet, candidate: { ...candidate, artifactDigest: 'c'.repeat(64) } }, { code: 'mismatch', source: 'approval', field: 'artifactDigest' }],
    [{ ...packet, readbacks: [{ ...observed, url: 'https://example.test/sample/old' }] }, { code: 'mismatch', source: 'readback', field: 'url' }],
    [{ ...packet, readbacks: [{ ...observed, observedAt: '2026-01-01T11:59:59.000Z' }] }, { code: 'stale-readback' }],
    [{ ...packet, approvals: [{ ...approved, decision: 'deferred' }] }, { code: 'approval-deferred' }],
    [{ ...packet, candidate: { ...candidate, copy: copy + '!' } }, { code: 'mismatch', source: 'approval', field: 'copy' }],
    [{ ...packet, readbacks: [] }, { code: 'missing-evidence', source: 'readback' }],
    [{ ...packet, approvals: [approved, approved] }, { code: 'ambiguous-evidence', source: 'approval' }],
    [{ ...packet, approvals: [{ ...approved, artifactDigest: 'not-a-digest' }] }, { code: 'invalid-evidence', source: 'approval' }],
    [{ ...packet, candidate: null }, { code: 'invalid-candidate' }],
  ];
  for (const [input, reason] of proposals) {
    const result = await review(input);
    assert.equal(result.status, 'hold');
    assert.ok(result.reasons.some((actual) => JSON.stringify(actual) === JSON.stringify(reason)), reason.code);
  }
});

test('operator mode rejects identical malformed locators before matching', async () => {
  const invalid = [
    'missing-scheme.example', 'https://', 'http://example.test/sample', 'https://@example.test/sample',
    'https://example..test/sample', 'https://example.test:65536/sample', 'https://example.test/%QZ',
    'https://example.test/sample#fragment', 'https://example.test/a path', 'https://example.test/a\\b',
    'https://example.test/sample\n',
  ];
  for (const url of invalid) {
    const result = await review({
      candidate: { ...candidate, url },
      approvals: [{ ...approved, url }],
      readbacks: [{ ...observed, url }],
    });
    assert.equal(result.status, 'hold', JSON.stringify(url));
    assert.deepEqual(result.reasons, [{ code: 'invalid-candidate' }]);
  }
  const badReadback = await review({ ...packet, readbacks: [{ ...observed, url: 'wrong locator' }] });
  assert.deepEqual(badReadback.reasons, [{ code: 'invalid-evidence', source: 'readback' }]);
});

// The staged public quick start has a fixture route and an independent authorized route.
// It reads only the installed sample record and the disposable profile. It has no network client.
const integration = [
  "import { readFileSync, existsSync } from 'node:fs';",
  "import { resolve } from 'node:path';",
  "const [route, profile] = process.argv.slice(2);",
  "const asset = new URL('sample.json', import.meta.url);",
  "const sample = JSON.parse(readFileSync(asset, 'utf8'));",
  "const grant = resolve(profile, 'grant.json');",
  "if (route === 'account' && (!existsSync(grant) || JSON.parse(readFileSync(grant, 'utf8')).account !== true)) {",
  "  process.stdout.write(JSON.stringify({ status: 'denied', support: 'integration-owner' }));",
  "  process.exitCode = 3;",
  "} else {",
  "  process.stdout.write(JSON.stringify({ status: 'ready', route, title: sample.title, asset: asset.href }));",
  "}",
].join('\n');
const entries = { 'quick-start.mjs': integration, 'sample.json': '{"title":"Hello from the archive"}' };
const archiveFiles = [LOCK_NAME, ...Object.keys(entries)];
const minimalEnv = {
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
};

function disposable(t) {
  const base = realpathSync(tmpdir());
  const dir = mkdtempSync(join(base, 'doctrine-stage-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(dir)), base);
    rmSync(dir, { recursive: true });
  });
  return dir;
}

function archives(dir) {
  const source = join(dir, 'checkout');
  mkdirSync(source);
  for (const [file, body] of Object.entries(entries)) writeFileSync(join(source, file), body);
  const files = Object.fromEntries(Object.entries(entries).map(([file, body]) => [file, sha256(Buffer.from(body))]));
  writeFileSync(join(source, LOCK_NAME), JSON.stringify({ schema: 'doctrine-pack/1', host: 'generic', files }));
  const exact = join(dir, 'candidate.tar');
  const incomplete = join(dir, 'incomplete.tar');
  pack(exact, source, archiveFiles);
  pack(incomplete, source, archiveFiles.filter((file) => file !== 'sample.json'));
  const nonregular = join(dir, 'directory-member.tar');
  const sample = join(source, 'sample.json');
  rmSync(sample);
  mkdirSync(sample);
  pack(nonregular, source, archiveFiles);
  rmdirSync(sample);
  writeFileSync(sample, entries['sample.json']);
  return { exact, exactDigest: hash(exact), incomplete, nonregular, source };
}

function pack(archive, source, files) {
  execFileSync('tar', ['-cf', archive, '-C', source, ...files], { env: minimalEnv, timeout: 10000 });
}

function hash(path) {
  return sha256(readFileSync(path));
}

function stage(archive, expectedDigest, scratch, target) {
  // List and extract the same checked bytes. Neither operation can reopen a changed path.
  const bytes = readFileSync(archive);
  const digest = sha256(bytes);
  if (digest !== expectedDigest) return { code: 1, out: 'archive digest mismatch' };
  const options = { encoding: 'utf8', env: minimalEnv, timeout: 10000, input: bytes };
  const files = execFileSync('tar', ['-tf', '-'], options).trimEnd().split(/\r?\n/).sort();
  const members = execFileSync('tar', ['-tvf', '-'], options).trimEnd().split(/\r?\n/);
  if (members.length !== files.length || members.some((member) => !member.startsWith('-'))) {
    return { code: 1, out: 'archive contains a non-regular member' };
  }
  if (JSON.stringify(files) !== JSON.stringify(archiveFiles.toSorted())) return { code: 1, out: 'archive inventory mismatch' };
  mkdirSync(scratch);
  execFileSync('tar', ['-xf', '-', '-C', scratch], options);
  return { digest, ...install(['--pack', scratch, '--target', target, '--host', 'generic']) };
}

function start(entry, route, profile, target) {
  return spawnSync(process.execPath, [
    '--permission', '--allow-fs-read=' + target, '--allow-fs-read=' + profile, entry, route, profile,
  ], { cwd: profile, env: {}, encoding: 'utf8', timeout: 10000 });
}

const stageTest = 'exact staged archive installs and starts public integration outside the checkout';
const netns = '/proc/self/ns/net';
const namespaceFlags = ['--user', '--map-root-user', '--net', '--'];

function checkNetworkBoundary(t) {
  const outer = process.env.DOCTRINE_RELEASE_PARENT_NETNS;
  if (!outer) return;
  const inner = readlinkSync(netns);
  assert.notEqual(inner, outer, 'rehearsal must use a different Linux network namespace');
  const interfaces = Object.values(networkInterfaces()).flat();
  assert.ok(interfaces.every((address) => address.internal), 'isolated namespace exposes no external network interface');
  t.diagnostic('verified network isolation: distinct namespace, no external interface');
}

test('stage install and smoke under a verified network-disabled boundary', (t) => {
  if (process.platform !== 'linux') {
    t.skip('unverified: the Linux network namespace boundary is unavailable on this host');
    return;
  }
  const probe = spawnSync('unshare', [...namespaceFlags, 'readlink', netns], {
    env: minimalEnv, encoding: 'utf8', timeout: 10000,
  });
  if (probe.error?.code === 'ENOENT' || probe.status === 1) {
    t.skip('unverified: the installed unshare command cannot enter a user network namespace');
    return;
  }
  assert.equal(probe.status, 0, probe.error?.message ?? probe.stderr);
  const outer = readlinkSync(netns);
  assert.match(probe.stdout.trim(), /^net:\[\d+\]$/);
  assert.notEqual(probe.stdout.trim(), outer);
  const check = spawnSync('unshare', [
    ...namespaceFlags, process.execPath, '--test', '--test-reporter=tap',
    '--test-name-pattern=^' + stageTest + '$', fileURLToPath(import.meta.url),
  ], {
    env: { ...minimalEnv, DOCTRINE_RELEASE_PARENT_NETNS: outer }, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(check.status, 0, (check.error?.message ?? '') + check.stdout + check.stderr);
  assert.match(check.stdout, /verified network isolation: distinct namespace, no external interface/);
  assert.match(check.stdout, /^# pass 1$/m);
  assert.match(check.stdout, /^# skipped 0$/m);
});

test(stageTest, (t) => {
  checkNetworkBoundary(t);
  const dir = disposable(t);
  const { exact, exactDigest, incomplete, nonregular, source } = archives(dir);
  const scratch = join(dir, 'unpacked');
  const target = join(dir, 'installed');
  const profile = join(dir, 'fresh-profile');
  mkdirSync(profile);
  assert.equal(stage(exact, '0'.repeat(64), scratch, target).out, 'archive digest mismatch');
  assert.equal(stage(incomplete, hash(incomplete), scratch, target).out, 'archive inventory mismatch');
  assert.equal(stage(nonregular, hash(nonregular), scratch, target).out, 'archive contains a non-regular member');
  assert.equal(existsSync(target), false);
  assert.equal(existsSync(scratch), false);
  const result = stage(exact, exactDigest, scratch, target);
  assert.equal(result.code, 0, result.out);
  assert.equal(result.digest, exactDigest);
  assert.ok(existsSync(join(target, MANIFEST_NAME)));
  assert.deepEqual(verifyInstall(target), []);

  const entry = join(target, 'quick-start.mjs');
  const startPublic = start(entry, 'fixture', profile, target);
  assert.equal(startPublic.status, 0, startPublic.stderr);
  const publicResult = JSON.parse(startPublic.stdout);
  assert.equal(publicResult.status, 'ready');
  assert.equal(publicResult.title, 'Hello from the archive');
  assert.equal(fileURLToPath(publicResult.asset), join(target, 'sample.json'));

  const forbiddenFallback = start(join(source, 'quick-start.mjs'), 'fixture', profile, target);
  assert.notEqual(forbiddenFallback.status, 0);
  assert.match(forbiddenFallback.stderr, /ERR_ACCESS_DENIED/);
  rmSync(join(target, 'sample.json'));
  const lost = start(entry, 'fixture', profile, target);
  assert.notEqual(lost.status, 0);
  assert.match(lost.stderr, /ENOENT/);
});

test('the staged account route denies the credential-free profile independently', (t) => {
  const dir = disposable(t);
  const { exact, exactDigest } = archives(dir);
  const target = join(dir, 'installed');
  const profile = join(dir, 'fresh-profile');
  mkdirSync(profile);
  assert.equal(stage(exact, exactDigest, join(dir, 'unpacked'), target).code, 0);
  const entry = join(target, 'quick-start.mjs');
  const denied = start(entry, 'account', profile, target);
  assert.equal(denied.status, 3, denied.stderr);
  assert.deepEqual(JSON.parse(denied.stdout), { status: 'denied', support: 'integration-owner' });
  writeFileSync(join(profile, 'grant.json'), '{"account":true}');
  const authorizedFixture = start(entry, 'account', profile, target);
  assert.equal(authorizedFixture.status, 0, authorizedFixture.stderr);
  assert.equal(JSON.parse(authorizedFixture.stdout).route, 'account');
});
