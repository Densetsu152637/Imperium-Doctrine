import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { collectAnchors, section as findSection } from '../../../scripts/check-docs/markdown.mjs';
import { agentCalls } from '../../../scripts/check-docs/workflow-scripts.mjs';
import { routesOf, startupRoutes } from '../routes.mjs';

const readRepo = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const ROOT = 'workflows/AGENTS.root.md';
const LEAF = 'workflows/AGENTS.leaf.md';
const SKILL = 'skills/debugging/SKILL.md';
const CI = 'skills/ci-and-hardware/SKILL.md#ci-first-checks';
const TRIAGE = SKILL + '#build-failure-triage';
const buildRequests = [
  {
    name: 'CMake compilation failed on the hosted runner',
    matches: /^incorrect behavior or incidents$|^(?=.*\b(?:diagnos\w*|investigat\w*|failed|failures?)\b).*\b(?:build|compiler|linker)s?\b/,
    intake: /compiler/,
  },
  {
    name: 'Packaged output has the old build digest after deploy',
    matches: /^incorrect behavior or incidents$|^(?=.*\b(?:diagnos\w*|investigat\w*|stale)\b).*\bartifacts?\b/,
    intake: /stale artifact/,
  },
];
const proactiveRequests = [
  {
    name: 'Choose Bun for a repository with native dependencies',
    matches: /^(?:architecture, interface migrations, design decisions(?:,|$)|(?:choose|adopt|select).*\bbun\b)/,
    owner: 'architecture',
    section: 'Alternatives and decision',
  },
  {
    name: 'Plan activation for a new Flox environment',
    matches: /^configuration or secrets$|^(?=.*\bflox\b).*\b(?:activation|setup)\b/,
    owner: 'environment-configuration',
    section: 'Environment wiring',
  },
  {
    name: 'Plan a Turbopack migration before changing the current bundler',
    matches: /^architecture, interface migrations, design decisions(?:,|$)|^(?=.*\bturbopack\b).*\b(?:migration|migrate|switch)\b/,
    owner: 'architecture',
    section: 'Alternatives and decision',
  },
];

function section(text, heading) {
  const match = findSection(text, heading);
  assert.ok(match, 'Missing section: ' + heading);
  return match.lines.join('\n');
}

function follow(read, edge) {
  const [file, anchor] = edge.split('#');
  const text = read(file);
  if (anchor) assert.ok(collectAnchors(text).has(anchor), 'Missing route target: ' + edge);
  return text;
}

function owners(read, entrance, request) {
  const entries = startupRoutes(read);
  if (entrance === ROOT) {
    const shared = entries.find(({ file, key }) => file === ROOT && key === 'shared owners: every entry in the');
    assert.ok(shared?.routes.includes(LEAF + '#leaf-index'), 'Root must inherit the shared leaf index');
    follow(read, LEAF + '#leaf-index');
  }
  return entries
    .filter(({ file, kind, key }) => (file === LEAF || file === entrance) && kind === 'row' && request.matches.test(key))
    .flatMap(({ routes }) => routes)
    .toSorted();
}

function checkProspectiveRoute(read, entrance, request) {
  assert.deepEqual(owners(read, entrance, request), ['doctrine:' + request.owner]);
  return section(read('skills/' + request.owner + '/SKILL.md'), request.section);
}

function checkBuildRoute(read, entrance, request) {
  assert.deepEqual(owners(read, entrance, request), ['doctrine:debugging']);
  const guide = read(SKILL);
  const intake = section(guide, 'Scope and inputs');
  const handoff = intake.split('\n').find((line) => routesOf(SKILL, line).includes(TRIAGE));
  assert.match(handoff ?? '', request.intake, 'Build must pass through matching debugging intake');
  const investigation = section(guide, 'Investigation');
  const triage = section(follow(read, TRIAGE), 'Build failure triage');
  const ciEdges = routesOf(SKILL, triage).filter((route) => route.startsWith('skills/ci-and-hardware/'));
  assert.deepEqual(ciEdges, [CI], 'Build must inherit CI-first authority');
  const ci = section(follow(read, ciEdges[0]), 'CI-first checks');
  assert.match(ci, /Read failing job logs first/);
  assert.match(ci, /Do not run builds, test suites.*locally for routine validation/);
  assert.match(ci, /full suite runs on the.*release train/);
  return { investigation, triage };
}

