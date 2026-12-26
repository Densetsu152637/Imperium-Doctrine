import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { section } from '../../../scripts/check-docs/markdown.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8');
const skill = read('skills/everyday-tasks/SKILL.md');
// The integrated suite reads its own checkout. Before ROUTES lands, a local
// run can point to the separate checkout for the reviewed routing revision.
const workflowDirectory = process.env.DOCTRINE_BUSINESS_ROUTE_CHECKOUT
  ? join(process.env.DOCTRINE_BUSINESS_ROUTE_CHECKOUT, 'workflows')
  : fileURLToPath(new URL('workflows/', repo));
const leaf = readFileSync(join(workflowDirectory, 'AGENTS.leaf.md'), 'utf8');
const root = readFileSync(join(workflowDirectory, 'AGENTS.root.md'), 'utf8');
const packet = section(skill, 'Business decision packets')?.lines.join('\n') ?? '';

const commerceTrigger = 'non-code business decisions, proposals, partner communications or commercial narratives';
const sharedLeafIndex = /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/;

const leafRoute = (guide, trigger) => guide.split(/\r?\n/)
  .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
  .find(([text]) => text?.split(';').map((part) => part.trim()).includes(trigger))?.[1];

const rootRoute = (guide, leafGuide, trigger) => sharedLeafIndex.test(guide) ? leafRoute(leafGuide, trigger) : undefined;

