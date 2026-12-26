import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(path, new URL('../../../', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const guide = 'skills/ci-and-hardware/native-os-ci.md';
const qualification = read(guide);

function section(heading) {
  const title = new RegExp('^#{2,3} ' + heading + '$', 'm');
  const match = qualification.match(title);
  assert.ok(match, 'Missing qualification section: ' + heading);
  return qualification.slice(match.index + match[0].length).split(/\n#{2,3} /, 1)[0];
}

test('package qualification is reachable from leaf CI checks and root release-train review', () => {
  assert.match(read('workflows/AGENTS.leaf.md'), /CI covers.*\|.*doctrine:ci-and-hardware/);
  assert.match(read('skills/ci-and-hardware/SKILL.md'), /\(native-os-ci\.md\)/);
  assert.match(read('workflows/AGENTS.root.md'), /Feature PRs; pushes, PRs and merges.*\|.*doctrine:git-publication/);
  assert.match(read('skills/git-publication/SKILL.md'), /Train PR[\s\S]*?\(\.\.\/ci-and-hardware\/native-os-ci\.md\)/);
  assert.match(qualification, /^Role: shared\..*green to merge or release/m);
  assert.match(qualification, /\[release gates\]\(\.\.\/operations\/release\.md#release\)/);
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
  assert.match(procedure, /clean hosted Windows[\s\S]*without Python[\s\S]*launch the installed entry point/);
  assert.match(procedure, /missing DLL[\s\S]*developer PATH fails/);
});

test('portable wheel consumer verifies installed module origin, bundled data and CLI independently of source', () => {
  const procedure = section('Portable Python wheel');
  assert.match(procedure, /wheel tags[\s\S]*candidate wheel/);
  assert.match(procedure, /fresh virtual environment[\s\S]*outside the source checkout/);
  assert.match(procedure, /resolved module path[\s\S]*environment's site-packages/);
  assert.match(procedure, /JSON resource through the public API[\s\S]*installed CLI/);
  assert.match(procedure, /control wheel with the JSON omitted must fail/);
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
});
