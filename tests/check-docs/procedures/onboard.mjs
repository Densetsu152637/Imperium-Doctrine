import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectAnchors } from '../../../scripts/check-docs.mjs';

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