test('root and leaf route personal and project decision packets to the shared business procedure', () => {
  const expected = '`doctrine:everyday-tasks`';
  assert.equal(leafRoute(leaf, 'Non-code personal work'), expected);
  assert.equal(rootRoute(root, leaf, 'Non-code personal work'), expected);
  assert.equal(leafRoute(leaf, commerceTrigger), expected);
  assert.equal(rootRoute(root, leaf, commerceTrigger), expected);
  assert.match(skill, /\[Business decision packets\]\(#business-decision-packets\).*personal or project work/);
  assert.match(packet, /Return a private decision brief/);
  assert.match(packet, /proposed obligations next to the approval or review still needed/);
});

test('a removed commercial trigger, changed owner or missing root index link fails the ingress contract', () => {
  assert.equal(leafRoute(leaf.replace('; ' + commerceTrigger, ''), commerceTrigger), undefined);
  const wrongOwner = leaf.replace('`doctrine:everyday-tasks`', '`doctrine:research`');
  assert.equal(rootRoute(root, wrongOwner, commerceTrigger), '`doctrine:research`');
  assert.equal(rootRoute(root.replace(sharedLeafIndex, ''), leaf, commerceTrigger), undefined);
});

test('root and leaf route near-miss specifications and datasets to their existing owners', () => {
  const analysisTrigger = 'Datasets, statistical claims, numerical analysis';
  const specsTrigger = 'Docs, specs, reports, doc review, generated references or reuse provenance';
  const analysisOwner = '`doctrine:data-analysis`';
  const docsOwner = '[writing](../skills/coding/writing.md)';
  assert.equal(leafRoute(leaf, analysisTrigger), analysisOwner);
  assert.equal(rootRoute(root, leaf, analysisTrigger), analysisOwner);
  assert.equal(leafRoute(leaf, specsTrigger), docsOwner);
  assert.equal(rootRoute(root, leaf, specsTrigger), docsOwner);
  assert.match(skill, /Code, project documentation \(READMEs, ADRs, specs, implementation plans\), commit or PR text, and data analysis stay with/);
  assert.match(section(skill, 'Shared floor')?.lines.join('\n') ?? '', /Draft, don't send/);
});

// These traces assert the published examples and their decision outcomes.
// They do not model assistant behavior or call external services.
const cases = [
  ['Metrics and sponsorship', /120 downloads and leaves adoption unmeasured/, /96% across those runs/],
  ['Metrics and sponsorship', /draft a reply from supported figures/, /quarterly event benefit pending with its delivery owner/],
  ['Inbox and calendar triage', /exact ticket thread with a Friday due date to its reply owner/, /missing thread ID in review/],
  ['Inbox and calendar triage', /overlap at 14:00 UTC, flag both event IDs/, /record a proposed change, owner and deadline/],
  ['Inbox and calendar triage', /compare the supplied sent record with the exact account/, /delivery status open when the record is absent or differs/],
  ['Investor materials and prospect review', /June actual only when reconciled/, /July forecast, flag the deck value for correction/],
  ['Investor materials and prospect review', /approved introduction can support a warm-intro draft/, /undated rumor cannot justify prioritization/],
  ['Investor materials and prospect review', /lead with the specific ask/, /update cadence for review/],
  ['Carrier and energy comparisons', /£440 before accessorials/, /without a fuel term remains incomplete/],
  ['Carrier and energy comparisons', /approved lanes or volume, effective date and approval reference/, /Leave renewals pending until the decision is supplied/],
  ['Carrier and energy comparisons', /known charge is £230/, /omits its index basis, mark its exposure unresolved/],
  ['Billing, trade and freight cases', /suspected duplicate when all three IDs match/, /account mismatch keeps recovery pending/],
  ['Billing, trade and freight cases', /date and passage of the supplied reference/, /missing material declaration leaves the classification question open/],
  ['Billing, trade and freight cases', /documents on hand with the supplied checklist/, /flag required documents that are missing/],
  ['Billing, trade and freight cases', /linked receipt and photo support damage review/, /missing packaging evidence stays open/],
  ['Billing, trade and freight cases', /deadline tomorrow inside a two-day escalation window warrants escalation/, /Route filing and settlement decisions to their respective authorized operators/],
  ['Billing, trade and freight cases', /3 of 40 comparable June deliveries as late/, /promised times are missing, leave the rate unresolved/],
  ['Production, quality and returns', /feasible resequence preserves locked work/, /three changeover hours exceed capacity/],
  ['Production, quality and returns', /verified failed lot measurement triggers immediate escalation/, /missing recheck leaves corrective action effectiveness open/],
  ['Production, quality and returns', /Escalate verified evidence of an affected lot immediately to the responsible operator/, /Only authorized people or already approved safety systems may implement holds/],
  ['Production, quality and returns', /unopened unit can enter a restock proposal/, /missing serial keeps warranty coverage open/],
  ['Production, quality and returns', /issuance of a return authorization or label to the returns operator with existing issuance authority/, /Keep both pending when issuance authority is absent/],
];

cases.forEach(([heading, supported, pending], index) => {
  test(heading + ' trace ' + (index + 1) + ' records supported and unresolved outcomes', () => {
    const workflow = section(packet, heading)?.lines.join('\n') ?? '';
    assert.match(workflow, supported);
    assert.match(workflow, pending);
  });
});

test('packet links reach existing messaging, analysis, research and specialist owners', () => {
  const workflowPath = 'skills/everyday-tasks/SKILL.md';
  const links = [...packet.matchAll(/\[[^\]]+\]\(([^)#]+)(?:#([^)]+))?\)/g)];
  const destinations = links.map(([, path, anchor]) => {
    const target = new URL(path, new URL(workflowPath, repo));
    const contents = readFileSync(target, 'utf8');
    if (anchor) {
      const headings = contents.match(/^#{1,6} .+/gm) ?? [];
      assert.ok(headings.some((heading) => heading.slice(heading.indexOf(' ') + 1).toLowerCase().replaceAll(' ', '-') === anchor), anchor);
    }
    return target.href.replace(repo.href, '');
  });
  assert.ok(destinations.includes('skills/everyday-tasks/messages.md'));
  assert.ok(destinations.includes('skills/everyday-tasks/safety-and-referral.md'));
  assert.ok(destinations.includes('skills/data-analysis/SKILL.md'));
  assert.ok(destinations.includes('skills/research/SKILL.md'));
});

const documented = (heading) => section(packet, heading)?.lines.join('\n') ?? '';
const tableRows = (text) => text.split('\n').filter((line) => line.startsWith('| ')).slice(2)
  .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

const assertCampaignRow = ([asset, copy, calendar]) => {
  assert.match(copy, /exports? (?:(?:your )?board summar(?:y|ies)|its summary) as (?:a )?PDFs?/i, asset);
  assert.doesNotMatch(copy, /50% faster/i, asset);
  assert.match(calendar, /launch/i, asset);
};

test('the campaign pack has four draft assets and a proposed calendar with grounded copy', () => {
  const rows = tableRows(documented('Full pack'));
  assert.deepEqual(rows.map(([asset]) => asset), ['Landing', 'Email 1', 'Email 2', 'Social']);
  rows.forEach(assertCampaignRow);
  assert.match(documented('Campaign example'), /12 June release check/);
  assert.match(documented('Campaign drafts and review'), /Keep calendar times as proposals/);
});

const assertReviewFindings = (excerpts, findings) => {
  const unsupported = excerpts.filter(([, excerpt]) => /50% faster/i.test(excerpt));
  const expected = unsupported.map(([channel]) =>
    '- ' + channel + ' uses “50% faster” without a benchmark. Remove the claim until measured.');
  assert.deepEqual(findings, expected);
};

test('one landing draft and findings-only review stay within their selected output modes', () => {
  const bodyLines = (heading) => section(packet, heading)?.lines.slice(1).map((line) => line.trim()).filter(Boolean) ?? [];
  const [landing] = tableRows(documented('Full pack'));
  assert.deepEqual(bodyLines('Single asset'), [landing?.[1]]);
  const excerpts = tableRows(documented('Supplied review excerpts'));
  assert.deepEqual(excerpts.map(([channel]) => channel), ['Email 1', 'Email 2', 'Social']);
  assert.doesNotMatch(excerpts[1]?.[1] ?? '', /50% faster/i);
  const findings = bodyLines('Findings only');
  assertReviewFindings(excerpts, findings);
  assert.doesNotMatch(documented('Findings only'), /Export your|Launch day|Subject:/i);

  const differentSocialExcerpt = excerpts.with(2, ['Social', 'Weekly Board exports PDF summaries.']);
  assert.throws(() => assertReviewFindings(differentSocialExcerpt, findings), { code: 'ERR_ASSERTION' });
});

const assertIntroduction = (firstEvidence, secondEvidence, copy) => {
  const topicFrom = (evidence) => evidence.replace(/^\d+ June /, '');
  const firstTopic = topicFrom(firstEvidence);
  const secondTopic = topicFrom(secondEvidence);
  assert.equal(copy, 'The ' + firstTopic + ' and the ' + secondTopic + ' offer a starting point. Would you like to connect?');
};

test('contact reconciliation retains six supplied IDs and two consented draft pairs', () => {
  const example = documented('Contact reconciliation example');
  const rows = tableRows(example);
  assert.deepEqual(rows.map(([id]) => id), ['C01', 'C02', 'C03', 'C04', 'C05', 'C06']);
  assert.deepEqual(rows.map((row) => row[4]), [
    'Keep', 'Keep', 'Add', 'Review duplicate', 'Review missing relationship', 'Add',
  ]);
  assert.equal(rows[0]?.[1], rows[3]?.[1], 'the reviewed duplicate shares a supplied identity key');
  assert.match(rows[4]?.[3] ?? '', /relationship evidence missing/i);
  const drafts = [...example.matchAll(/^- Draft (P\d) for (C\d{2}) and (C\d{2})\. “([^”]+)”$/gm)];
  assert.equal(drafts.length, 2);
  drafts.forEach(([, pair, first, second, copy]) => {
    const firstContact = rows.find(([id]) => id === first);
    const secondContact = rows.find(([id]) => id === second);
    assert.match(firstContact?.[3] ?? '', new RegExp('opt-in ' + pair + ' with ' + second));
    assert.match(secondContact?.[3] ?? '', new RegExp('opt-in ' + pair + ' with ' + first));
    assert.doesNotMatch(first + second, /C04|C05/);
    assertIntroduction(firstContact?.[2] ?? '', secondContact?.[2] ?? '', copy);
    assert.throws(() => assertIntroduction(
      firstContact?.[2] ?? '', secondContact?.[2] ?? '', 'You both work on documenting team decisions.',
    ), { code: 'ERR_ASSERTION' });
  });
  assert.match(documented('Contact inventory reconciliation'), /requested pair with recorded opt-in from both parties/);
});

test('an unsupported speed claim added to any draft fails the campaign copy check', () => {
  tableRows(documented('Full pack')).forEach(([asset, copy, calendar]) => {
    assert.throws(() => assertCampaignRow([asset, copy + ' 50% faster.', calendar]), { code: 'ERR_ASSERTION' });
  });
});
