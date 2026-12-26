import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { packaged, sha256 } from '../../../scripts/hosts/lib/pack.mjs';

const rule = 'rules/active.txt';
const retired = 'compat/retired.txt';
const index = 'generated/index.json';
const note = 'docs/petal.txt';
const translation = 'translations/old.txt';
const header = 'vendor/petal/petal.h';
const license = 'vendor/petal/LICENSE';
const releases = 'vendor/petal/RELEASES.txt';
const privateEntry = 'fixture-excluded/notes.txt';
const redacted = 'Private entry (redacted)';

const sourceFiles = {
  [rule]: 'paint = blue',
  [retired]: 'previous rule syntax',
  [note]: 'Local notes about flower illustrations',
  [translation]: 'Unattributed sample translation',
  [header]: '#define PETAL_VERSION "2.4.1"',
  [license]: 'Petal fixture license',
  [releases]: 'Petal release 2.4.1',
};
const sourceRecords = {
  loader: { path: rule, owner: 'Rules' },
  retirement: { path: retired, owner: 'Rules' },
  history: { path: note, owner: 'Docs' },
  legacy: { path: translation, owner: 'Rules' },
  generator: { input: rule, output: index, owner: 'Packaging' },
  vendor: { component: 'Petal', header, license, releases, owner: 'Vendor intake' },
};
const proposal = { package: 'sprout-rules', channel: 'preview', paths: [rule, header, license, index] };
const stagedEntries = {
  [rule]: sourceFiles[rule],
  [header]: sourceFiles[header],
  [license]: sourceFiles[license],
  [privateEntry]: 'private synthetic entry',
};

