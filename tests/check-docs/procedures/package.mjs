import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, new URL('../../../', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const guide = 'skills/ci-and-hardware/native-os-ci.md';
const qualification = read(guide);

function section(heading, document = qualification) {
  const title = new RegExp('^#{2,3} ' + heading + '$', 'm');
  const match = document.match(title);
  assert.ok(match, 'Missing section: ' + heading);
  return document.slice(match.index + match[0].length).split(/\n#{2,3} /, 1)[0];
}

function leafCiRoutes(leaf) {
  const index = section('Leaf index', leaf);
  const rows = index.matchAll(/^\|([^|\n]+)\|[ \t]*`doctrine:ci-and-hardware` \(([^)\n]+)\)[ \t]*\|[ \t]*$/gm);
  return Array.from(rows, ([row, trigger, topics]) => ({
    row,
    trigger: trigger.trim(),
    topics: topics.split(';').map((topic) => topic.trim()),
  }));
}

const requiredLeafRoutes = [
  { trigger: /(?=.*\bbuilds\b)(?=.*\b(?:CI[- ]covered|CI covers)\b)/i, topic: 'CI-first checks' },
  { trigger: /tests on shared hardware/i, topic: 'Shared hardware tests' },
  { trigger: /builds writing.*(?:compiler|bundler).*output/i, topic: 'Build output' },
];

function findLeafRoute(routes, { trigger, topic }) {
  return routes.find((route) => trigger.test(route.trigger) && route.topics.includes(topic));
}

test('package qualification is reachable from leaf CI checks and root release-train review', () => {
  const routes = leafCiRoutes(read('workflows/AGENTS.leaf.md'));
  const ciSkill = read('skills/ci-and-hardware/SKILL.md');
  for (const entry of requiredLeafRoutes) {
    assert.ok(findLeafRoute(routes, entry), 'Leaf index must route ' + entry.trigger + ' to ' + entry.topic);
    section(entry.topic, ciSkill);
  }
  assert.match(section('CI-first checks', ciSkill), /\(native-os-ci\.md\)/);
  assert.match(read('workflows/AGENTS.root.md'), /Feature PRs; pushes, PRs and merges.*\|.*doctrine:git-publication/);
  assert.match(read('skills/git-publication/SKILL.md'), /Train PR[\s\S]*?\(\.\.\/ci-and-hardware\/native-os-ci\.md\)/);
  assert.match(qualification, /^Role: shared\..*green to merge or release/m);
  assert.match(qualification, /\[release gates\]\(\.\.\/operations\/release\.md#release\)/);
});

test('a missing or misdirected leaf CI route cannot borrow a topic from another row', () => {
  const leaf = read('workflows/AGENTS.leaf.md');
  const routes = leafCiRoutes(leaf);
  for (const entry of requiredLeafRoutes) {
    const route = findLeafRoute(routes, entry);
    assert.ok(route, 'Expected the original route for ' + entry.topic);
    const wrongTopic = leaf.replace(route.row, route.row.replace(entry.topic, 'Other checks'));
    assert.equal(findLeafRoute(leafCiRoutes(wrongTopic), entry), undefined);
    const outsideIndex = [leaf.replace(route.row, ''), '## Examples', route.row].join('\n');
    assert.equal(findLeafRoute(leafCiRoutes(outsideIndex), entry), undefined);
  }
});

test('package evidence is bound to a hosted candidate and stale or missing results leave a hold', () => {
  const procedure = section('Target package qualification');
  assert.match(procedure, /hosted runner or device/);
  assert.match(procedure, /release commit, artifact name and digest, and hosted run URL and attempt/);
  assert.match(procedure, /A failed required check fails qualification/);
  assert.match(procedure, /missing check or a result from another candidate is unverified/);
  assert.match(procedure, /Either result leaves the release on hold/);
  assert.match(procedure, /Root uses the matrix as evidence/);
});

test('HarmonyOS evidence pairs target toolchain and assembly with restored UI and navigation state', () => {
  const procedure = section('HarmonyOS app');
  assert.match(procedure, /SDK and API level.*target module and build variant/);
  assert.match(procedure, /assemble the HAP[\s\S]*navigate away and back/);
  assert.match(procedure, /wrong SDK[\s\S]*Unexpected navigation or lost state fails/);
});

test('React Native updates need project coverage, both physical device results and recovery proof', () => {
  const procedure = section('Mobile release and React Native updates');
  assert.match(procedure, /project's coverage requirements/);
  assert.match(procedure, /physical iOS and physical Android/);
  assert.match(procedure, /missing result for either platform is unverified/);
  assert.match(procedure, /signed hosted release builds/);
  assert.match(procedure, /runtime version[\s\S]*staging channel[\s\S]*previous compatible update/);
  assert.match(procedure, /runtime mismatch[\s\S]*failed restore fails/);
});

test('Windows Python qualification measures the dependency footprint and exercises a clean install', () => {
  const procedure = section('Windows Python installer');
  assert.match(procedure, /installer scope[\s\S]*consequential ambiguity/);
  assert.match(procedure, /installer size and installed size[\s\S]*bundled dependencies/);
  assert.match(procedure, /For every installer, use a clean hosted Windows consumer/);
  assert.match(procedure, /only its declared prerequisites[\s\S]*without Python[\s\S]*launch the installed entry point/);
  assert.match(procedure, /undeclared import fails/);
  assert.match(procedure, /missing DLL[\s\S]*developer PATH fails/);
});

test('portable wheel consumer verifies installed module origin, bundled data and CLI independently of source', () => {
  const procedure = section('Portable Python wheel');
  assert.match(procedure, /wheel tags[\s\S]*candidate wheel/);
  assert.match(procedure, /fresh virtual environment[\s\S]*outside the source checkout/);
  assert.match(procedure, /resolved module path[\s\S]*environment's site-packages/);
  assert.match(procedure, /JSON resource through the public API[\s\S]*installed CLI/);
  assert.match(procedure, /control wheel with the JSON omitted must fail this smoke check at the resource read/);
  assert.match(procedure, /A failure earlier in startup leaves the control unverified/);
});

test('iOS icon qualification checks asset rights, rendered crop and contrast, and built catalog mapping', () => {
  const procedure = section('iOS app icon');
  assert.match(procedure, /approved source[\s\S]*license and attribution/);
  assert.match(procedure, /bounding box and mask[\s\S]*clipping and contrast/);
  assert.match(procedure, /AppIcon[\s\S]*built target/);
  assert.match(procedure, /Missing rights leave qualification unverified[\s\S]*wrong icon in the built target fails/);
});

test('Vite qualification checks package exports from the tarball and catches a dev-build false pass', () => {
  const procedure = section('Vite library');
  assert.match(procedure, /tarball[\s\S]*exports[\s\S]*ESM path[\s\S]*declaration path/);
  assert.match(procedure, /externals[\s\S]*dependency or peer dependency/);
  assert.match(procedure, /clean consumer outside the workspace[\s\S]*public package name[\s\S]*typecheck/);
  assert.match(procedure, /missing declaration or an unresolved external fails even if the development app runs/);
  assert.match(procedure, /expected external is bundled or resolves to a different instance/);
});

test('the worked evidence trace keeps device staleness distinct from target failures', () => {
  const trace = section('Worked qualification example');
  assert.match(trace, /leaf[\s\S]*Root/);
  assert.match(trace, /HarmonyOS[\s\S]*same filter[\s\S]*wrong API level/);
  assert.match(trace, /React Native[\s\S]*both physical results[\s\S]*older Android digest[\s\S]*unverified/);
  assert.match(trace, /Windows Python[\s\S]*declared Python[\s\S]*ModuleNotFoundError/);
  assert.match(trace, /Portable wheel[\s\S]*only its JSON resource removed[\s\S]*FileNotFoundError/);
  assert.match(trace, /iOS icon[\s\S]*catalog[\s\S]*usage rights/);
  assert.match(trace, /Vite library[\s\S]*same peer object[\s\S]*bundled copy/);
});

const peerName = 'fixture-ui-peer';
const packageName = 'fixture-ui-library';
const externalEntry = 'export { peer as libraryPeer } from "fixture-ui-peer";';
const bundledEntry = 'export const libraryPeer = {};';

function writeFixture(root, path, text) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function writeConsumer(root, { entry, peerPresent, typesPresent }) {
  const libraryPath = join('node_modules', packageName);
  const manifest = {
    name: packageName,
    type: 'module',
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
    peerDependencies: { [peerName]: '^1.0.0' },
  };
  writeFixture(root, join(libraryPath, 'package.json'), JSON.stringify(manifest));
  writeFixture(root, join(libraryPath, 'dist/index.js'), entry);
  if (typesPresent) {
    writeFixture(root, join(libraryPath, 'dist/index.d.ts'), 'export declare const libraryPeer: object;');
  }
  if (peerPresent) {
    const peerPath = join('node_modules', peerName);
    writeFixture(root, join(peerPath, 'package.json'), JSON.stringify({
      name: peerName, version: '1.0.0', type: 'module', exports: './index.js',
    }));
    writeFixture(root, join(peerPath, 'index.js'), 'export const peer = {};');
  }
  writeFixture(root, 'consumer.mjs', 'export { libraryPeer } from "fixture-ui-library";');
}

test('clean ESM package consumer distinguishes a passing import from an incorrectly bundled peer', async (t) => {
  const cases = [
    { label: 'external peer and declarations', entry: externalEntry, peerPresent: true, typesPresent: true, samePeer: true },
    { label: 'bundled peer', entry: bundledEntry, peerPresent: true, typesPresent: true, samePeer: false },
    { label: 'unresolved peer', entry: externalEntry, peerPresent: false, typesPresent: true },
    { label: 'missing declaration', entry: externalEntry, peerPresent: true, typesPresent: false, samePeer: true },
  ];
  for (const fixture of cases) {
    await t.test(fixture.label, async () => {
      const root = mkdtempSync(join(tmpdir(), 'package-consumer-'));
      try {
        writeConsumer(root, fixture);
        const manifestDir = join(root, 'node_modules', packageName);
        const manifest = JSON.parse(readFileSync(join(manifestDir, 'package.json'), 'utf8'));
        assert.equal(existsSync(join(manifestDir, manifest.exports['.'].types)), fixture.typesPresent);
        const consumer = import(pathToFileURL(join(root, 'consumer.mjs')).href);
        if (!fixture.peerPresent) {
          await assert.rejects(consumer, { code: 'ERR_MODULE_NOT_FOUND', message: /fixture-ui-peer/ });
          return;
        }
        const { libraryPeer } = await consumer;
        const { peer } = await import(pathToFileURL(join(root, 'node_modules', peerName, 'index.js')).href);
        assert.equal(libraryPeer === peer, fixture.samePeer);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});
