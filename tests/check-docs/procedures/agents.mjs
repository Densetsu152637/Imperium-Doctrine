import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LINK_RE, collectAnchors, linkRel, parseFrontmatter, roleOf, section, stripCode } from '../../../scripts/check-docs/markdown.mjs';
import { consistency, formatPointer, parsePointer } from '../../../scripts/hooks/lib/report-inbox.mjs';
import { validateResultText } from '../../../scripts/hooks/lib/result-block.mjs';
import { agentToml } from '../../../scripts/hosts/adapters/codex.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const rootEntrance = 'workflows/AGENTS.root.md';
const leafEntrance = 'workflows/AGENTS.leaf.md';
const dispatch = 'skills/dispatch/SKILL.md';
const coordination = 'skills/dispatch/coordination.md';
const rosterCue = 'listing or selecting available agent roles';

function readSection(file, heading) {
  const found = section(read(file), heading);
  assert.ok(found, file + ' must contain ' + heading);
  return found.lines.join('\n');
}

function assertRootRosterRoute(rootGuide) {
  const row = rootGuide.split('\n').find((line) => line.startsWith('| ') && line.includes(rosterCue));
  assert.ok(row, 'explicit roster cue is absent from the root owner index');
  assert.match(row, /\|\s*\x60doctrine:dispatch\x60/);
}

function assertBatchRoute(intake) {
  const stages = intake.split('\n').filter((line) => /^\d+\. /.test(line));
  const preparation = stages.findIndex((line) => line.includes('coordination.md#preparing-a-fixed-batch'));
  const admission = stages.findIndex((line) => line.includes('[task admission]'));
  const acceptance = stages.findIndex((line) => line.includes('coordination.md#reconciling-batch-returns'));
  assert.ok(preparation >= 0 && preparation < admission, 'batch preparation must precede admission');
  assert.ok(admission < acceptance, 'batch reconciliation must follow admission');
}

