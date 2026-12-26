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
  assert.match(onboarding, /package manager identification request/);
  assert.match(onboarding, /baseline checks[\s\S]*subject to .*CI-first checks/);
  assert.match(onboarding, /record .*unrun/);
  assert.match(onboarding, /During a repository task/);
  assert.match(onboarding, /If the repository or workspace cannot be identified, request its path/);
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
  assert.match(guidance, /verify the active host and actual target path before previewing/);
});

test('a first change is traced through a real entry, implementation and test', () => {
  const trace = section('First-entry trace');
  assert.match(trace, /check each call or registration/);
  assert.match(trace, /If a link in the trace cannot be verified, identify the missing edge/);
  assert.match(trace, /\.github\/workflows\/docs\.yml.*scripts\/check-docs\.mjs.*checkMarkdownFile.*tests\/check-docs\/cases\.mjs/);
  assert.match(read('.github/workflows/docs.yml'), /name: Check docs[\s\S]*node scripts\/check-docs\.mjs/);
  assert.match(read('scripts/check-docs.mjs'), /import \{ checkManifests, checkMarkdownFile \} from '\.\/check-docs\/file-rules\.mjs';/);
  assert.match(read('scripts/check-docs/file-rules.mjs'), /export function checkMarkdownFile\([\s\S]*?checkLinks\(/);
  assert.match(read('tests/check-docs/cases.mjs'), /broken link/i);
  assert.ok(collectAnchors(onboarding).has('first-entry-trace'));
});
