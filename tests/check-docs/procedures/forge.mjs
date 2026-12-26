import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const debugging = 'skills/debugging/SKILL.md';
const publication = 'skills/git-publication/SKILL.md';
const read = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function section(markdown, heading) {
  const boundary = '\n' + heading + '\n';
  const start = markdown.indexOf(boundary);
  return start < 0 ? '' : markdown.slice(start + boundary.length).split(/^## /m)[0];
}

test('an implementer investigating an existing defect can reach intake without loading publication', () => {
  const leaf = section(read('workflows/AGENTS.leaf.md'), '## Leaf index');
  assert.match(leaf, /^\| Incorrect behavior or incidents \| .doctrine:debugging. \|$/m);
  assert.doesNotMatch(leaf, /skills\/git-publication\/SKILL\.md/);
  assert.match(read(debugging), /^Role: shared\./m);
  assert.match(section(read(debugging), '## Repair and validation'), /\(#issue-intake\)/);
  assert.match(read(publication), /^Role: root\./m);
});

test('root reviewing a reported defect before publishing reaches the same shared intake', () => {
  const root = section(read('workflows/AGENTS.root.md'), '## Owner index');
  assert.match(root, /Feature PRs; pushes, PRs and merges.*doctrine:git-publication/);
  assert.match(section(read(publication), '## Pull requests and merge rules'), /\(\.\.\/debugging\/SKILL\.md#issue-intake\)/);
  assert.match(section(read(publication), '## Pull requests and merge rules'), /root files the issue/);
});

const intake = () => section(read(debugging), '## Issue intake');

test('a closed duplicate with an unmerged fix stays unresolved while a similar symptom stays separate', () => {
  const evidence = intake();
  assert.match(evidence, /sample\/gallery#41.*sample\/gallery#28.*duplicate.*sample\/gallery#63.*unmerged.*unresolved/s);
  assert.match(evidence, /sample\/gallery#42.*different code path.*merely related/s);
  assert.match(evidence, /same regression check on the affected and repaired revisions/);
  assert.match(evidence, /inaccessible fix.*unknown/s);
});

test('a plan link can be verified without inferring state for a missing issue or changing a claim', () => {
  const evidence = intake();
  assert.match(evidence, /GAL-7.*sample\/gallery#41.*sample\/gallery#63.*confirmed/s);
  assert.match(evidence, /sample\/gallery#43.*missing page.*unknown/s);
  assert.match(evidence, /GAL-7.*owner remains Lin/s);
  assert.match(evidence, /missing, inaccessible and malformed/);
});

test('a Jira check traces the exact requirement even with a missing dependency asserted complete', () => {
  const evidence = intake();
  assert.match(evidence, /GALLERY-112.*empty albums.*Empty album exports zero items/s);
  assert.match(evidence, /GALLERY-119.*complete.*absent.*unresolved/s);
  assert.match(evidence, /Draft status.*GALLERY-119/s);
});

test('an advisory separates observed issue counts, exclusions and incomplete coverage', () => {
  const evidence = intake();
  assert.match(evidence, /event timestamp.*stable event ID/);
  assert.match(evidence, /old open issue.*repeated receipt.*pull request.*prior alert/s);
  assert.match(evidence, /page 2 missing.*2 observed open issues.*1 observed opening/s);
  assert.match(evidence, /advisory only/);
});

test('the intake packet and historical preview stay inside the read-only procedure', () => {
  const evidence = intake();
  assert.match(evidence, /one draft packet.*confirmed duplicate group/s);
  assert.match(evidence, /observed behavior.*coverage.*disposition.*owner.*next transition/s);
  assert.match(evidence, /install defect.*install mode and scope/);
  assert.match(evidence, /support question.*existing support destination.*security report.*private report route/);
  assert.match(evidence, /--trivial-merge.*multiple merge bases.*unknown/s);
  assert.match(evidence, /superseded.*bounded forward port.*unsuitable/s);
  assert.match(evidence, /stay in the draft/);
  assert.doesNotMatch(evidence, /\b(?:gh (?:issue|pr) (?:create|edit|close|comment)|git push)\b/);
});
