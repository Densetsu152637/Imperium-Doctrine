import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';
import { assemble, readFragments, renderBlock } from '../../../scripts/changelog-assemble.mjs';
import { runWorkflow } from '../../../scripts/orchestrations/runtime.mjs';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
const release = 'skills/operations/release.md';
const evidence = '.github/release-validation.md';

function section(path, heading) {
  const text = read(path);
  const start = text.indexOf('\n## ' + heading + '\n');
  assert.notEqual(start, -1, `${path} must have a section named ${heading}`);
  return text.slice(start + 1).split('\n## ')[0];
}

test('release preparation and independent review reach evidence from existing owners', () => {
  const leaf = read('workflows/AGENTS.leaf.md');
  const rootGuide = read('workflows/AGENTS.root.md');
  assert.match(leaf, /\| Upgrades [^\n]*releases[^\n]*doctrine:operations/);
  assert.match(rootGuide, /Shared owners: every entry in the \[leaf index\]\(AGENTS.leaf.md#leaf-index\)/);
  assert.match(rootGuide, /Feature PRs; pushes, PRs and merges \| .doctrine:git-publication/);
  assert.match(read('skills/git-publication/SKILL.md'), /## Release trains[\s\S]*\.\.\/operations\/SKILL\.md/);
  assert.match(read('skills/operations/SKILL.md'), /\[Release\]\(release\.md\)/);
  assert.match(read(release), /A leaf prepares the release and reports\. Root runs a tag push or publish/);
  assert.match(read(evidence), /\.\.\/skills\/operations\/release\.md#release-evidence-review/);
});

test('release evidence review holds wrong contribution, artifact, channel and run records', () => {
  const review = section(release, 'Release evidence review');
  assert.match(section(release, 'Release notes and contribution manifest'), /unmerged.*already released/i);
  assert.match(review, /approved signer when the repository requires signed tags/i);
  assert.match(review, /subject digest.*source revision/i);
  assert.match(review, /staging.*production/i);
  assert.match(review, /previous target.*fallback/i);
  const run = section(evidence, 'Release run identity');
  assert.match(run, /same run ID and attempt[\s\S]*mixed attempts/i);
  assert.match(run, /tag object.*peeled commit/i);
  assert.match(run, /different object.*requires investigation/i);
});

test('mobile release requires each physical platform and project coverage', () => {
  const mobile = section(release, 'Mobile release evidence');
  assert.match(mobile, /project's coverage requirements/i);
  assert.match(mobile, /physical iOS and Android devices/i);
  assert.match(mobile, /artifact digest/i);
  assert.match(mobile, /Android emulator[\s\S]*unverified/i);
});

test('public export and deployed review record distinct blockers', () => {
  const staged = section(release, 'Public repository export');
  assert.match(staged, /license[\s\S]*contribution guidance[\s\S]*quick start/i);
  assert.match(staged, /independent reviewer[\s\S]*retained history/i);
  assert.match(staged, /placeholder[\s\S]*manual review/i);
  assert.match(staged, /present in retained history blocks the export/i);
  const deployed = section(release, 'Deployed readiness evidence');
  assert.match(deployed, /artifact digest[\s\S]*observation window/i);
  assert.match(deployed, /baseline[\s\S]*threshold/i);
  assert.match(deployed, /HTTP[\s\S]*asset[\s\S]*stream/i);
  assert.match(deployed, /unavailable[\s\S]*unverified/i);
});

const head = '8b8947c298b76124feec10dd4de783fb76ddac21';
const candidate = {
  name: 'cli', repo: '/fixture/cli', version: '1.4.0', tag: 'v1.4.0',
  branch: 'release/1.4.0', pins: ['package.json'], dryRun: 'npm publish --dry-run',
  intended: ['package.json', 'bin/cli.js'],
};
const facts = {
  'gate1:cli': { branch: candidate.branch, clean: true, upToDate: true, head },
  'gate2:cli': { sha: head, checks: ['Linux', 'macOS', 'Windows'].map((name) => ({ name, conclusion: 'success' })) },
  'gate3:cli': {
    manifestVersion: candidate.version, changelogVersion: candidate.version,
    tagExists: true, tagCommit: head, pins: [{ file: 'package.json', version: candidate.version }],
  },
  'gate4:cli': { leaseGranted: true, exit: 0, files: candidate.intended },
};

async function checkGates(agents) {
  const source = read('workflows/release-gates.js');
  const run = await runWorkflow({
    source, args: { packages: [candidate] }, fixture: { agents: { critic: null, ...agents } },
  });
  assert.equal(run.error, null);
  assert.equal(run.result.published, false);
  assert.equal(run.result.pushed, false);
  return run.result;
}

test('existing release workflow reports matching base evidence without publication', async () => {
  const result = await checkGates(facts);
  assert.deepEqual(result.rows.map((row) => row.status), ['pass', 'pass', 'pass', 'pass']);
  assert.equal(result.authorizes, 'root');
});

test('existing workflow rejects green earlier SHA, wrong tag target and extra archive file', async () => {
  const old = '7fa4349996764e28f6e4c1ab963a129dd086022d';
  const result = await checkGates({
    ...facts,
    'gate2:cli': { ...facts['gate2:cli'], sha: old },
    'gate3:cli': { ...facts['gate3:cli'], tagCommit: old },
    'gate4:cli': { ...facts['gate4:cli'], files: [...candidate.intended, 'local.env'] },
  });
  assert.deepEqual(result.rows.map((row) => row.status), ['pass', 'fail', 'fail', 'fail']);
  assert.equal(result.verified, false);
});

test('worked contribution manifest and assembler agree across subsequent passes', (t) => {
  const trace = section(release, 'Worked contribution trace');
  assert.match(trace, /R → B → M → C/);
  assert.match(trace, /PR #41.*Landed at M.*connection-retry\.md.*Accept as Fixed/);
  assert.match(trace, /PR #42.*Open head U.*theme-switch\.md.*Hold as unmerged/);
  assert.match(trace, /PR #37.*reachable from B.*welcome-tour\.md.*Hold as already released/);
  const expected = /\`\`\`markdown\n([\s\S]+?)\n\`\`\`/.exec(trace)?.[1];
  assert.ok(expected, 'documented version section');

  const staging = mkdtempSync(join(tmpdir(), 'doctrine-release-notes-'));
  const fragments = join(staging, 'changelog.d');
  const accepted = join(fragments, 'connection-retry.md');
  const pending = join(fragments, 'session-restore.md');
  const held = join(fragments, 'welcome-tour.md');
  const changelog = join(staging, 'CHANGELOG-1.4.md');
  t.after(() => {
    [changelog, accepted, pending, held].forEach((file) => rmSync(file, { force: true }));
    rmdirSync(fragments);
    rmdirSync(staging);
  });

  mkdirSync(fragments);
  writeFileSync(accepted, '---\nsection: Fixed\n---\n- Add a connection retry.\n');
  writeFileSync(held, '---\nsection: Added\n---\n- Add a welcome tour.\n');
  assertInputs(staging, ['welcome-tour.md', 'connection-retry.md']);
  const loaded = readFragments(fragments);
  assert.equal(loaded.ok, true);
  assert.match(renderBlock(loaded.value), /#### Added\n\n- Add a welcome tour\./);

  rmSync(held);
  assertInputs(staging, ['connection-retry.md']);
  assert.equal(assemble(staging, '1.4.0').value?.written, true);
  const first = readFileSync(changelog, 'utf8');
  assert.equal(versionSection(first), expected);

  writeFileSync(pending, '---\nsection: Added\n---\n- Restore the session.\n');
  assertInputs(staging, ['session-restore.md']);
  assert.equal(readFileSync(changelog, 'utf8'), first, 'dry run leaves evidence intact');
  assert.equal(assemble(staging, '1.4.0').value?.written, true);
  const complete = readFileSync(changelog, 'utf8');
  assert.equal(versionSection(complete), expected + '\n\n#### Added\n\n- Restore the session.');
  assertInputs(staging, []);
  assert.equal(readFileSync(changelog, 'utf8'), complete, 'zero pending inputs preserve both accepted entries');
});

function assertInputs(staging, inputs) {
  const result = assemble(staging, '1.4.0', { dryRun: true });
  assert.equal(result.ok, true);
  assert.equal(result.value.written, false);
  assert.deepEqual(result.value.fragments, inputs);
}

function versionSection(text) {
  return text.split('\n\n').slice(1).join('\n\n').trimEnd();
}

test('train and no-train routes reconcile before consuming fragments', () => {
  assert.match(section(release, 'Release-train prep'), /manifest.*before consuming input/);
  assert.match(section(release, 'Changelog fragments'), /release prep without a train.*manifest.*before running/);
  const manifest = section(release, 'Release notes and contribution manifest');
  assert.match(manifest, /Before any consuming assembly, save the manifest.*pending accepted/);
  assert.match(manifest, /union of prior and pending accepted entries.*Empty pending input is valid/);
  assert.match(manifest, /Retain the manifest, checks and version section for later passes/);
});

test('train checklist rejects an assembled entry without its node ID', () => {
  const train = section(release, 'Release-train prep');
  const raw = renderBlock([{ section: 'Fixed', entry: '- Reconnect.' }]);
  assert.equal(raw, '#### Fixed\n\n- Reconnect.');
  assert.match(train, /consolidate duplicate or overlapping entries by hand/i);
  assert.match(train, /one entry per node, with the node ID in the entry/i);
  assert.ok(train.includes('Hold `' + raw.split('\n').at(-1) + '` for node `N-41`'));
  assert.ok(train.includes('use `- N-41 Reconnect.`'));
  assert.match(train, /Record the final text in the manifest and verify the complete version section after consolidation/);
});

test('worked reviewer trace records a hold even with green base checks', async () => {
  const base = await checkGates(facts);
  assert.equal(base.verified, true);
  const trace = section(release, 'Worked release review');
  assert.match(trace, /independent reviewer.*root/);
  assert.match(trace, /Provenance.*subject digest P and source revision C.*previous package.*Fail.*Package build owner/);
  assert.match(trace, /Hosted run.*701, attempt 2.*attempt 1.*Unverified.*Hosted CI owner/);
  assert.match(trace, /Channel.*resolves to C.*1\.4\.0.*resolves to B.*1\.3\.0.*Fail.*Marketplace owner/);
  assert.match(trace, /Deployment.*at W.*500 ms.*unavailable.*Unverified.*Deployment owner/);
  assert.match(trace, /Devices.*on C with I and A.*absent or names B and a different digest.*Unverified.*Native validation owner/);
});

test('all host projections retain both owner routes and the worked release guidance', () => {
  const installed = fileURLToPath(root);
  const registry = loadRegistry(installed);
  assert.deepEqual(registry.errors, []);
  assert.ok(registry.hosts.length > 0);
  for (const host of registry.hosts) {
    const { contents } = renderPackage(host, { root: installed });
    const packaged = (path) => contents.get(path)?.toString('utf8') ?? '';
    assert.match(packaged('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS.leaf.md#leaf-index\)/, host.id);
    assert.match(packaged('workflows/AGENTS.leaf.md'), /\| Upgrades [^\n]*releases[^\n]*doctrine:operations/, host.id);
    assert.match(packaged('skills/operations/SKILL.md'), /\[Release\]\(release\.md\)/, host.id);
    const guide = packaged(release);
    assert.match(guide, /\(#worked-contribution-trace\)[\s\S]*^## Worked contribution trace\r?$/m, host.id);
    assert.match(guide, /\(#worked-release-review\)[\s\S]*^## Worked release review\r?$/m, host.id);
    assert.match(guide, /Devices[^\n]*absent or names B and a different digest/, host.id);
    assert.doesNotMatch(guide, /\.github\/release-validation\.md/, host.id);
    assert.ok(contents.has('scripts/changelog-assemble.mjs'), host.id);
  }
});
