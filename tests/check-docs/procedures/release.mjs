import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
});

test('release evidence review holds wrong contribution, artifact, channel and run records', () => {
  const review = section(release, 'Release evidence review');
  assert.match(review, /unmerged.*already released/i);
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