function writeFiles(dir, entries) {
  for (const [path, content] of Object.entries(entries)) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

const childEnvironmentKeys = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR']);

function gitEnvironment(globalConfig, parentEnvironment) {
  const platform = Object.fromEntries(Object.entries(parentEnvironment)
    .filter(([name]) => childEnvironmentKeys.has(name.toUpperCase())));
  return { ...platform, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' };
}

function git(cwd, args, env) {
  return execFileSync('git', args, {
    cwd, env, encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function temporaryRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'doctrine-cover-origin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function commitFixture(repository, sources, run) {
  writeFiles(repository, sources);
  run(['init', '--quiet', '--template=']);
  run(['add', '--force', '--', ...Object.keys(sources)]);
  run([
    '-c', 'user.name=Docs fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '--quiet', '-m', 'Inventory fixture',
  ]);
}

function setup(t, sources = sourceFiles, parentEnvironment = process.env) {
  const root = temporaryRoot(t);
  const repository = join(root, 'repo');
  const emptyConfig = join(root, 'empty-git-config');
  const emptyHooks = join(root, 'empty-hooks');
  writeFileSync(emptyConfig, '');
  mkdirSync(emptyHooks);

  // Keep host config, attributes and hooks out of this temporary repository.
  const env = gitEnvironment(emptyConfig, parentEnvironment);
  const options = ['-c', `core.hooksPath=${emptyHooks}`, '-c', `core.attributesFile=${emptyConfig}`];
  const run = (args) => git(repository, [...options, ...args], env);
  commitFixture(repository, sources, run);
  const revision = run(['rev-parse', 'HEAD']);
  writeFileSync(join(root, 'external-fixture.zip'), 'opaque synthetic archive');
  const paths = run(['ls-tree', '-r', '--name-only', revision]).split(/\r?\n/);
  const tracked = new Map(paths.map((path) => [path, run(['show', `${revision}:${path}`])]));
  return { root, revision, tracked };
}

// Keep the staged bytes and their listing distinct from the checkout and proposed paths.
function stage(root, name, entries) {
  const bytes = Buffer.from(JSON.stringify(entries));
  const archive = join(root, `${name}.json`);
  writeFileSync(archive, bytes);
  const staged = readFileSync(archive);
  const directory = join(root, name);
  writeFiles(directory, JSON.parse(staged.toString('utf8')));
  return { digest: sha256(staged), listingSource: 'staged entry list', paths: packaged(directory) };
}

function vendorEvidence(tracked, vendor) {
  const marker = tracked.get(vendor.header)?.match(/^#define PETAL_VERSION "(\d+\.\d+\.\d+)"$/)?.[1];
  const noteVersion = tracked.get(vendor.releases)?.match(/^Petal release (\d+\.\d+\.\d+)$/)?.[1];
  const version = marker && marker === noteVersion ? marker : 'unknown';
  return [
    [vendor.header, version === 'unknown'
      ? `${vendor.component} version unknown`
      : `${vendor.component} ${version} inferred from header and release notes`],
    [vendor.license, `bundled license for ${vendor.component}`],
    [vendor.releases, 'upstream release notes'],
  ].filter(([path]) => tracked.has(path)).map(([path, evidence]) =>
    ({ path, class: 'vendored', owner: vendor.owner, evidence }));
}

function originRecords(tracked) {
  const { loader, retirement, history, legacy, generator, vendor } = sourceRecords;
  const candidates = [
    { ...loader, class: 'first-party', disposition: 'active', evidence: 'loader record' },
    { ...retirement, class: 'first-party', disposition: 'tracked retired', evidence: 'retirement record' },
    { path: history.path, owner: history.owner, class: 'first-party', evidence: 'local history, unrelated name match' },
    { ...legacy, class: 'unknown', disposition: 'provenance unverified', evidence: 'source record unavailable' },
    ...vendorEvidence(tracked, vendor),
  ].filter(({ path }) => tracked.has(path));
  const generated = { path: generator.output, owner: generator.owner, class: 'generated',
    evidence: `generator record maps ${generator.input}` };
  const sourceOrigins = tracked.has(generator.input) ? [...candidates, generated] : candidates;
  return new Map(sourceOrigins.map(({ path, ...record }) => [path, record]));
}

function reconcile({ revision, tracked }, staged) {
  const paths = [...new Set([...tracked.keys(), ...proposal.paths, ...staged.paths])];
  const origins = originRecords(tracked);
  const rows = paths.map((path) => {
    const inProposal = proposal.paths.includes(path);
    const inExport = staged.paths.includes(path);
    const origin = origins.get(path) ?? { class: 'unknown', owner: 'Packaging', evidence: staged.listingSource };
    const disposition = origin.disposition ?? (inExport && !inProposal ? 'unexpected in export'
      : inProposal && !inExport ? 'missing from export' : inExport ? 'included' : 'repository only');
    return [path === privateEntry ? redacted : path, origin.class, disposition, origin.owner, origin.evidence,
      inProposal ? 'yes' : 'no', inExport ? 'yes' : 'no'];
  });
  const { package: packageName, channel } = proposal;
  return { packageName, channel, revision, digest: staged.digest, listingSource: staged.listingSource, rows };
}

function rehearsalHolds({ rows }, isolated) {
  const mismatches = rows.filter((row) => row[5] !== row[6]).map(([path, , disposition]) => [path, disposition]);
  return isolated ? mismatches : [...mismatches, ['network isolation', 'unverified']];
}

const onboarding = readFileSync(new URL('../../../skills/coding/onboarding.md', import.meta.url), 'utf8');
const releaseGuide = readFileSync(new URL('../../../skills/operations/release.md', import.meta.url), 'utf8');
const worked = onboarding.split('### Worked file inventory')[1];

function workedRows() {
  return worked.split(/\r?\n/).filter((line) => line.startsWith('| ')).slice(2)
    .map((row) => row.split('|').slice(1, -1).map((cell) => cell.trim()));
}

test('cover-origin reconciles the documented worked inventory with a pinned tree and a staged export', (t) => {
  const candidate = setup(t);
  const staged = stage(candidate.root, 'preview', stagedEntries);
  const { rows, ...identity } = reconcile(candidate, staged);

  assert.deepEqual(identity, {
    packageName: 'sprout-rules', channel: 'preview', revision: candidate.revision,
    digest: sha256(readFileSync(join(candidate.root, 'preview.json'))), listingSource: 'staged entry list',
  });
  assert.match(worked, /sprout-rules.*preview channel.*C is the pinned candidate commit.*P is the SHA-256/);
  assert.deepEqual(rows.toSorted(), workedRows().toSorted());
  assert.ok(!JSON.stringify(rows).includes(privateEntry));
});

test('cover-origin holds missing and extra files before extraction and requires observed isolation', (t) => {
  const candidate = setup(t);
  const missing = reconcile(candidate, stage(candidate.root, 'missing', stagedEntries));
  const restored = { ...stagedEntries, [index]: '{"rule":"active"}' };
  const extra = reconcile(candidate, stage(candidate.root, 'extra', restored));
  const cleanEntries = Object.fromEntries(Object.entries(restored).filter(([path]) => path !== privateEntry));
  const clean = reconcile(candidate, stage(candidate.root, 'clean', cleanEntries));

  assert.deepEqual(rehearsalHolds(missing, true).toSorted(),
    [[index, 'missing from export'], [redacted, 'unexpected in export']].toSorted());
  assert.deepEqual(rehearsalHolds(extra, true), [[redacted, 'unexpected in export']]);
  assert.notEqual(missing.digest, extra.digest);
  assert.deepEqual(rehearsalHolds(clean, false), [['network isolation', 'unverified']]);
  assert.deepEqual(rehearsalHolds(clean, true), []);
  const rehearsal = releaseGuide.split('## Staged release rehearsal')[1].split('## Public repository export')[0];
  assert.match(rehearsal, /reconcile paths.*verify network isolation before extraction, installation and smoke.*Hold missing or unexpected paths, links and special entries.*Install offline/s);
});

test('cover-origin reports unknown vendor version from incomplete, repeated or conflicting markers', (t) => {
  const { [releases]: _, ...withoutNotes } = sourceFiles;
  const alternatives = [
    withoutNotes,
    { ...sourceFiles, [releases]: sourceFiles[header] },
    { ...sourceFiles, [releases]: 'Petal release 2.4.0' },
  ];
  for (const sources of alternatives) {
    const candidate = setup(t, sources);
    const inventory = reconcile(candidate, stage(candidate.root, 'preview', stagedEntries));
    assert.deepEqual(inventory.rows.find(([path]) => path === header),
      [header, 'vendored', 'included', 'Vendor intake', 'Petal version unknown', 'yes', 'yes']);
    assert.deepEqual(inventory.rows.find(([path]) => path === license),
      [license, 'vendored', 'included', 'Vendor intake', 'bundled license for Petal', 'yes', 'yes']);
    assert.deepEqual(inventory.rows.find(([path]) => path === note),
      [note, 'first-party', 'repository only', 'Docs', 'local history, unrelated name match', 'no', 'no']);
  }
});

test('cover-origin fixture excludes invoking Git hooks and inherited configuration', (t) => {
  const root = temporaryRoot(t);
  const configuredHooks = join(root, 'configured-hooks');
  const configuredGlobal = join(root, 'configured-git');
  const marker = 'ambient-hook-marker';
  mkdirSync(configuredHooks);
  writeFileSync(join(configuredHooks, 'pre-commit'),
    `#!/bin/sh\nprintf '%s\\n' invoked > ${marker}\n`, { mode: 0o755 });

  const env = gitEnvironment(configuredGlobal, process.env);
  git(root, ['config', '--file', configuredGlobal, 'core.hooksPath', configuredHooks], env);
  const controlRepository = join(root, 'control');
  commitFixture(controlRepository, { [rule]: sourceFiles[rule] }, (args) => git(controlRepository, args, env));
  assert.equal(readFileSync(join(controlRepository, marker), 'utf8').trim(), 'invoked');

  const isolated = setup(t, sourceFiles, env);
  assert.equal(existsSync(join(isolated.root, 'repo', marker)), false);
  assert.equal(isolated.tracked.get(rule), sourceFiles[rule]);
});