for (const entrance of [LEAF, ROOT]) {
  for (const request of buildRequests) {
    test(entrance + ' routes ' + request.name + ' through intake and CI-first checking', () => {
      checkBuildRoute(readRepo, entrance, request);
    });
  }
  for (const request of proactiveRequests) {
    test(entrance + ' routes ' + request.name + ' to its existing owner', () => {
      checkProspectiveRoute(readRepo, entrance, request);
    });
  }
}

test('script-first investigation reaches a registered debugger with the same debugging skill', () => {
  const { investigation } = checkBuildRoute(readRepo, ROOT, buildRequests[0]);
  const workflow = routesOf(SKILL, investigation).find((target) => target.endsWith('/debug-failure.js'));
  assert.ok(workflow, 'Investigation must link its script');
  const investigator = agentCalls(follow(readRepo, workflow)).find(({ text }) => /phase:\s*'Investigate'/.test(text));
  const role = /agentType:\s*'doctrine:([^']+)'/.exec(investigator?.text ?? '')?.[1];
  assert.equal(role, 'debugger');
  const debuggerProfile = readRepo('agents/' + role + '.md');
  assert.ok(routesOf('agents/' + role + '.md', debuggerProfile).includes('doctrine:debugging'));
});

const buildMutations = [
  ['a competing direct root compiler route', ROOT, (text) => text.replace(
    '\nShared owners:', '\n| Diagnose a failed compiler | doctrine:architecture |\n\nShared owners:')],
  ['a stale-artifact shortcut to design', LEAF, (text) => text.replace(
    '\n| Incorrect behavior', '\n| Investigate a stale artifact | doctrine:architecture |\n| Incorrect behavior'), buildRequests[1]],
  ['a triage link bypassing the CI-first section', SKILL, (text) => text.replace(
    'ci-and-hardware/SKILL.md#ci-first-checks', 'ci-and-hardware/SKILL.md#local-pr-checks')],
  ['a missing CI-first section', 'skills/ci-and-hardware/SKILL.md', (text) => text.replace(
    '## CI-first checks', '## Missing build authority')],
  ['a missing intake handoff', SKILL, (text) => text.replace(
    '[Build failure triage](#build-failure-triage) after this intake', 'directly to a rebuild')],
];
for (const [name, path, mutate, request = buildRequests[0]] of buildMutations) {
  test('build routing rejects ' + name, () => {
    const before = readRepo(path);
    const after = mutate(before);
    assert.notEqual(after, before);
    const mutatedRead = (file) => file === path ? after : readRepo(file);
    assert.throws(() => checkBuildRoute(mutatedRead, ROOT, request), { name: 'AssertionError' });
  });
}

for (const [request, cue] of [
  [proactiveRequests[0], 'Choose Bun'],
  [proactiveRequests[2], 'Switch to Turbopack'],
]) {
  test('a competing ' + cue + ' shortcut fails the prospective-owner check', () => {
    const original = readRepo(LEAF);
    const mutant = original.replace('\n| Incorrect behavior', '\n| ' + cue + ' | doctrine:debugging |\n| Incorrect behavior');
    assert.notEqual(mutant, original);
    const mutatedRead = (file) => file === LEAF ? mutant : readRepo(file);
    assert.deepEqual(owners(mutatedRead, LEAF, request), ['doctrine:architecture', 'doctrine:debugging']);
    assert.throws(() => checkProspectiveRoute(mutatedRead, LEAF, request), { name: 'AssertionError' });
  });
}

test('failed generation takes precedence over missing headers and runner setup leaves compilation open', () => {
  const { triage } = checkBuildRoute(readRepo, LEAF, buildRequests[0]);
  assert.match(triage, /1\. Follow the failed target’s prerequisites.*first reliable error in a failed prerequisite.*missing generated header.*generator failed.*runner setup.*compilation unverified/);
  assert.match(triage, /2\. Choose one check below.*same target and configuration.*Stop with the missing evidence/);
  assert.match(triage, /3\. Verify the repaired task.*artifact identity or digest.*consumer actually loaded.*older bytes.*cache key.*fresh, correctly selected artifact still fails/);
});

const skill = readRepo(SKILL);

