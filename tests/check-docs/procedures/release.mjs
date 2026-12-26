import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  assert.match(read(release), /\.\.\/\.\.\/\.github\/release-validation\.md#release-run-identity/);
  assert.match(read(evidence), /\.\.\/skills\/operations\/release\.md#release-evidence-review/);
  assert.match(read(release), /\.\.\/\.\.\/\.github\/release-validation\.md#worked-contribution-trace/);
  assert.match(read(release), /\.\.\/\.\.\/\.github\/release-validation\.md#worked-release-review/);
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

test('worked contribution manifest reconciles installed assembler inputs and version section', (t) => {
  const walkthrough = section(evidence, 'Worked contribution trace');
  assert.match(walkthrough, /R → B → M → C/);
  assert.match(walkthrough, /PR #41.*Landed at M.*connection-retry\.md.*Accept/);
  assert.match(walkthrough, /PR #42.*Head U, still open.*theme-switch\.md.*Hold: unmerged/);
  assert.match(walkthrough, /PR #37.*reachable from B.*welcome-tour\.md.*Hold: already released/);
  const expected = /\`\`\`markdown\n([\s\S]+?)\n\`\`\`/.exec(walkthrough)?.[1];
  assert.ok(expected, 'documented version section');

  const staging = mkdtempSync(join(tmpdir(), 'doctrine-release-notes-'));
  const fragments = join(staging, 'changelog.d');
  const accepted = join(fragments, 'connection-retry.md');
  const held = join(fragments, 'welcome-tour.md');
  const changelog = join(staging, 'CHANGELOG-1.4.md');
  t.after(() => {
    [changelog, accepted, held].forEach((file) => rmSync(file, { force: true }));
    rmdirSync(fragments);
    rmdirSync(staging);
  });

  mkdirSync(fragments);
  writeFileSync(accepted, '---\nsection: Fixed\n---\n- Add a connection retry.\n');
  writeFileSync(held, '---\nsection: Added\n---\n- Add a welcome tour.\n');
  const extra = assemble(staging, '1.4.0', { dryRun: true });
  assert.equal(extra.ok, true);
  assert.equal(extra.value.written, false);
  assert.deepEqual(extra.value.fragments, ['welcome-tour.md', 'connection-retry.md']);
  const loaded = readFragments(fragments);
  assert.equal(loaded.ok, true);
  assert.match(renderBlock(loaded.value), /#### Added\n\n- Add a welcome tour\./);

  rmSync(held);
  const exact = assemble(staging, '1.4.0', { dryRun: true });
  assert.equal(exact.ok, true);
  assert.deepEqual(exact.value.fragments, ['connection-retry.md']);
  const assembled = assemble(staging, '1.4.0');
  assert.equal(assembled.ok, true);
  assert.equal(assembled.value.written, true);
  const output = readFileSync(changelog, 'utf8').split('\n\n').slice(1).join('\n\n').trimEnd();
  assert.equal(output, expected);
});

test('worked reviewer trace records a hold even with green base checks', async () => {
  const base = await checkGates(facts);
  assert.equal(base.verified, true);
  const trace = section(evidence, 'Worked release review');
  assert.match(trace, /\[release evidence review\]\(\.\.\/skills\/operations\/release\.md#release-evidence-review\)/);
  assert.match(trace, /independent reviewer.*root/);
  assert.match(trace, /Artifact and provenance.*subject digest is P and source revision is C\. Pass\..*previous package.*Fail and hold.*Package build owner/);
  assert.match(trace, /Tag and hosted run.*701, attempt 2\. Pass\..*attempt 1.*unverified.*Hold.*Hosted CI owner/);
  assert.match(trace, /Marketplace and channel.*pinned to C.*1\.4\.0.*Pass\..*resolves to B.*1\.3\.0.*Fail and hold.*Marketplace owner/);
  assert.match(trace, /Deployed readiness.*at W.*500 ms.*Pass\..*unavailable.*unverified.*promotion is held.*Deployment owner/);
  assert.match(trace, /Mobile devices.*both pass.*on C, using I and A.*Pass\..*absent, or names B and a different digest.*unverified.*mobile release is held.*Native validation owner/);
});
