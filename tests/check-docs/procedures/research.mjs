import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { collectAnchors, parseFrontmatter, slugify } from '../../../scripts/check-docs/markdown.mjs';

const readRepo = (path) => readFileSync(new URL(path, new URL('../../../', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const research = readRepo('skills/research/SKILL.md');
const leaf = readRepo('workflows/AGENTS.leaf.md');
const root = readRepo('workflows/AGENTS.root.md');
const anchors = collectAnchors(research);
const evidenceRoute = /^\| External evidence; comparing external options \| \x60doctrine:research\x60 \|$/m;
const localRoute = /^\| Changing or reviewing code, new functions or modules \| \x60doctrine:coding\x60 .* \|$/m;

test('research procedures are reachable from the leaf index and the root shared owners', () => {
  assert.match(root, /^Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.ok(collectAnchors(leaf).has('leaf-index'));
  assert.match(leaf, evidenceRoute);
  assert.equal(parseFrontmatter(research)?.name, 'research');
});

test('root and leaf keep local reuse and ordinary literature search outside manuscript obligations', () => {
  assert.match(leaf, localRoute);
  assert.match(leaf, /^\| Research for a paper or manuscript .* \| \x60doctrine:research\x60 \(paper documentation\) \|$/m);
  assert.match(research, /A local-only inventory stays with coding or planning/);
  assert.match(research, /Use the manuscript documentation only when its scope applies/);
  assert.match(research, /Ordinary responses need citations near supported claims/);
});

const cases = [
  {
    heading: 'Versioned documentation lookup',
    request: 'verify a feature for the npm release in the lockfile',
    sufficient: /npm lockfile pins @example\/stream at 2\.4\.1.*publisher's 2\.4 reference confirms/,
    insufficient: /PyPI project or a 3\.x guide leaves 2\.4\.1 compatibility unverified/,
  },
  {
    heading: 'Reuse discovery',
    request: 'compare an existing reader with a maintained external candidate',
    sufficient: /Wrap the existing CSV reader when its documented streaming API covers encoding and row limits/,
    insufficient: /Decline the cached catalog entry whose last release lacks the required streaming API/,
  },
  {
    heading: 'Competitive and market diligence',
    request: 'shortlist export tools with evidence of setup time',
    sufficient: /scheduled export and a timed 45-minute setup earn 80%/,
    insufficient: /setup has only a marketing claim, the range is 60% to 100%.*Defer a decision at a 75% threshold/,
  },
  {
    heading: 'Competitive and market diligence',
    request: 'compare a direct provider with a partial substitute',
    sufficient: /Direct competitors serve the same buyer and job/,
    insufficient: /adjacent manual tool remains in the comparison without entering the direct shortlist/,
  },
  {
    heading: 'Public artifact verification',
    request: 'verify which closure a public notice announced',
    sufficient: /dated municipal notice with phase and street identifiers can establish what closure was announced/,
    insufficient: /reposted crop omitting its date fits either.*Keep the renewal unverified until a dated notice names it/,
  },
  {
    heading: 'Read-only market signals',
    request: 'explain a quote for a defined event',
    sufficient: /market-implied figure when the quote is fresh, depth meets the chosen threshold and the authority resolves the exact event/,
    insufficient: /isolated 60% print from last week with no current bid leaves the present signal unverified/,
  },
  {
    heading: 'Literature search and appraisal',
    request: 'screen a preprint and a journal version against frozen criteria',
    sufficient: /Merge a preprint and journal record when their identifiers or version relationship establish one study/,
    insufficient: /Exclude a full text whose population fails the frozen criteria and record why/,
  },
  {
    heading: 'Literature search and appraisal',
    request: 'assess a proposal for reproducibility',
    sufficient: /reproducibility confirmed when inputs, version, settings and verification results are available/,
    insufficient: /proposal with a protocol and no completed run can support method appraisal but leaves observed reproducibility unverified/,
  },
  {
    heading: 'Scholarly and patent source notes',
    request: 'verify whether similar OpenAlex results identify the same work',
    sufficient: /Resolve works by DOI or OpenAlex ID/,
    insufficient: /two title matches with different DOIs stay separate unless a version link is established/,
  },
  {
    heading: 'Scholarly and patent source notes',
    request: 'screen a recent PubMed result beyond indexed subject headings',
    sufficient: /eligible recent abstract found only by the text search stays in screening/,
    insufficient: /MeSH-only result list leaves that coverage unverified/,
  },
  {
    heading: 'Scholarly and patent source notes',
    request: 'assess the status of an identified US patent application',
    sufficient: /dated status entry supports that entry's claim/,
    insufficient: /grant search hit alone leaves current status unverified/,
  },
];

for (const { heading, request, sufficient, insufficient } of cases) {
  test('root and leaf research contract can ' + request, () => {
    assert.ok(anchors.has(slugify(heading)), heading);
    const scope = research.split('\n## Gather and assess evidence\n')[1]?.split('\n## ')[0];
    const procedure = scope?.split('\n### ' + heading + '\n')[1]?.split('\n### ')[0];
    assert.ok(procedure, heading + ' is reachable inside the shared evidence section');
    assert.match(procedure, sufficient);
    assert.match(procedure, insufficient);
  });
}
