import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { section } from '../../../scripts/check-docs/markdown.mjs';

const repo = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8');
const skill = read('skills/everyday-tasks/SKILL.md');
const leaf = read('workflows/AGENTS.leaf.md');
const root = read('workflows/AGENTS.root.md');
const packet = section(skill, 'Business decision packets')?.lines.join('\n') ?? '';

test('personal and project decision packets link to one shared procedure from the business owner', () => {
  assert.match(root, /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
  assert.match(leaf, /^\| Non-code personal work; [^|\n]*\| .doctrine:everyday-tasks. \|$/m);
  // The node can run before the shared project route lands. Once that route
  // appears in the checkout, check its owner and non-code boundary as well.
  const commercialRoute = leaf.split('\n').find((line) => line.includes('partner communications'));
  if (commercialRoute) {
    assert.match(commercialRoute, /non-code business decisions, proposals, partner communications or commercial narratives/);
    assert.match(commercialRoute, /doctrine:everyday-tasks/);
  }
  assert.match(skill, /\[Business decision packets\]\(#business-decision-packets\).*personal or project work/);
  assert.match(packet, /Return a private decision brief/);
  assert.match(packet, /proposed obligations next to the approval or review still needed/);
});

test('near-miss project specifications or pure analysis stay with their own skills', () => {
  assert.match(skill, /Code, project documentation \(READMEs, ADRs, specs, implementation plans\), commit or PR text, and data analysis stay with/);
  assert.match(leaf, /^\| [^|\n]*Datasets[^|\n]*\| [^|\n]*doctrine:data-analysis/m);
  assert.match(leaf, /^\| [^|\n]*Docs, specs, reports[^|\n]*\| [^|\n]*doctrine:coding/m);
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
  ['Carrier and energy comparisons', /known charge is £230/, /omits its index basis, mark its exposure unresolved/],
  ['Billing, trade and freight cases', /suspected duplicate when all three IDs match/, /account mismatch keeps recovery pending/],
  ['Billing, trade and freight cases', /invoice confirms its line description/, /Missing composition leaves a proposed classification question/],
  ['Billing, trade and freight cases', /photo linked to the shipment support a damage review/, /Missing packaging evidence stays open/],
  ['Production, quality and returns', /feasible resequence preserves locked work/, /three changeover hours exceed capacity/],
  ['Production, quality and returns', /failed lot measurement supports escalation/, /missing recheck leaves corrective action effectiveness open/],
  ['Production, quality and returns', /unopened unit can enter a restock proposal/, /missing serial keeps warranty coverage open/],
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
