// These tests trace the declared example inputs and jobs without running framework tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { test } from 'node:test';
import { collectAnchors } from '../../../scripts/check-docs.mjs';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const guidePath = 'skills/coding/languages/typescript-javascript.md';
const selectionAnchor = 'affected-angular-and-arkts-checks';

function followLink(from, label) {
  const links = [...read(from).matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)];
  const link = links.find((match) => match[1] === label);
  assert.ok(link, 'missing link ' + label + ' in ' + from);
  const [relativePath, anchor] = link[2].split('#');
  const path = relativePath ? posix.join(posix.dirname(from), relativePath) : from;
  const markdown = read(path);
  if (anchor) assert.ok(collectAnchors(markdown).has(anchor), 'missing anchor ' + anchor + ' in ' + path);
  return { path, anchor, markdown };
}

function procedure() {
  const tooling = read(guidePath).split('\n## Tooling\n')[1];
  assert.ok(tooling, 'missing Tooling section');
  const selection = tooling.split('\n### Affected Angular and ArkTS checks\n')[1];
  assert.ok(selection, 'missing affected-check procedure under Tooling');
  return selection;
}

function examples() {
  const [angular, arkts] = [...procedure().matchAll(/^```json\n([\s\S]*?)\n```$/gm)];
  assert.ok(angular && arkts, 'expected both workspace examples');
  return { angular: JSON.parse(angular[1]), arkts: JSON.parse(arkts[1]) };
}

function covers(job, path, target) {
  return job.targets.includes(target) && job.pathPrefixes.some((prefix) => path.startsWith(prefix));
}

test('edit: root and leaf links reach the guide, selection heading and CI owner', () => {
  const leaf = followLink('workflows/AGENTS.root.md', 'leaf index');
  assert.equal(leaf.path, 'workflows/AGENTS.leaf.md');
  assert.equal(leaf.anchor, 'leaf-index');
  assert.match(leaf.markdown, /^\| Changing or reviewing code[^\n]+`doctrine:coding`/m);
  const index = followLink('skills/coding/SKILL.md', 'language guide');
  assert.equal(index.path, 'skills/coding/languages/README.md');
  assert.match(index.markdown, /^\| TypeScript, JavaScript \|.*\[typescript-javascript\.md\]/m);
  assert.equal(followLink(index.path, 'typescript-javascript.md').path, guidePath);
  const selection = followLink(guidePath, 'hosted check selection');
  assert.equal(selection.anchor, selectionAnchor);
  const policy = followLink(guidePath, 'affected-only PR jobs');
  assert.equal(policy.path, 'skills/github-actions/ci-speed.md');
  assert.equal(policy.anchor, 'affected-only-pr-jobs');
  assert.match(policy.markdown, /shared build files, lockfiles, toolchain pins.*affecting everything/);
});

test('edit: Angular template and dependency inputs cover the configured consumer but miss an omitted target', () => {
  const { workspace, projects, job } = examples().angular;
  const template = [workspace, projects.cards.sourceRoot, 'card.html'].join('/');
  const dependency = [workspace, projects.cards.dependencyFile].join('/');
  assert.equal(template, 'packages/web/projects/cards/src/card.html');
  assert.equal(dependency, 'packages/web/projects/cards/package.json');
  assert.ok(projects.storefront.dependsOn.includes('cards'));
  assert.ok(projects.staff.dependsOn.includes('cards'));
  assert.equal(job.name, 'storefront-template-build');
  assert.ok(covers(job, template, 'storefront'));
  assert.ok(covers(job, dependency, 'storefront'));
  assert.equal(covers(job, template, 'staff'), false);
  assert.equal(job.command, 'ng build storefront --configuration ci');
  assert.equal(job.aot, true);
  assert.equal(job.strictTemplates, true);
  assert.match(procedure(), /staff.+affected and unverified because it is absent from the matrix/);
});

test('edit: ArkTS resource compilation covers the consumer but the manifest edit falls outside the filter', () => {
  const { workspace, modules, products, job } = examples().arkts;
  const resource = [workspace, modules.library.root, 'src/main/resources/base/element/string.json'].join('/');
  const manifest = [workspace, modules.library.manifest].join('/');
  assert.equal(manifest, 'apps/reader/library/src/main/module.json5');
  assert.ok(products.reader.dependsOn.includes('library'));
  assert.equal(job.name, 'reader-release-assemble');
  assert.ok(covers(job, resource, 'reader'));
  assert.equal(covers(job, manifest, 'reader'), false);
  assert.equal(job.manifestValidation, 'npm run check:ark-manifests -- reader');
  assert.equal(job.compilation, 'hvigorw -p product=reader assembleHap');
  assert.match(procedure(), /reader.+still affected, but the filter excludes the manifest path/);
});

test('edit: broad lockfile impact includes an independent product without a job, while unrelated paths stay out', () => {
  const { angular, arkts } = examples();
  const path = [arkts.workspace, arkts.lockfile].join('/');
  assert.equal(path, 'apps/reader/oh-package-lock.json5');
  assert.deepEqual(Object.keys(arkts.products), ['reader', 'samples']);
  assert.deepEqual(arkts.products.samples.dependsOn, []);
  assert.ok(covers(arkts.job, path, 'reader'));
  assert.equal(covers(arkts.job, path, 'samples'), false);
  assert.equal(covers(angular.job, 'docs/release-notes.md', 'storefront'), false);
  assert.equal(covers(arkts.job, 'docs/release-notes.md', 'reader'), false);
  const guide = procedure();
  assert.match(guide, /broad-impact rule for shared build files, lockfiles, toolchain pins and workflow edits/);
  assert.match(guide, /lockfile edit affects both .*reader.* and .*samples/);
  assert.match(guide, /samples.*remains unverified/);
  assert.match(guide, /same revision.*hosted job, target and result/);
  assert.match(guide, /unverified if .*the only evidence is from an older revision/);
});