const cases = [
  ['TypeScript and JavaScript', 'an unresolved import requires effective resolution evidence; bundled output does not clear type errors', [
    /effective .*tsconfig.*inherited options.*references/,
    /compiler resolution trace.*package exports.*resolver mode/,
    /successful transpile or bundled output does not prove typechecking passed/,
  ]],
  ['TypeScript and JavaScript', 'Bun resolves the import but a Node API fails; a frozen lockfile mismatch follows a separate path', [
    /packageManager.*bun\.lock.*bun\.lockb/,
    /import that resolves yet fails on a Node API or native extension.*declared runtime and supported baseline/,
    /frozen lockfile mismatch.*manifest and lockfile.*pinned manager/,
  ]],
  ['React and Next.js', 'compare same-request hydration output and trace server-only imports; client build alone is insufficient', [
    /actual bundler.*framework version.*flags.*build log/,
    /independent typecheck/,
    /initial server and browser output for the same request/,
    /import chain from the client boundary to the server-only module/,
    /clean client build alone leaves hydration unverified/,
  ]],
  ['React and Next.js', 'an unsupported required Turbopack option blocks a switch even if hot reload is faster', [
    /required option unsupported by that version blocks a switch/,
    /production build and middleware behavior.*cold build, warm rebuild and hot reload separately/,
  ]],
  ['CMake and C++', 'template and linker failures use different inputs; a compile alone cannot clear an analyzer finding', [
    /configure preset.*generator.*compiler.*architecture/,
    /template failure.*first failing instantiation/,
    /link inputs and unresolved symbol.*declaration and definition.*ABI/,
    /object was never built.*compilation first/,
    /matching compilation database and analyzer rule.*clean compile leaves an analyzer finding open/,
  ]],
  ['Flutter and Dart', 'resolve Pub and generator failures before rechecking the target; analyze success does not clear iOS signing', [
    /Pub.*SDK and package constraint chain/,
    /missing generated files.*generator’s inputs and its earliest error/,
    /Android variant, Gradle and SDK.*Xcode scheme, SDK and signing/,
    /passing Dart analysis leaves the platform build unverified/,
  ]],
  ['Django', 'applied migrations with a missing column require schema evidence; successful imports do not clear collectstatic', [
    /settings module.*database alias/,
    /checked-in graph, applied migration records and actual schema using read-only evidence/,
    /Stop before applying, faking or reversing migrations/,
    /collectstatic.*storage backend.*finder output.*first unavailable input or unwritable destination/,
    /Successful imports leave migration and static collection results unverified/,
  ]],
  ['Go', 'workspace and tag selection precede cgo link checks; disabling cgo cannot confirm repair', [
    /go\.mod.*go\.sum.*go\.work.*workspace replacement/,
    /files are excluded.*build constraints.*GOOS.*GOARCH.*CGO_ENABLED.*cgo error after selection/,
    /Separate compiler diagnostics from vet or linter findings/,
    /successful build with cgo disabled leaves the enabled target unverified/,
  ]],
  ['Gradle, Kotlin and Java', 'a Kotlin compile clears neither Gradle configuration nor detekt and ktlint', [
    /Gradle wrapper, JDK, failing task path, plugin versions and module configuration/,
    /Android tasks select a variant.*Kotlin Multiplatform tasks select a platform and source set/,
    /configuration failures before resolution, and resolution before compilation/,
    /dependency rejection.*selected graph and constraints.*compiler error.*compile task and source.*detekt and ktlint.*own rules and tasks/,
    /passing Kotlin compile leaves these checks unverified/,
  ]],
  ['Gradle, Kotlin and Java', 'a Maven compile does not prove Spring Boot packaging or Quarkus augmentation', [
    /Maven.*effective POM, active profiles.*reactor module or plugin goal/,
    /Spring Boot packaging from Quarkus augmentation or native packaging/,
    /same goal and profile.*successful Java compile leaves repackaging or augmentation unverified/,
  ]],
  ['Rust', 'an alternate-feature linker or MSRV failure survives a default-feature check', [
    /workspace root and member.*rust-version.*lockfile and selected features/,
    /unsupported version.*dependency or language feature.*minimum-supported-version job/,
    /ownership or trait error.*borrow or obligation chain.*linker error.*target linker and native library or symbol/,
    /default-feature check leaves a failing alternate feature combination unverified/,
  ]],
  ['Swift and Xcode', 'a simulator succeeds but the device archive fails signing', [
    /SwiftPM package from an Xcode workspace or project.*Package\.swift.*Package\.resolved/,
    /scheme, configuration, destination and SDK/,
    /bundle identifier, entitlements, team and provisioning profile using redacted metadata/,
    /simulator build without signing leaves device signing unverified/,
  ]],
  ['Native extension build', 'a native extension compiler mismatch uses supplied build metadata and stops before model execution', [
    /supplied failing job log and redacted build metadata/,
    /extension target.*framework and accelerator versions.*compiler ABI/,
    /separately from dependency and link failures/,
    /stop when the evidence runs out or verification would require model execution/,
  ]],
  ['Flox environments', 'resolved packages do not prove noninteractive activation or service readiness', [
    /manifest and lock, target system and noninteractive shell/,
    /resolved lock with a hanging CI step.*interactive input.*service health separately from process startup/,
    /lock does not support the platform.*stop/,
  ]],
  ['Local artifact compatibility', 'a known header signature alone cannot establish export compatibility', [
    /producer’s revision and format version.*consumer and input digest/,
    /read-only, isolated copy.*bounded header or metadata excerpt.*known-good sample/,
    /observed offsets and values separately from inferred fields/,
    /stop with the unknown field.*compatible export or specification/,
    /matching signature alone does not prove compatibility/,
  ]],
];