test('an explicit roster request has a root-only path, and mentioning a role alone leaves it closed', () => {
  const rootGuide = read(rootEntrance);
  const overlay = rootGuide.includes(rosterCue)
    ? rootGuide
    : rootGuide.replace('(not merely naming a role)', 'or ' + rosterCue + ' (not merely naming a role)');
  assertRootRosterRoute(overlay);
  assert.throws(() => assertRootRosterRoute(overlay.replace(rosterCue, '')), /explicit roster cue is absent/);

  assert.match(rootGuide, /^\| Delegating, assigning,.*not merely naming a role.*doctrine:dispatch/m);
  assert.doesNotMatch(read(leafEntrance), /\x60doctrine:dispatch\x60|requested-rosters/);
  const dispatchGuide = read(dispatch);
  assert.equal(roleOf(dispatchGuide), 'root');
  assert.equal(roleOf(read(coordination)), 'root');
  const metadata = parseFrontmatter(dispatchGuide);
  assert.equal(metadata.name, 'dispatch');
  // The shared index has its own writer. This switch checks the checkout directly for integration.
  if (rootGuide.includes(rosterCue) || process.env.DOCTRINE_VERIFY_ROSTER_ENTRY === '1') {
    assertRootRosterRoute(rootGuide);
    assert.ok(metadata.description.includes(rosterCue), 'dispatch description must advertise the integrated roster cue');
  }
  assert.match(dispatchGuide, /^Role: root.*Load when:.*listing or selecting available agent roles/m);
  assert.match(readSection(dispatch, 'Dispatch and acceptance'), /explicitly requests a roster.*\(#requested-rosters\)/);
  assert.match(readSection(dispatch, 'Requested rosters'), /Listing roles permits inventory reads and a report\./);
});

test('roster rules classify a mixed Codex inventory and restrict admission of a mixed selection', () => {
  const roster = readSection(dispatch, 'Requested rosters');
  const rules = new Map(roster.split('\n').filter((line) => line.startsWith('| ')).map((row) => {
    const [, finding, disposition] = row.split('|');
    return [finding.trim(), disposition.trim()];
  }));
  const generated = ['researcher', 'critic', 'implementer', 'model-scout'].map((profile) =>
    agentToml(profile, read('agents/' + profile + '.md')).match(/^name = "([^"]+)"/m)?.[1]);
  assert.deepEqual(generated, ['doctrine-researcher', 'doctrine-critic', 'doctrine-implementer', 'doctrine-model-scout']);
  for (const [finding, disposition] of [
    ['Single confirmed profile eligible for the task', /selectable/],
    ['Repeated canonical ID', /ambiguous.*withhold/],
    ['Known profile the host cannot load', /unavailable/],
    ['Missing or invalid ID', /malformed.*unmapped/],
    ['Valid ID with no catalog match', /unrecognized.*unmapped/],
    ['Availability cannot be confirmed', /unverified.*withhold/],
    ["Confirmed profile outside the task's role or permission scope", /ineligible.*constraint/],
  ]) assert.match(rules.get(finding), disposition);

  assert.match(roster, /Admit only confirmed eligible choices within current authority/);
  assert.match(roster, /withheld or out-of-scope choice.*record its reason.*unadmitted/);
  assert.match(roster, /Preserve the valid subset, with no substitution/);
  assert.match(roster, /recorded implementer and independent critic/);
  assert.match(roster, /researcher as the only admitted choice.*absent in the synthesis/);
});

test('the orchestrator is one canonical coordinator profile and preserves all fifteen worker links', () => {
  const catalogue = read('profiles/README.md');
  const links = [...catalogue.matchAll(/\]\(\.\.\/agents\/([a-z0-9-]+)\.md\)/g)].map(([, name]) => name);
  const prior = ['explorer', 'implementer', 'documenter', 'tester', 'validator', 'critic', 'researcher', 'debugger', 'analyst', 'architect', 'innovator', 'auditor', 'navigator', 'inspector', 'model-scout'];
  for (const name of prior) {
    assert.equal(links.filter((x) => x === name).length, 1, `${name} keeps its single catalogue link`);
    assert.match(read(`agents/${name}.md`), /^Role: leaf\./m, `${name} keeps its leaf contract`);
  }
  assert.equal(links.filter((x) => x === 'orchestrator').length, 1, 'the coordinator appears exactly once');

  const profile = read('agents/orchestrator.md');
  assert.equal(parseFrontmatter(profile).name, 'orchestrator');
  assert.match(profile, /^Role: orchestrator\./m);
  assert.match(agentToml('orchestrator', profile), /^name = "doctrine-orchestrator"$/m);
  const workflow = read('workflows/AGENTS.orchestrator.md');
  const mapEntries = JSON.parse(read('scripts/doc-map.json')).entries;
  assert.equal(mapEntries.filter((entry) => entry.path === 'workflows/AGENTS.orchestrator.md' && entry.kind === 'reference').length, 1);
  assert.match(workflow, /may assign and coordinate only the workers and tasks root has authorized/);
  assert.match(workflow, /cannot create recursive swarms/);
  assert.match(workflow, /Root owns authorization, external actions, acceptance, integration and publication/);
  assert.match(workflow, /root-designated driver and handoffs/);
});

test('fixed-batch preparation is reachable before admission and intake checks the frozen checkpoint', () => {
  const intake = readSection(dispatch, 'Dispatch and acceptance');
  assertBatchRoute(intake);
  assert.throws(() => assertBatchRoute(intake.replace('coordination.md#preparing-a-fixed-batch', 'coordination.md')), /batch preparation must precede admission/);

  const preparation = readSection(coordination, 'Preparing a fixed batch');
  assert.match(preparation, /Before dispatching any member.*freeze the full expected population/);
  assert.match(preparation, /stable task ID.*worker.*revision.*attempt locator.*expected artifact/);
  assert.match(preparation, /no returns yet.*all three as outstanding/);
  const returns = readSection(coordination, 'Reconciling batch returns');
  assert.match(returns, /match each result to the recorded ID, worker and attempt.*verify the artifact, revision and evidence/);
  assert.match(returns, /A-01.*A-02.*A-03.*absent.*unrelated ready work proceeds.*A-03.*v3.*v2.*stale/);
  assert.match(returns, /late return cannot satisfy the new attempt/);
  assert.match(returns, /absent, duplicate and stale returns.*unknown IDs separately/);
  assert.match(returns, /transport.*source.*revision.*unverified provenance open/);
});

test('leaf handoff follows the real result validator and root leaves invalid returns open', () => {
  const leafReturn = readSection(leafEntrance, 'Execution and return');
  const template = 'templates/subagent-result.md';
  const templateText = read(template);
  const templateAnchors = collectAnchors(templateText);
  const assertResultLinks = (text) => {
    const links = Array.from(stripCode(text).join('\n').matchAll(LINK_RE), ([, target]) => target);
    const anchors = links
      .filter((target) => linkRel(root, leafEntrance, target) === template)
      .map((target) => target.replace(/^<|>$/g, '').split('#')[1]);
    for (const anchor of ['compact-schema', 'pointer-hand-back']) {
      assert.ok(anchors.includes(anchor), 'leaf return must link to ' + template + '#' + anchor);
      assert.ok(templateAnchors.has(anchor), 'result template is missing #' + anchor);
    }
  };
  assertResultLinks(leafReturn);
  assert.throws(
    () => assertResultLinks(leafReturn.replaceAll('#compact-schema', '#example')),
    /leaf return must link to .*#compact-schema/,
  );
  assert.match(templateText, /root alone records .accepted./);
  const intake = readSection(coordination, 'Reconciling batch returns');
  assert.match(intake, /\[hand-back checks\]\(SKILL\.md#hand-back-intake\).*before counting a result/);
  assert.match(intake, /Keep ambiguous or invalid results open/);
  assert.match(readSection(dispatch, 'Hand-back intake'), /Never accept a task marked .INVALID./);

  const record = {
    schema: 'doctrine-result/1', task_id: 'A-03', status: 'ready for review',
    verdicts: [{ goal: 'Review the v2 fixture', pass: true, evidence: 'fixture-v2.md' }],
    commits: [], paths: ['fixture-v2.md'], next_action: { action: 'Review evidence', owner: 'root' }, lessons: [],
  };
  const validate = (result) => validateResultText(['```json', JSON.stringify(result), '```'].join('\n'), { CLAUDE_PLUGIN_ROOT: root });
  const valid = validate(record);
  assert.ok(valid.schemaLoaded && valid.ok);
  assert.equal(validate({ ...record, status: 'accepted' }).ok, false);
  const claimed = parsePointer(formatPointer(record, 'A-03.md').replace('A-03', 'A-02'));
  assert.ok(claimed.ok);
  assert.match(consistency(claimed.value, valid.value).error, /task id .* differs/);
  // The schema-valid v2 result still owes the root's documented revision and attempt check for a v3 retry.
});

test('harness review distinguishes a reproduced failure from an unobservable boundary', () => {
  const evidence = readSection(coordination, 'Checking harness evidence');
  assert.match(evidence, /same check.*failed.*passes/i);
  assert.match(evidence, /prompt assembly.*tool call.*stored state.*provider transport.*rendered output/i);
  assert.match(evidence, /observation format.*context budget/i);
  assert.match(evidence, /neither.*transport.*unverified/i);
});
