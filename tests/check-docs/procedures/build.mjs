import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readRepo = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const root = readRepo('workflows/AGENTS.root.md');
const leaf = readRepo('workflows/AGENTS.leaf.md');
const skill = readRepo('skills/debugging/SKILL.md');

function section(text, heading) {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, heading);
  const level = heading.indexOf(' ');
  const end = lines.findIndex((line, index) => index > start && /^#+ /.test(line) && line.indexOf(' ') <= level);
  return lines.slice(start + 1, end === -1 ? lines.length : end).join('\n');
}

test('leaf build diagnosis enters debugging through incorrect behavior and preserves CI-first authority', () => {
  const index = section(leaf, '## Leaf index');
  assert.match(index, /^\| Incorrect behavior or incidents \| .*doctrine:debugging.*\|$/m);
  assert.match(index, /^\| Builds, tests or lints the project's CI covers \| .*doctrine:ci-and-hardware.*CI-first checks.*\|$/m);
  assert.doesNotMatch(index, /^\| Incorrect behavior or incidents \| .*doctrine:architecture.*\|$/m);
});

test('root inherits the same failure route without a separate build playbook', () => {
  const ownerIndex = section(root, '## Owner index');
  assert.match(ownerIndex, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(section(leaf, '## Leaf index'), /^\| Incorrect behavior or incidents \| .*doctrine:debugging.*\|$/m);
  assert.match(section(leaf, '## Leaf index'), /^\| Architecture, interface migrations, design decisions \| .*doctrine:architecture.*\|$/m);
  assert.match(section(leaf, '## Leaf index'), /^\| Configuration or secrets \| .*doctrine:environment-configuration.*\|$/m);
});

test('failed generation takes precedence over missing headers; runner failures leave compilation open', () => {
  assert.match(section(skill, '## Scope and inputs'), /\[Build failure triage\]\(#build-failure-triage\).*after this intake/);
  const investigation = section(skill, '## Investigation');
  const triage = section(investigation, '### Build failure triage');
  assert.match(triage, /read the failing job log.*#ci-first-checks/);
  assert.match(triage, /1\. Follow the failed target’s prerequisites.*first reliable error in a failed prerequisite.*missing generated header.*generator failed.*runner setup.*compilation unverified/);
  assert.match(triage, /2\. Choose one check below.*same target and configuration.*Stop with the missing evidence/);
  assert.match(triage, /3\. Verify the repaired task.*artifact identity or digest.*consumer actually loaded.*older bytes.*cache key.*fresh, correctly selected artifact still fails/);
});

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
  ['PyTorch', 'a CPU fixture helps isolate a tensor error but leaves CUDA behavior open', [
    /native extension build.*accelerator versions, compiler ABI and target architecture/,
    /loader and collation through forward, loss and backward.*shape, dtype and device.*gradient recording and precision/,
    /CPU-only fixture cannot establish CUDA behavior/,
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
    const triage = section(skill, '### Build failure triage');
    const branch = section(triage, '#### ' + heading);
    checks.forEach((check) => assert.match(branch, check));
  });
});
