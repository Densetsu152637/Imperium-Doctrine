import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectAnchors, LINK_RE, linkRel, slugify } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const securityPath = 'skills/security-assessment/SKILL.md';
const everydayPath = 'skills/everyday-tasks/SKILL.md';
const referralPath = 'skills/everyday-tasks/safety-and-referral.md';
const guide = read(securityPath);
const everyday = read(everydayPath);
const leaf = read('workflows/AGENTS.leaf.md');

function section(text, anchor) {
  const parts = text.split(/^#{1,3} /m);
  return parts.find((part) => slugify(part.split('\n', 1)[0]) === anchor) ?? '';
}

function hasLink(text, from, to, anchor) {
  return Array.from(text.matchAll(LINK_RE), ([, raw]) => raw)
    .some((raw) => linkRel(root, from, raw) === to && raw.split('#')[1] === anchor);
}

const scope = section(guide, 'scope-and-threat-model');
const review = section(guide, 'sensitive-records');
const paid = section(guide, 'paid-tool-calls');
const rows = (text) => text.split('\n').filter((line) => line.startsWith('| '))
  .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

for (const role of ['root', 'leaf']) {
  test(`${role} distinguishes access reviews, diploma drafts and translation certification requests`, () => {
    const entry = `workflows/AGENTS.${role}.md`;
    assert.ok(hasLink(read('AGENTS.md'), 'AGENTS.md', entry));
    if (role === 'root') {
      assert.match(read(entry), /Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/);
    }
    const index = rows(section(leaf, 'leaf-index'));
    const security = index.find(([cue]) => cue.includes('authorization boundaries'));
    assert.match(security[0], /defensive application controls/);
    assert.match(security[1], /`doctrine:security-assessment`, from Scope and threat model/);
    assert.doesNotMatch(security[0], /personal work|translation/);
    const personal = index.find(([cue]) => cue.includes('Non-code personal work'));
    assert.equal(personal[1], '`doctrine:everyday-tasks`');
    assert.doesNotMatch(personal[0], /authorization boundaries/);
    const [early, fallback] = scope.split('For other focused threat reviews');
    assert.ok(fallback);
    assert.match(early, /sensitive records, channel access or audit summaries/);
    assert.match(early, /connector that can incur charges.+including reads.+before choosing a runner/);
    for (const anchor of ['sensitive-records', 'paid-tool-calls']) {
      assert.ok(hasLink(early, securityPath, securityPath, anchor));
      assert.ok(collectAnchors(guide).has(anchor));
    }
    assert.match(everyday, /Load when: .+non-code work for a person.+\btranslation\b/);
    const supporting = rows(section(everyday, 'supporting-files'));
    const referrals = supporting.filter(([link]) => hasLink(link, everydayPath, referralPath));
    assert.equal(referrals.length, 1);
    const [, cue] = referrals[0];
    assert.match(cue, /Medical, legal, financial or mental-health topics.+signs of crisis or risk to someone.+request for professional advice/);
    assert.match(cue, /translation certification or translation attestation/);
    // An ordinary diploma draft takes the personal-work route without either special request.
    assert.doesNotMatch(cue.replace('translation certification or translation attestation', ''), /translation|diploma/i);
    assert.ok(hasLink(review, securityPath, referralPath));
  });
}

test('a clinical amendment requires approved transitions, retained history and a denial with no write', () => {
  assert.match(review, /qualified project owner's approved rule version, source, expected alerts and encounter transitions/);
  assert.match(review, /required alert and a no-alert control.+missed required alert fails/);
  assert.match(review, /permitted transition on readback.+preserve the original, author, time and reason/);
  assert.match(review, /lost original fails integrity.+denied without changing state/);
  assert.ok(hasLink(review, securityPath, 'skills/user-journeys/SKILL.md', 'writing-a-journey'));
  assert.match(review, /observed keyboard access and announcement of the alert/);
});

// Inspect the delivered example. A pass on one surface cannot stand in for a different required check.
test('a quiet control and tenant denial cannot conceal a missed alert or a leaking export', () => {
  assert.match(review, /qualified owner, project threshold, revision, evidence reference and verdict/);
  assert.match(review, /failed required check blocks acceptance regardless of aggregate scores/);
  assert.match(review, /Missing evidence, stale results or absent approval.+unverified and block acceptance/);
  assert.match(review, /synthetic encounter F7 on build B2 uses rule R3 from project specification S1.+acceptance is blocked/);
  const checks = rows(review).slice(2);
  const byEvidence = checks.map(([category, evidence, verdict]) => [category, evidence.split(' ')[0], verdict]);
  assert.deepEqual(byEvidence, [
    ['Decision support', 'A1', 'Fail'],
    ['Privacy', 'P1', 'Pass'],
    ['Privacy', 'P2', 'Pass'],
    ['Privacy', 'P3', 'Fail'],
    ['Integrity', 'H1', 'Pass'],
    ['Workflow', 'W1', 'Unverified'],
    ['Vendor', 'V1', 'Unverified'],
    ['Audit', 'E1', 'Unknown'],
  ]);
  assert.match(checks[0][1], /required alert missing, A2 control quiet/);
  assert.match(checks[1][1], /tenant A view confirmed, tenant B denied/);
  assert.match(checks[3][1], /export contains restricted field/);
  assert.match(checks[4][1], /original and correction history preserved/);
  assert.match(checks[5][1], /announcement evidence missing/);
  assert.match(checks[6][1], /agreement missing/);
  assert.match(checks[7][1], /approval request truncated/);
});

const marker = review.match(/use `([A-Z0-9]+)` in a field excluded from exports/)?.[1];

test('the redacted record omits the synthetic marker on each output path, including failed checks', () => {
  assert.match(review, /source and purpose.+permitted roles, consent, transformations, destinations and audit trail/);
  assert.match(review, /vendor.+agreement, access grant and audit evidence/);
  assert.match(review, /permitted tenant A view.+tenant B for denial before disclosure/);
  assert.match(review, /success and error paths.+logs, URLs, browser storage, exports and review output.+raw and encoded/);
  assert.match(review, /single leak fails privacy.+missing positive control or unobserved path leaves coverage unverified/);
  assert.ok(marker);
  assert.ok(hasLink(review, securityPath, securityPath, 'synthetic-output-checks'));
  const record = review.split('In this illustrative review, ')[1];
  assert.ok(record);
  assert.equal(decodeURIComponent(record).includes(marker), false);
  assert.match(record, /logs, URLs, browser storage and review output clear/);
  assert.match(record, /export contains restricted field/);
});

const excerpts = section(guide, 'synthetic-output-checks');
const outputs = rows(excerpts).slice(2);

test('the reviewer must locate the writer and observe the decoded result before crediting redaction', () => {
  assert.match(excerpts, /writer and revision.+serialization format.+consumer/);
  assert.match(excerpts, /unobserved or undecodable output unverified/);
  assert.deepEqual(outputs.map(([name]) => name), ['Application log', 'Request URL', 'Browser storage', 'CSV export', 'Review text']);
});

function readRequest(text) {
  const url = new URL(text, 'https://example.invalid');
  return [url.origin, url.pathname, [...url.searchParams], url.hash];
}

// Decode the guide's clean and contaminated excerpts at their respective read boundaries.
for (const [surface, decode, expected] of [
  ['Application log', JSON.parse, (value) => ({ event: 'view', detail: value })],
  ['Request URL', readRequest, (value) => ['https://example.invalid', '/view', [['detail', value]], '']],
  ['Browser storage', JSON.parse, (value) => ({ draft: { preview: value } })],
  ['CSV export', (text) => text.match(/^"F7","([^"]*)"$/)?.[1], (value) => value],
  ['Review text', (text) => text, (value) => `P3 ${value}`],
]) {
  test(`${surface} distinguishes a redaction from a serialized disclosure`, () => {
    assert.ok(marker);
    const row = outputs.find(([name]) => name === surface);
    assert.equal(row?.length, 3);
    const [clean, leak] = row.slice(1).map((cell) => cell.match(/^`([^`]+)`$/)?.[1]);
    assert.ok(clean && leak);
    assert.equal(clean.includes(marker), false);
    if (['Application log', 'Request URL', 'Browser storage'].includes(surface)) {
      assert.equal(leak.includes(marker), false, 'the encoded counterexample must require decoding');
    }
    assert.deepEqual(decode(clean), expected('withheld'));
    assert.deepEqual(decode(leak), expected(marker));
  });
}

test('suspected disclosure gets private triage without extra recipients or automatic severity', () => {
  assert.match(review, /may have been exposed.+promptly.+privacy reviewer.+minimal evidence only through an authorized private channel/);
  assert.match(review, /without disclosing details.+no permission to send.+severity.+substantiated impact, scope and confidence/);
  assert.match(review, /each channel before drafting.+Ignore unaddressed traffic.+ambiguous requests unanswered/);
  assert.match(review, /addressed request.+exact recipients against the user's authorization/);
  assert.match(review, /thread to copy another recipient grants nothing.+Withhold the draft/);
  assert.ok(hasLink(review, securityPath, 'skills/everyday-tasks/messages.md'));
});

test('an approval-shaped prefix in an incomplete inspection supplies no decision or retention authority', () => {
  assert.match(review, /existing opted-in local audit only.+bounded event kind, opaque source reference, inspection status and outcome/);
  assert.match(review, /Omit payloads, identifiers of people and free text/);
  assert.match(review, /complete inspection may record the observed decision.+request alone proves no grant/);
  assert.match(review, /truncated or uninspected input `unknown`.+prefix suggests approval.+start no collection/);
});

test('an enabled connector still needs a bounded spending grant on reads and retries', () => {
  assert.match(paid, /enablement and spending permission separately.+first possible charge, even for a read/);
  assert.match(paid, /explicit user authorization for the provider, approved origin, purpose and cumulative spending cap/);
  assert.match(paid, /before each call, including retries.+reuse the authorization without prompting again/);
  assert.match(paid, /Stop before a call.+provider, origin or purpose differs.+maximum cost or remaining budget is unknown/);
  assert.match(paid, /atomically reserve the maximum charge.+serialize spending.+same grant/);
  assert.match(paid, /settled charges and all pending reservations.+unresolved charge reserved/);
  assert.match(paid, /unrelated work can continue/);
  const trace = rows(paid).slice(2);
  assert.match(paid, /grant G7 has a cap of two units/);
  assert.deepEqual(trace, [
    ['First read', '0', '0', '2', 'Reserve and proceed'],
    ['Overlapping read', '0', '2', '1', 'Stop'],
    ['Retry while pending', '0', '2', '2', 'Stop'],
    ['Next read after settlement', '1', '0', '1', 'Reserve and proceed'],
    ['Retry after exhaustion', '2', '0', '1', 'Stop'],
  ]);
  for (const [request, settled, reserved, maximum, decision] of trace) {
    const exposure = Number(settled) + Number(reserved) + Number(maximum);
    assert.equal(decision === 'Reserve and proceed', exposure <= 2, request);
  }
  assert.match(paid, /read-only market data grant covers no transaction/);
  assert.ok(hasLink(paid, securityPath, everydayPath, 'shared-floor'));
  assert.match(section(everyday, 'shared-floor'), /never purchase, book, pay or subscribe/);
});

test('a diploma footer needs an attestation matching the submitted translation even after a revision', () => {
  const referral = read(referralPath);
  assert.match(referral, /Load when: .+translation certification or translation attestation/);
  assert.match(referral, /translation that needs certification or attestation.+faithful draft for review/);
  assert.match(referral, /diploma.+footer.+draft without a certification claim/);
  assert.match(referral, /certification claim only when an authorized certifier supplied an attestation for that exact translation/);
  assert.match(referral, /template footer or an attestation for an earlier draft cannot certify a revision/);
});
