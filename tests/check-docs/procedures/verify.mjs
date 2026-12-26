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

const leafPath = 'workflows/AGENTS.leaf.md';
const rootPath = 'workflows/AGENTS.root.md';
const languageIndex = 'skills/coding/languages/README.md';

function readCase({ role, intent, stack }, read = readRepo) {
  if (role === 'root') {
    const owners = section(read(rootPath), '## Owner index');
    if (!/^Shared owners:.*\[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/m.test(owners)) return [];
  }
  const leafIndex = section(read(leafPath), '## Leaf index');
  if (!/^\| Running checks or reporting results \|[^\n]+\(\.\.\/guides\/validation\.md#shared-validation-rules\)/m.test(leafIndex)) return [];
  const shared = section(read(guidePath), '## Shared validation rules');
  if (!/\(\.\.\/skills\/coding\/SKILL\.md#validation-and-completion\) to decide code-test coverage/.test(shared)) return [guidePath];

  const coding = read(skillPath);
  const entrance = coding.split('## Apply these rules')[0];
  const selection = section(section(coding, '## Validation and completion'), '### Select the check');
  const condition = selection.match(/^For stack-specific (.+?), open the \[language index\]\(languages\/README\.md\) even if source code is unchanged\./m);
  if (!entrance.includes('focused test selection') || !condition?.[1].includes(intent)) return [guidePath];

  const index = read(languageIndex);
  const language = section(index, '## Index').split('\n').find((row) => row.startsWith(`| ${stack} `));
  const guides = language?.match(/[a-z]+(?:-[a-z]+)*\.md/g) ?? [];
  return [guidePath, skillPath, languageIndex, ...new Set(guides)];
}

const reactCase = { role: 'root', intent: 'test selection', stack: 'React (JSX, TSX)' };
const goCase = { role: 'leaf', intent: 'coverage decisions', stack: 'Go' };

test('root routes a React test-only runner choice to both applicable guides', () => {
  assert.deepEqual(readCase(reactCase), [guidePath, skillPath, languageIndex, 'react.md', 'typescript-javascript.md']);
});

test('leaf routes per-package coverage interpretation without a source edit', () => {
  assert.deepEqual(readCase(goCase), [guidePath, skillPath, languageIndex, 'go.md']);
});

for (const role of ['root', 'leaf']) {
  test(`${role} reporting observed outcomes does not load language guides from a stack mention`, () => {
    assert.deepEqual(readCase({ role, intent: 'summarize completed checks', stack: 'Go' }), [guidePath]);
  });
}

test('retargeting the actual validation table edge breaks both routes despite surviving handoff links', () => {
  const retarget = (file) => file === leafPath
    ? readRepo(file).replace(/^(\| Running checks or reporting results \|[^\n]+)#shared-validation-rules/m, '$1#ci-first-checks')
    : readRepo(file);
  assert.match(retarget(leafPath), /\]\(\.\.\/guides\/validation\.md#shared-validation-rules\)/);
  assert.deepEqual(readCase(reactCase, retarget), []);
  assert.deepEqual(readCase(goCase, retarget), []);
});

test('requiring a source edit removes tooling-only routes while preserving the link', () => {
  const narrow = (file) => file === skillPath
    ? readRepo(file).replace('even if source code is unchanged', 'only when source code changes')
    : readRepo(file);
  assert.match(narrow(skillPath), /\(languages\/README\.md\)/);
  assert.deepEqual(readCase(reactCase, narrow), [guidePath]);
  assert.deepEqual(readCase(goCase, narrow), [guidePath]);
});

test('a standalone locale catalog audit reaches the existing user-facing-text rules', () => {
  const routes = [...validation.matchAll(/^- For an independent ([^,]+), follow \[[^\]]+\]\(([^)]+)\)/gm)];
  const routeFor = (task) => routes.find((route) => route[1] === task)?.[2];

  assert.equal(routeFor('locale catalog audit'), 'conventions.md#user-facing-text');
  assert.equal(routeFor('report of a completed check'), undefined);

  const conventions = section(readRepo('skills/coding/conventions.md'), '### User-facing text');
  assert.match(conventions, /message or resource files under keys/);
});

test('routine verification and authorized local verification follow the CI owner', () => {
  const execution = section(validation, '### Witness the failure and the fix');
  assert.match(execution, /^Use \[CI-first checks\]\(\.\.\/ci-and-hardware\/SKILL\.md#ci-first-checks\) for both runs and the stack examples below\. Routine checks run in PR CI\./m);
  assert.match(execution, /For a local run allowed by that policy, including an explicit user request, record the reason and follow the applicable scope, lease and evidence conditions/);

  const ci = section(readRepo('skills/ci-and-hardware/SKILL.md'), '## CI-first checks');
  assert.match(ci, /A user's explicit request for a local run also counts/);
  assert.match(ci, /Local runs are allowed only.*reason is recorded/);

  const rust = section(validation, '#### Rust');
  const types = section(validation, '#### TypeScript public types');
  for (const example of [rust, types]) {
    assert.doesNotMatch(example, /\blocal\s+`(?:tsc|cargo)/);
  }
  assert.match(rust, /hosted coverage job/);
  assert.match(rust, /local tests and coverage runs require their own existing authorization/i);
  assert.match(rust, /\[build output\].*#build-output/);
});

test('verification prefers a prior failing reproduction when practical and requires check sensitivity', () => {
  assert.match(validation, /Prefer a failing reproduction before implementation when practical/);
  assert.match(validation, /A new test, check, drill or proof counts only once it has been seen failing against a deliberately broken version/);
  assert.match(validation, /new or changed check.*observed failure and passing repair/);
  const witness = section(validation, '### Witness the failure and the fix');
  assert.doesNotMatch(witness, /For new behavior, run the new test before the implementation/);
});

test('the named stock regression detects broken behavior and rejects setup failures', () => {
  const witness = section(validation, '### Witness the failure and the fix');
  const fixture = witness.match(/```js\n([\s\S]+?)\n```/)?.[1];
  assert.ok(fixture, 'missing executable regression specimen');
  assert.match(fixture, /const stockCount = \(reportedCount\) => reportedCount \|\| 1/);
  const fixed = fixture.replace('reportedCount || 1', 'reportedCount ?? 1');
  const fixtureEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'));
  const runFixture = (input) => spawnSync(process.execPath, ['--input-type=commonjs', '--test-reporter=tap'], {
    input,
    env: fixtureEnv,
    encoding: 'utf8',
    timeout: 5_000,
  });

  const actualRegression = /^not ok 1 - keeps a reported stock count of zero$/m;
  const old = runFixture(fixture);
  assert.ifError(old.error);
  assert.equal(old.signal, null);
  assert.equal(old.status, 1);
  assert.match(old.stdout, actualRegression);
  assert.match(old.stdout, /code: 'ERR_ASSERTION'/);
  assert.match(old.stdout, /expected: 0\s+actual: 1/);
  assert.match(old.stdout, /^ok 2 - defaults an omitted stock count$/m);

  const repaired = runFixture(fixed);
  assert.ifError(repaired.error);
  assert.equal(repaired.signal, null);
  assert.equal(repaired.status, 0);
  assert.match(repaired.stdout, /^ok 1 - keeps a reported stock count of zero$/m);
  assert.match(repaired.stdout, /^ok 2 - defaults an omitted stock count$/m);

  const setupFailure = runFixture("throw new Error('test fixture unavailable')");
  assert.ifError(setupFailure.error);
  assert.equal(setupFailure.signal, null);
  assert.equal(setupFailure.status, 1);
  assert.match(setupFailure.stderr, /test fixture unavailable/);
  assert.doesNotMatch(setupFailure.stdout, actualRegression);
});

const runnerExamples = [
  ['C++', /ctest --test-dir/, /TEST_F.*gcov.*lcov/s],
  ['Flutter', /flutter test/, /matchesGoldenFile.*flutter test integration_test/s],
  ['Go', /go test -run/, /httptest.*testdata.*fuzz.*languages\/go\.md#tooling/s],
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

test('TypeScript documentation retains the executable positive and negative fixture inputs', () => {
  const types = section(validation, '#### TypeScript public types');
  assert.match(types, /tsc --noEmit/);
  assert.match(types, /@ts-expect-error/);
  assert.match(types, /unused directive/);
  assert.match(types, /runtime tests/);
  const fixture = types.match(/```ts\n([\s\S]+?)\n```/)?.[1];
  assert.ok(fixture, 'missing TypeScript specimen');
  assert.match(fixture, /quantity<T extends number>\(value: T\): T/);
  assert.match(fixture, /Assert<Equal<typeof exact, 2>>/);
  assert.match(fixture, /^\/\/ @ts-expect-error[^\n]+\nquantity\('2'\)$/m);
});

test('Playwright keeps first-attempt artifacts under the existing flake register', () => {
  const journeys = section(validation, '### Verify browser journeys');
  assert.match(journeys, /retain-on-failure.*only-on-failure.*retain-on-failure/);
  assert.match(journeys, /first failing attempt/);
  assert.match(journeys, /CI summary[^\n]+trace/);
  assert.match(journeys, /\[flake register\]\(\.\.\/ci-and-hardware\/SKILL\.md#flake-register\)/);
  assert.match(journeys, /separately reported run/);
  assert.doesNotMatch(journeys, /classify.*flaky|review date|clear the quarantine/i);
});

test('coverage and hotspot evidence keeps comparisons within the measured scope', () => {
  const coverage = section(validation, '### Report coverage and limits');
  assert.match(coverage, /repository.*threshold/);
  assert.match(coverage, /same revision|same scope/);
  assert.match(coverage, /per-package/);
  assert.match(coverage, /link to the existing hosted coverage job/);
  assert.match(coverage, /no configured job or package result[^\n]+leave package coverage unverified/);
  assert.match(coverage, /\[measuring maintainability\]\(maintainability\.md#measuring\)/);
  assert.match(coverage, /structural analyzer/);
  assert.match(coverage, /behavior tests/);
  assert.match(coverage, /unverified/);
});