cases.forEach(([heading, description, checks]) => {
  test('build diagnosis: ' + description, () => {
    const triage = section(skill, 'Build failure triage');
    const branch = section(triage, heading);
    checks.forEach((check) => assert.match(branch, check));
  });
});

test('native extension diagnosis stays within build evidence', () => {
  const native = section(skill, 'Native extension build');
  assert.doesNotMatch(native, /\b(?:train|training|gradient|backward|collation)\b/i);
});

function checkRustCacheAuthority(read) {
  const rust = section(read(SKILL), 'Rust');
  assert.deepEqual(routesOf(SKILL, rust), [CI]);
  const ci = section(follow(read, CI), 'CI-first checks');
  assert.match(ci, /Local runs are allowed only/);
  assert.match(rust, /Every authorized local Rust rerun must use the installed `sccache` without pinning cores\./);
  assert.match(rust, /If it is unavailable, leave the local rerun unverified\./);
}

test('every permitted local Rust rerun requires installed sccache without core pinning', () => {
  checkRustCacheAuthority(readRepo);
});

test('a cache requirement qualified by a separate exception is rejected', () => {
  const guide = readRepo(SKILL);
  const mutation = guide.replace(
    'Every authorized local Rust rerun',
    'Every authorized local Rust rerun that requires a shared compiler cache',
  );
  assert.notEqual(mutation, guide);
  const mutatedRead = (file) => file === SKILL ? mutation : readRepo(file);
  assert.throws(() => checkRustCacheAuthority(mutatedRead), { name: 'AssertionError' });
});

