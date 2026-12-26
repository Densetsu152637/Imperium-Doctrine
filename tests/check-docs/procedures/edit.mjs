// These tests trace the published procedure and its counterexamples without running framework tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const guidePath = 'skills/coding/languages/typescript-javascript.md';
const sectionHeading = '### Affected Angular and ArkTS checks';

function procedure() {
  const tooling = read(guidePath).split('\n## Tooling\n')[1];
  assert.ok(tooling, 'missing Tooling section');
  const selection = tooling.split(`\n${sectionHeading}\n`)[1];
  assert.ok(selection, 'missing affected-check procedure under Tooling');
  return selection;
}

test('edit: root and leaf can reach the existing language tooling route', () => {
  assert.match(read('workflows/AGENTS.root.md'), /^Shared owners:.*\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.match(read('workflows/AGENTS.leaf.md'), /^\| Changing or reviewing code[^\n]+`doctrine:coding`/m);
  assert.match(read('skills/coding/SKILL.md'), /\[language guide\]\(languages\/README\.md\)/);
  const index = read('skills/coding/languages/README.md');
  assert.match(index, /for explicit tooling checks, use the chosen guide's Tooling section/i);
  assert.match(index, /^\| TypeScript, JavaScript \|.*\(typescript-javascript\.md\)/m);
  assert.match(procedure(), /\(\.\.\/\.\.\/github-actions\/ci-speed\.md#affected-only-pr-jobs\)/);
});

test('edit: a nested Angular template and dependency input select the consumer template check', () => {
  const guide = procedure();
  assert.match(guide, /`angular\.json`.*`sourceRoot`/);
  assert.match(guide, /source and inline templates, external templates.*dependency declarations/);
  assert.match(guide, /packages\/web\/projects\/cards\/src\/card\.html.*storefront-template-build/);
  assert.match(guide, /packages\/web\/package\.json.*storefront-template-build/);
  assert.match(guide, /plain `tsc --noEmit` lacks Angular template checking/i);
  assert.match(guide, /unknown template property.*reported by the hosted template compiler/);
});

test('edit: an ArkTS resource and module inputs select compile and manifest coverage for the consuming product', () => {
  const guide = procedure();
  assert.match(guide, /`\.ets`.*`module\.json5`.*`oh-package\.json5`.*`oh-package-lock\.json5`/);
  assert.match(guide, /apps\/reader\/library\/src\/main\/resources\/base\/element\/string\.json.*reader-release-assemble/);
  assert.match(guide, /invalid module declaration.*manifest validation/);
  assert.match(guide, /missing resource reference.*resource compilation/);
  assert.match(guide, /supported SDK and runner/);
});

test('edit: unrelated paths stay out and missing or stale downstream evidence stays unverified', () => {
  const guide = procedure();
  assert.match(guide, /`docs\/release-notes\.md`.*selects neither job/);
  assert.match(guide, /no configured job, unsupported runner or skipped target.*unverified/);
  assert.match(guide, /same revision.*job, target.*result/);
  assert.match(guide, /An older run does not establish coverage for the edit/);
});
