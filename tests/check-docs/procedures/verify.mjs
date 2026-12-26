import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const skillPath = 'skills/coding/SKILL.md';
const guidePath = 'guides/validation.md';
const readRepo = (file) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function section(markdown, heading) {
  const start = markdown.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `missing ${heading}`);
  const body = markdown.slice(start + heading.length + 2);
  const level = heading.indexOf(' ');
  return body.split(new RegExp(`^#{1,${level}} `, 'm'))[0];
}

const validation = section(readRepo(skillPath), '## Validation and completion');

for (const role of ['root', 'leaf']) {
  test(`${role} can reach code verification from shared validation`, () => {
    assert.match(readRepo(`workflows/AGENTS.${role}.md`), /\]\(\.\.\/guides\/validation\.md#shared-validation-rules\)/);
    const sharedRules = section(readRepo(guidePath), '## Shared validation rules');
    assert.match(sharedRules, /\]\(\.\.\/skills\/coding\/SKILL\.md#validation-and-completion\)/);
    assert.match(validation, /^### Select the check$/m);
  });
}

test('tooling-only work loads the language index on demand, not at the skill entrance', () => {
  const selection = section(validation, '### Select the check');
  assert.match(selection, /When selecting or interpreting stack-specific tools[^\n]+\(languages\/README\.md\)[^\n]+even if source code is unchanged/);
  assert.match(selection, /Load only the relevant language section/);
  assert.doesNotMatch(readRepo(skillPath).split('## Apply these rules')[0], /languages\/README\.md/);
  assert.match(selection, /test discovery[^\n]+zero tests/);
});

test('the documented regression fails at its assertion before the compatible fix passes', () => {
  const witness = section(validation, '### Witness the failure and the fix');
  const fixture = witness.match(/```js\n([\s\S]+?)\n```/)?.[1];
  assert.ok(fixture, 'missing executable regression specimen');
  assert.match(fixture, /const count = \(value\) => value \|\| 1/);
  const fixed = fixture.replace('value || 1', 'value ?? 1');

  const fixtureEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));

  for (const [name, input, status, output] of [
    ['old implementation', fixture, 1, /Expected values to be strictly equal/],
    ['fixed implementation', fixed, 0, /ok 1 - keeps a zero count/],
  ]) {
    const result = spawnSync(process.execPath, ['--input-type=commonjs', '--test-reporter=tap'], { input, env: fixtureEnv, encoding: 'utf8', timeout: 5_000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null, name);
    assert.equal(result.status, status, result.stdout + result.stderr);
    assert.match(result.stdout, output, name);
  }
});

const runnerExamples = [
  ['C++', /ctest --test-dir/, /TEST_F.*gcov.*lcov/s],
  ['Flutter', /flutter test/, /matchesGoldenFile.*flutter test integration_test/s],
  ['Go', /go test -race/, /httptest.*testdata.*fuzz.*bench/s],
  ['Kotlin', /gradlew.*test/, /runTest.*advanceUntilIdle.*MockK.*checkAll.*koverXmlReport/s],
  ['C#', /dotnet test/, /Theory.*WebApplicationFactory/s],
  ['F#', /dotnet test/, /FsCheck.*shrinker.*WebApplicationFactory/s],
  ['Perl', /prove -l/, /Test2::V0.*mock.*Devel::Cover/s],
  ['Python', /python -m pytest/, /tmp_path.*parametrize.*monkeypatch/s],
  ['Quarkus', /quarkus-junit5/, /QuarkusTestResource.*MockEndpoint.*QuarkusIntegrationTest/s],
  ['React', /Vitest.*Jest/, /MemoryRouter.*MSW.*resetHandlers.*axe/s],
  ['Rust', /cargo test -p/, /tokio::test.*start_paused.*proptest.*cargo llvm-cov/s],
];

for (const [stack, command, fixture] of runnerExamples) {
  test(`${stack} selects a configured runner and a scoped regression fixture`, () => {
    const example = section(validation, `#### ${stack}`);
    assert.match(example, command);
    assert.match(example, fixture);
  });
}

test('a widened TypeScript contract must fail the static check even if runtime cases pass', () => {
  const types = section(validation, '#### TypeScript public types');
  assert.match(types, /tsc --noEmit/);
  assert.match(types, /@ts-expect-error/);
  assert.match(types, /unused directive/);
  assert.match(types, /runtime tests/);
});

test('a green browser retry preserves the original failure with an owner and review date', () => {
  const journeys = section(validation, '### Verify browser journeys');
  assert.match(journeys, /retain-on-failure.*only-on-failure.*retain-on-failure/);
  assert.match(journeys, /first failing attempt/);
  assert.match(journeys, /CI summary[^\n]+trace/);
  assert.match(journeys, /owner[^\n]+review date/);
  assert.match(journeys, /retry[^\n]+flaky/);
});

test('coverage and hotspot evidence keeps comparisons within the measured scope', () => {
  const coverage = section(validation, '### Report coverage and limits');
  assert.match(coverage, /repository.*threshold/);
  assert.match(coverage, /same revision|same scope/);
  assert.match(coverage, /per-package/);
  assert.match(coverage, /structural analyzer/);
  assert.match(coverage, /behavior tests/);
  assert.match(coverage, /unverified/);
});