function checkAnalyzerCiRoute(read) {
  const ciCue = /^(?:ci-covered builds, tests or lints|builds, tests or lints the project's ci covers)$/;
  const matches = startupRoutes(read).filter(({ file, kind, key }) => file === LEAF && kind === 'row' && ciCue.test(key));
  assert.equal(matches.length, 1, 'CI-covered work must have one shared check-policy row');
  assert.ok(matches[0].routes.includes('doctrine:ci-and-hardware#ci-first checks'), 'Analyzers inherit CI-first checks');
  return section(follow(read, CI), 'CI-first checks');
}

test('an analyzer route redirected to local PR checks misses the CI-first owner', () => {
  const original = readRepo(LEAF);
  const mutant = original.replace('(CI-first checks; Parallel CI with parallel workers)', '(Local PR checks; Parallel CI with parallel workers)');
  assert.notEqual(mutant, original);
  assert.throws(() => checkAnalyzerCiRoute((file) => file === LEAF ? mutant : readRepo(file)), {
    message: 'Analyzers inherit CI-first checks',
  });
});

test('the scripted code-review critic obtains authorized analyzer evidence before evaluation', () => {
  const workflow = readRepo('workflows/review-changes.js');
  const find = agentCalls(workflow).find(({ text }) => /phase:\s*'Find'.*agentType:\s*'doctrine:critic'/.test(text));
  assert.ok(find, 'Review must reach the critic profile');
  const path = 'agents/critic.md';
  const critic = readRepo(path);
  const analyzer = critic.split('\n').find((line) => line.includes('eligible analyzer results')) ?? '';
  assert.match(analyzer, /Before final review, require same-head eligible analyzer results/);
  assert.match(analyzer, /Use existing authority or ask root.*Record unavailable analysis.*Continue independent review/);
  assert.match(critic, /evidence quality and validation support/);
  assert.match(critic, /each new check's demonstrated failure/);
  assert.ok(routesOf(path, critic).includes(LEAF + '#leaf-index'));
  assert.match(critic, /Treat reviewed product\/source paths as read-only/);
  const ci = checkAnalyzerCiRoute(readRepo);
  assert.match(ci, /Do not run builds, test suites or compiling linters locally for routine validation/);
  assert.match(ci, /Local runs are allowed only/);
});

test('parallel independent repairs retain focused and integration validation under Doctrine', () => {
  const path = 'guides/validation.md';
  const validation = section(follow(readRepo, path + '#shared-validation-rules'), 'Shared validation rules');
  assert.match(validation, /Validate the integrated result.*Rerun affected checks after relevant changes/);
  const dispatch = readRepo('skills/dispatch/SKILL.md');
  assert.match(dispatch, /independently ownable deliverables into separate leaves started in parallel/);
  const { triage } = checkBuildRoute(readRepo, LEAF, buildRequests[0]);
  assert.match(triage, /narrowest authorized job or check with the same target and configuration/);
});

const LOOPS = 'skills/operations/loops.md';
const STALLS = 'skills/recovery/stalls.md';

function checkRepeatedFailure(read) {
  const loops = read(LOOPS);
  const retry = loops.split('\n').find((line) => line.includes('same failure')) ?? '';
  assert.match(retry, /same failure recurs without a new hypothesis.*stop.*ask how to proceed/);
  assert.match(retry, /permission and safety stops immediately/);
  assert.deepEqual(routesOf(LOOPS, retry), [STALLS + '#stalls-and-recovery', STALLS + '#stuck-triggers']);
  const stalls = follow(read, STALLS + '#stuck-triggers');
  assert.match(section(stalls, 'Stuck triggers'), /Repeated reruns without a new hypothesis: three or more runs.*each failed for the same reason/);
  assert.match(section(follow(read, STALLS + '#stalls-and-recovery'), 'Stalls and recovery'), /at most two recovery retries after a failed milestone/);
}

test('identical failures use the recovery trigger and stop immediately on permission and safety limits', () => {
  checkRepeatedFailure(readRepo);
});

test('the failure rule rejects a two-attempt threshold or an owner-link bypass', () => {
  const mutations = [
    [STALLS, 'three or more runs of the same check', 'two or more runs of the same check'],
    [LOOPS, '../recovery/stalls.md#stuck-triggers', '../recovery/stalls.md#stalls-and-recovery'],
  ];
  for (const [path, before, after] of mutations) {
    const original = readRepo(path);
    const mutant = original.replace(before, after);
    assert.notEqual(mutant, original);
    assert.throws(() => checkRepeatedFailure((file) => file === path ? mutant : readRepo(file)), { name: 'AssertionError' });
  }
});

test('a dependency repair may install a required pinned version only within existing permissions', () => {
  const triage = section(readRepo(SKILL), 'Build failure triage');
  const repair = triage.split('\n').find((line) => line.includes('missing or corrupt tool')) ?? '';
  assert.match(repair, /already authorized repair can include installing or reinstalling the required version/);
  assert.match(repair, /pinned package configuration and permitted sources.*recheck the failed prerequisite/);
  assert.match(repair, /outside the current permission, stop.*before changing the environment/);
});

test('a required incompatible loader enables the Next.js 16 webpack fallback', () => {
  const request = proactiveRequests.find(({ name }) => name.includes('Turbopack'));
  const decision = checkProspectiveRoute(readRepo, ROOT, request);
  bundlerFallback(decision);
  const compatibility = SKILL + '#react-and-nextjs';
  assert.ok(routesOf('skills/architecture/SKILL.md', decision).includes(compatibility));
  const diagnostics = section(follow(readRepo, compatibility), 'React and Next.js');
  assert.match(diagnostics, /required option unsupported by that version blocks a switch/);
});

function bundlerFallback(decision) {
  assert.match(decision, /Next\.js 16 or later development bundler decision, prefer Turbopack/);
  assert.match(decision, /Use webpack only when a required option, plugin, loader, or behavior is incompatible/);
}

test('compatible projects cannot fall back to webpack for preference alone', () => {
  const decision = section(readRepo('skills/architecture/SKILL.md'), 'Alternatives and decision');
  bundlerFallback(decision);
  const mutant = decision.replace('Use webpack only when', 'Use webpack when');
  assert.notEqual(mutant, decision);
  assert.throws(() => bundlerFallback(mutant), { name: 'AssertionError' });
});
