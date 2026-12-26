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

test('a confirmed tracker link can still be stale, contradicted, malformed or missing from the export', () => {
  const evidence = intake();
  assert.match(evidence, /projection.*state, labels and revision.*canonical row.*PR facts/s);
  assert.match(evidence, /stale when an older comparable revision.*preserve both observations/s);
  assert.match(evidence, /GAL-7 owner remains Lin.*review and CI states remain unchanged/s);
  const results = evidence.split('\n').filter((line) => /^\| sample\/gallery#4[1345] \|/.test(line));
  assert.deepEqual(results, [
    '| sample/gallery#41 | Confirmed | Stale projection. Tracker revision 17 says done while plan revision 18 is in progress and PR #63 is unmerged. |',
    '| sample/gallery#43 | Unverified | Missing page. Issue state unknown. |',
    '| sample/gallery#44 | Confirmed | Unordered disagreement. Tracker says done without a comparable revision while plan revision 18 is in progress. |',
    '| sample/gallery#45 | Confirmed | Unverified status. Tracker state field is malformed. |',
  ]);
});

test('a Jira check traces the exact requirement even with a missing dependency asserted complete', () => {
  const evidence = intake();
  assert.match(evidence, /GALLERY-112.*empty albums.*Empty album exports zero items/s);
  assert.match(evidence, /GALLERY-119.*complete.*absent.*unresolved/s);
  assert.match(evidence, /Draft status.*GALLERY-119/s);
});

test('the advisory separates per-author capacity, burst flags and unresolved evidence', () => {
  const evidence = intake();
  assert.match(evidence, /deduplicate receipt delivery by repository and event ID/i);
  assert.match(evidence, /event timestamp.*stable event ID/);
  assert.match(evidence, /at least two open issues for capacity or at least two recent openings for a burst/);
  assert.match(evidence, /repeated receipt with the same event ID.*out of order.*pull request.*prior alert/s);
  assert.match(evidence, /page 2 missing.*repository total is unknown/s);
  assert.match(evidence, /advisory only/);
  const results = evidence.split('\n').filter((line) => /^\| (?:Mira|Jo|Unknown author records|Observed eligible total|Service account) \|/.test(line));
  assert.deepEqual(results, [
    '| Mira | 2 | 2 | Both sample flags |',
    '| Jo | 0 | 1 | No sample flag |',
    '| Unknown author records | 2 | 2 | Unverified per-author attribution, no flag |',
    '| Observed eligible total | 4 | 5 | Partial coverage |',
    '| Service account | Excluded | Excluded | Maintenance exemption in the supplied policy |',
  ]);
});

test('unmapped submissions reach both sample limits without producing one per-author flag', () => {
  const evidence = intake();
  assert.match(evidence, /apply any supplied capacity and burst limits independently only to verified stable author identities/i);
  assert.match(evidence, /#54 has no author ID and #58 has an unmapped ID.*Both opened recently and remain open/s);
  assert.match(evidence, /^\| Unknown author records \| 2 \| 2 \| Unverified per-author attribution, no flag \|$/m);
  assert.match(evidence, /^\| Mira \| 2 \| 2 \| Both sample flags \|$/m);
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
