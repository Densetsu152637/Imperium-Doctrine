import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8').replaceAll('\r\n', '\n');
const patternsPath = 'skills/coding/patterns/README.md';
const patterns = read(patternsPath);
const evidence = patterns.split('\n## Framework test evidence\n')[1] ?? '';

const sections = [
  ['Angular', 'angular'],
  ['ArkUI', 'arkui'],
  ['C++ and CTest', 'c-and-ctest'],
  ['ASP.NET Core', 'aspnet-core'],
  ['Flutter', 'flutter'],
  ['F# and FsCheck', 'f-and-fscheck'],
  ['Go', 'go'],
  ['Java and JUnit', 'java-and-junit'],
  ['Kotlin coroutines and Flow', 'kotlin-coroutines-and-flow'],
  ['Nuxt', 'nuxt'],
  ['Perl', 'perl'],
  ['PHP with Inertia', 'php-with-inertia'],
  ['pytest', 'pytest'],
  ['React Native', 'react-native'],
  ['Rails', 'rails'],
  ['Rust', 'rust'],
  ['Swift Testing', 'swift-testing'],
  ['Vue', 'vue'],
  ['Django', 'django'],
  ['Godot', 'godot'],
  ['Laravel', 'laravel'],
  ['Quarkus native image', 'quarkus-native-image'],
  ['Spring Boot', 'spring-boot'],
  ['Swift I/O', 'swift-io'],
];

const section = (heading) => {
  const content = evidence.split('\n### ' + heading + '\n')[1]?.split('\n### ')[0];
  assert.ok(content?.trim(), 'Expected an actual procedure for ' + heading);
  return content;
};

test('root and leaf coding structure routes reach the shared framework procedure', () => {
  const root = read('workflows/AGENTS.root.md');
  const leaf = read('workflows/AGENTS.leaf.md');
  const coding = read('skills/coding/SKILL.md');
  assert.match(root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(leaf, /^\| Changing or reviewing code,.*\x60doctrine:coding\x60 \(Apply these rules\)/m);
  assert.match(coding, /\[pattern guides\]\(patterns\/README\.md\)/);
  assert.match(patterns, /\[framework test evidence\]\(#framework-test-evidence\)/);
  assert.match(evidence, /A tests-only request can start here/);
});

test('the selection index links to all supported procedures', () => {
  for (const [heading, slug] of sections) {
    assert.ok(evidence.includes('](#' + slug + ')'), 'Expected a selection link for ' + heading);
    section(heading);
  }
  assert.match(evidence, /record that evidence as unverified and identify the job or target needed/);
});

test('focused selectors require an observed case rather than a successful empty run', () => {
  const ctest = section('C++ and CTest');
  assert.match(ctest, /ctest --test-dir <build-dir> -N/);
  assert.match(ctest, /-R '\^BufferRejectsOversize\$' --output-on-failure/);
  assert.match(ctest, /Credit a pass only if exactly one test ran and its reported name matches the selected case/);
  assert.match(ctest, /Zero tests, multiple tests or a different reported name leave the target unverified/);
  const go = section('Go');
  assert.match(go, /go test \.\/internal\/quota -run '\^TestQuota\$\/\^at_limit\$' -v/);
  assert.match(go, /Confirm that the named case ran and matched the expected outcome/);
  assert.match(section('pytest'), /fix the marker or path before crediting the result/);
});

test('native-only state requires navigation evidence on the configured runtime', () => {
  const arkUI = section('ArkUI');
  assert.match(arkUI, /supported emulator or device/);
  assert.match(arkUI, /change a setting and navigate back/);
  assert.match(arkUI, /assert the updated value after the page returns/);
  assert.match(arkUI, /host-side state assertion cannot detect a page that reappears with the old label/);
});

test('an HTTP contract keeps middleware and serialization observable', () => {
  const aspNet = section('ASP.NET Core');
  assert.match(aspNet, /WebApplicationFactory/);
  assert.match(aspNet, /unauthorized request, a permitted request with invalid input, and a permitted valid request/);
  assert.match(aspNet, /Keep authorization policy, middleware and serialization active/);
  assert.match(aspNet, /controller-only call can pass while the route accepts invalid JSON/);
});

test('Godot selects the headless rule fixture and escalates to the scene for signal behavior', () => {
  const godot = section('Godot');
  assert.match(godot, /test the rule without instantiating a scene/);
  assert.match(godot, /start with two energy, spend three and assert rejection with two energy remaining/);
  assert.match(godot, /For scene wiring, lifecycle or signals, instantiate the affected scene/);
  assert.match(godot, /Assert the payload and receiver state/);
  assert.match(godot, /A direct handler call can miss a disconnected signal/);
});

test('a release smoke selects the artifact that will ship', () => {
  const quarkus = section('Quarkus native image');
  assert.match(quarkus, /runs the produced artifact for that revision/);
  assert.match(quarkus, /configured readiness probe/);
  assert.match(quarkus, /successful JVM test leaves the native binary unverified/);
});

test('Spring release proof credits current required cases individually', () => {
  const spring = section('Spring Boot');
  assert.match(spring, /Map required modules and tasks to named cases in per-test XML from the release revision and job/);
  assert.match(spring, /\x60orders:test\x60 passes and \x60orders:integrationTest\x60 skips its required Testcontainers case/);
  assert.match(spring, /credit the unit pass and leave the required boundary unverified/);
  assert.match(spring, /Report optional skips separately/);
  assert.match(spring, /A green aggregate or cached XML from an earlier run cannot fill the gap/);
  assert.match(spring, /Check task execution and report provenance/);
  assert.match(spring, /Rerun the equivalent check on the same revision through the configured hosted job with task-output reuse disabled/);
  assert.match(spring, /credit the integration case when the fresh report shows it passed/);
});
