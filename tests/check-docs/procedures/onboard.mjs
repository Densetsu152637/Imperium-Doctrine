import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { collectAnchors } from '../../../scripts/check-docs.mjs';
import { install, MANIFEST_NAME, verifyInstall } from '../../../scripts/hosts/lib/install.mjs';
import { LOCK_NAME, sha256 } from '../../../scripts/hosts/lib/pack.mjs';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const onboarding = read('skills/coding/onboarding.md');
const leaf = read('workflows/AGENTS.leaf.md');

function section(heading) {
  const start = onboarding.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `missing section: ${heading}`);
  return onboarding.slice(start).split(/\r?\n## /, 2)[0];
}

test('first work reaches shared onboarding from the root and leaf entrances', () => {
  const entry = read('AGENTS.md');
  assert.match(entry, /\(workflows\/AGENTS\.root\.md\)/);
  assert.match(entry, /\(workflows\/AGENTS\.leaf\.md\)/);
  assert.match(read('workflows/AGENTS.root.md'), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  const firstWork = leaf.split(/\r?\n/).find((line) => /^\| .*first work in a new repo/i.test(line));
  assert.match(firstWork ?? '', /\[onboarding\]\(\.\.\/skills\/coding\/onboarding\.md\)|doctrine:coding.*onboarding/);
  assert.match(onboarding, /^Role: shared\. Lane: core\./m);
});

test('an explicit manager inquiry has the full baseline when routed to onboarding', () => {
  const baseline = section('Baseline');
  assert.match(baseline, /Follow this baseline for first work in an unfamiliar repository and for a standalone package manager identification request\./);
  assert.match(baseline, /^- Run the baseline checks .*unchanged revision.*subject to .*CI-first checks.*standing permissions/m);
  assert.match(baseline, /record .*unrun/);
  assert.match(baseline, /If the repository or workspace cannot be identified, request its path/);
});

test('a manager conflict holds dependent baseline commands and preserves independent evidence', () => {
  const baseline = section('Baseline');
  assert.match(baseline, /^- Resolve the workspace and verify the package manager.*before selecting or running any check that depends on it\.[\s\S]*?^- Run the baseline checks/m);
  assert.match(baseline, /While the choice remains unresolved, leave manager-dependent checks unrun and continue any permitted independent checks/);
  assert.match(baseline, /Use existing hosted results for that revision when available/);
  assert.match(section('Package-manager evidence'), /Until the conflict is resolved, leave manager-dependent baseline commands unrun/);
});

test('manager evidence distinguishes an override, a declaration, a lockfile and CI', () => {
  const evidence = section('Package-manager evidence');
  assert.match(evidence, /explicit user request/);
  assert.match(evidence, /`packageManager` name and version/);
  assert.match(evidence, /lockfile path/);
  assert.match(evidence, /CI command.*working directory/);
  assert.match(evidence, /missing or malformed/);
  assert.match(evidence, /A lone lockfile is a clue/);
  assert.match(evidence, /leave (the )?affected commands unrun/);
  assert.match(evidence, /asks for npm.*pnpm@9\.15\.0.*package-lock\.json.*CI runs pnpm/);
});

test('an established style authority is adapted in scope and the preview has a verified destination', () => {
  const guidance = section('Project guidance');
  assert.match(guidance, /infer ordinary conventions/);
  assert.match(guidance, /consequential.*ask/);
  assert.match(guidance, /single authoritative style-rules file/);
  assert.match(guidance, /adapt that file in place/);
  assert.match(guidance, /routine edits within authorized scope/);
  assert.match(section('Active host copy'), /verify the active host and actual target path before previewing/);
});

test('a convention audit or installed-copy inquiry can use its focused procedure without an edit or preview', () => {
  assert.match(onboarding, /^Role: shared\. Lane: core\. Load when:.*auditing inherited conventions.*identifying which installed copy the active host loads/m);
  assert.match(section('Project guidance'), /For a convention audit, compare the supplied diff or files with.*representative files.*report deviations with paths/);
  assert.match(section('Active host copy'), /follow the active loader or registration to the pack path/);
  assert.match(section('Active host copy'), /This inspection can answer which copy loads without a setup preview/);
});

test('a first change is traced through a real entry, implementation and test', () => {
  const trace = section('First-entry trace');
  assert.match(trace, /check each call or registration/);
  assert.match(trace, /If a link in the trace cannot be verified, identify the missing edge/);
  assert.match(trace, /\.github\/workflows\/docs\.yml.*scripts\/check-docs\.mjs.*checkMarkdownFile.*tests\/check-docs\/cases\.mjs/);
  assert.match(read('.github/workflows/docs.yml'), /name: Check docs[\s\S]*node scripts\/check-docs\.mjs/);
  const checker = read('scripts/check-docs.mjs');
  assert.match(checker, /import \{ checkManifests, checkMarkdownFile \} from '\.\/check-docs\/file-rules\.mjs';/);
  assert.match(checker, /export async function check\([\s\S]*?\) checkMarkdownFile\(ctx, f\);/);
  assert.match(read('scripts/check-docs/file-rules.mjs'), /export function checkMarkdownFile\([\s\S]*?checkLinks\(/);
  const witness = read('tests/check-docs/cases.mjs').match(/^test\('broken link exits 1 with file:line', \(\) => \{([\s\S]*?)^\}\);/m)?.[1] ?? '';
  assert.match(witness, /missing\.md/);
  assert.match(witness, /assert\.equal\(r\.code, 1\)/);
  assert.match(witness, /assert\.match\(r\.out, \/README\\\.md:3: link target not found\/\)/);
  assert.ok(collectAnchors(onboarding).has('first-entry-trace'));
});

const managedInventory = {
  'AGENTS.md': '# Shared rules\n',
  'skills/coding/languages/go.md': '# Go guidance\n',
  'skills/coding/languages/typescript-javascript.md': '# TypeScript guidance\n',
};

function inventoryFixture(testContext) {
  const folder = mkdtempSync(join(tmpdir(), 'doctrine-onboard-inventory-'));
  testContext.after(() => rmSync(folder, { recursive: true, force: true }));
  const paths = ['installed', 'pack'].map((name) => join(folder, name));
  const hashes = Object.fromEntries(Object.entries(managedInventory).map(([path, text]) => [path, sha256(Buffer.from(text))]));
  paths.forEach((root) => Object.entries(managedInventory).forEach(([path, text]) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }));
  const [target, pack] = paths;
  const repository = join(folder, 'repository');
  mkdirSync(join(repository, 'src'), { recursive: true });
  writeFileSync(join(repository, 'package.json'), JSON.stringify({ name: 'fixture', devDependencies: { typescript: '^5.0.0' } }));
  writeFileSync(join(repository, 'src', 'main.ts'), 'export const ready: boolean = true;\n');
  writeFileSync(join(target, MANIFEST_NAME), JSON.stringify({ schema: 'doctrine-install/1', host: 'generic', files: hashes }));
  writeFileSync(join(pack, LOCK_NAME), JSON.stringify({ schema: 'doctrine-pack/1', host: 'generic', files: hashes }));
  const customHook = join(target, 'custom-hook.mjs');
  writeFileSync(customHook, '// Supplied hook; purpose unverified.\n');
  return { target, pack, customHook, repository };
}

test('inventory distinguishes repository fit from installed status and keeps shared rules', (t) => {
  const inventory = section('Repository host inventory');
  const { target, customHook, repository } = inventoryFixture(t);
  assert.deepEqual(verifyInstall(target), []);
  const before = JSON.parse(readFileSync(join(target, MANIFEST_NAME), 'utf8'));
  const project = JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8'));
  assert.ok(project.devDependencies.typescript);
  assert.match(readFileSync(join(repository, 'src', 'main.ts'), 'utf8'), /ready: boolean/);
  assert.deepEqual(Object.keys(before.files), Object.keys(managedInventory));
  assert.ok(!Object.hasOwn(before.files, 'custom-hook.mjs'));
  assert.match(readFileSync(customHook, 'utf8'), /purpose unverified/);
  assert.match(inventory, /TypeScript-only.*package manifest and source files/);
  assert.match(inventory, /^\| Shared root rules \| .+ \| Keep \| .+required/m);
  assert.match(inventory, /^\| TypeScript guidance \| .+ \| Discoverable \| .+on demand/m);
  assert.match(inventory, /^\| Go guidance \| .+ \| Mismatched \| .+leave installed/m);
  assert.match(inventory, /^\| Custom hook \| .+ \| Unknown \| .+leave untouched/im);
  assert.match(inventory, /Verify root and leaf access to the shared rules/);
});

test('a whole-pack dry run retains the mismatched file and a changed manifest entry is unverified', (t) => {
  const inventory = section('Repository host inventory');
  const { target, pack, customHook } = inventoryFixture(t);
  assert.match(inventory, /mark selective installation unsupported/);
  assert.match(inventory, /leave native discovery unverified/);
  const preview = install(pack, target, { host: 'generic', dryRun: true });
  assert.deepEqual(preview.written, []);
  assert.deepEqual(preview.unchanged.toSorted(), Object.keys(managedInventory).toSorted());
  assert.match(readFileSync(customHook, 'utf8'), /purpose unverified/);

  rmSync(join(pack, 'skills/coding/languages/go.md'));
  assert.throws(() => install(pack, target, { host: 'generic', dryRun: true }), /does not match.*go\.md.*missing/);

  const sharedPath = 'AGENTS.md';
  writeFileSync(join(target, sharedPath), '# Changed rules\n');
  assert.deepEqual(verifyInstall(target), [`${sharedPath}: hash differs from the manifest`]);
  assert.match(inventory, /report absent or disagreeing evidence/);
});
