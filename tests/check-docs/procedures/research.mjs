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

test('ordinary literature reviews report material search methods within the existing retention scope', () => {
  const methods = research.split('\n## Research methods\n')[1]?.split('\n## ')[0];
  const scope = research.split('\n## Scope and documentation\n')[1]?.split('\n## ')[0];
  assert.match(methods, /ordinary literature review, report the sources searched, exact queries, filters and material coverage limits/);
  assert.match(methods, /\[documentation scope\]\(#scope-and-documentation\) for retention/);
  assert.match(scope, /Mandatory persistent .*evidence ledgers.*apply only to paper-related research/);
  assert.match(scope, /retain only task-required evidence, and create repository research documents only when requested/);
});

function researchProcedure(heading) {
  const scope = research.split('\n## Gather and assess evidence\n')[1]?.split('\n## ')[0];
  const procedure = scope?.split('\n### ' + heading + '\n')[1]?.split('\n### ')[0];
  assert.ok(procedure, heading + ' is reachable inside the shared evidence section');
  return procedure;
}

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
    sufficient: /With both scores normalized, the total is 80%/,
    insufficient: /marketing claim leaves setup unverified and widens the total to 60%–100%, crossing the 75% adoption threshold/,
  },
  {
    heading: 'Competitive and market diligence',
    request: 'classify a direct provider, a partial substitute, and a benchmark-only utility',
    sufficient: /Direct competitors serve the same buyer and job.*manual export tool is a partial substitute/s,
    insufficient: /CSV utility's throughput informs a benchmark when measured under comparable conditions and stays outside the shortlist as benchmark-only/,
  },
  {
    heading: 'Competitive and market diligence',
    request: 'size export volume without evaluating competitors',
    sufficient: /For a sizing-only request, estimate annual export volume from the eligible sites and exports per site and reconcile it with the aggregate volume/,
    insufficient: /The sizing deliverable has no competitor tiers, scores or adoption gates/,
  },
  {
    heading: 'Competitive and market diligence',
    request: 'compare setup observations on the same measurement basis',
    sufficient: /compare only commensurate populations, units, denominators and test conditions/i,
    insufficient: /times one deployment across five sites.*times each site separately.*Keep the candidate's setup score unverified until a like-for-like benchmark is available/,
  },
  {
    heading: 'Public artifact verification',
    request: 'assess whether a closure was renewed from independent evidence',
    sufficient: /Independently authored contemporaneous council minutes naming the same street and phase and recording an extension past the original end date support the renewal decision/,
    insufficient: /Two dated reposts of that same notice can establish its wording but count as one source and leave a renewal unverified/,
  },
  {
    heading: 'Public artifact verification',
    request: 'limit the verdict to the action supported by the record',
    sufficient: /Scope each verdict to the claim the evidence supports, such as wording, approval or execution/,
    insufficient: /The minutes do not establish that the closure took place/,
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
    sufficient: /Merge a preprint and its publisher-linked journal version as one study and record the version used in synthesis/,
    insufficient: /Exclude a full text whose population fails the frozen criteria and record why/,
  },
  {
    heading: 'Literature search and appraisal',
    request: 'preserve distinct studies with matching titles and years',
    sufficient: /Merge only when a consistent persistent identifier or corroborating bibliographic details establish the same study or a version relationship/,
    insufficient: /Two records with the same normalized title and year but distinct registrations and unrelated cohorts remain distinct.*An identifier shared by conflicting records does not resolve the match/s,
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
    const procedure = researchProcedure(heading);
    assert.match(procedure, sufficient);
    assert.match(procedure, insufficient);
  });
}

test('documented examples normalize mixed-scale scores and expose a threshold-crossing range', () => {
  const procedure = researchProcedure('Competitive and market diligence');
  assert.match(procedure, /When a scored comparison is requested or needed for the decision/);
  assert.match(procedure, /\(score − scale minimum\) \/ \(scale maximum − scale minimum\)/);
  assert.match(procedure, /\[data analysis\]\(\.\.\/data-analysis\/SKILL.md#analysis\) for sensitivity/);
  const exportScores = /earns (2) on a (0)–(2) export scale at (60)% weight/.exec(procedure);
  const setupScores = /earns (2\.5) on that (0)–(5) scale at (40)% weight/.exec(procedure);
  assert.ok(exportScores && setupScores, 'both scale endpoints, scores and weights are documented');
  const contribution = ([score, minimum, maximum, weight]) => weight * (score - minimum) / (maximum - minimum);
  const exportContribution = contribution(exportScores.slice(1).map(Number));
  const setupContribution = contribution(setupScores.slice(1).map(Number));
  assert.equal(exportContribution + setupContribution, 80);
  assert.notEqual((60 * 2 + 40 * 2.5) / 5, 80, 'a shared denominator misstates the mixed-scale example');
  assert.ok(exportContribution < 75 && exportContribution + 40 > 75);
});
