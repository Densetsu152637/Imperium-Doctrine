import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectAnchors, LINK_RE, linkRel, roleOf, section } from '../../../scripts/check-docs/markdown.mjs';
import { compareRoutes, startupRoutes } from '../routes.mjs';
import { handle } from '../../../scripts/hooks/lesson-capture.mjs';
import { makeTmp, REPO_ROOT, reportWith, rmTmp, SCHEMA_FIXTURE, validResult } from '../../hooks/helpers.mjs';

const guide = 'learning/README.md';
const docs = (file) => readFileSync(join(REPO_ROOT, file), 'utf8');
const part = (file, heading) => {
  const found = section(docs(file), heading);
  assert.ok(found, `${file} has no ${heading} section`);
  return found.lines.join('\n');
};

function assertRoute(from, passage, to, anchor) {
  const link = [...passage.matchAll(LINK_RE)].find(([, target]) =>
    linkRel(REPO_ROOT, from, target) === to && target.split('#')[1] === anchor);
  assert.ok(link, `${from} does not link to ${to}#${anchor}`);
  assert.ok(collectAnchors(docs(to)).has(anchor), `${to} has no ${anchor} anchor`);
}

test('root can reach private lesson operations from both existing learning routes', () => {
  const entrance = 'workflows/AGENTS.root.md';
  const review = 'skills/review-gates/SKILL.md';
  assertRoute(entrance, part(entrance, 'Owner index'), guide, 'using-lessons');
  assertRoute(review, part(review, 'Learning'), guide, 'maintaining-lessons');

  const use = part(guide, 'Using lessons');
  assertRoute(guide, use, guide, 'review-supplied-corrections');
  assertRoute(guide, use, guide, 'distill-supplied-rules');
  assertRoute(guide, use, guide, 'review-status-and-pending-age');
  assertRoute(guide, use, guide, 'preview-a-lesson-bundle');
  assertRoute(guide, use, guide, 'review-stale-guidance');
  assertRoute(guide, use, guide, 'export-approved-lessons');
  assert.equal(roleOf(docs(guide)), 'root');
});

test('fresh root startup keeps lesson and standalone checkpoint cues with their existing owners', () => {
  const shared = 'AGENTS.md';
  const root = 'workflows/AGENTS.root.md';
  const expected = JSON.parse(docs('tests/startup-routes.json'));
  const current = startupRoutes(docs);
  const lesson = current.find(({ file, key }) => file === root && key.startsWith('lesson lookup or maintenance;'));
  const checkpoint = current.find(({ file, key }) => file === root && key.includes('standalone checkpoint comparison'));
  assertRoute(shared, part(shared, 'Scope and policy ownership'), root, 'owner-index');
  assert.ok(lesson);
  assert.ok(checkpoint);
  assert.deepEqual(lesson.routes, ['learning/README.md#using-lessons', 'learning/failure-catalog.md#index']);
  assert.deepEqual(checkpoint.routes, [
    'doctrine:recovery#checkpoint evidence',
    'doctrine:recovery#context recovery',
    'doctrine:recovery#installed context overhead',
  ]);
  assert.ok(collectAnchors(docs('skills/recovery/SKILL.md')).has('context-recovery'));
  const ownerIndex = part(root, 'Owner index');
  assert.match(ownerIndex, /standalone checkpoint comparison or approved estimate of installed context overhead[^\n]*Checkpoint evidence[^\n]*Installed context overhead/);
  const metrics = current.find(({ file, key }) => file === root && key.startsWith('metrics and numeric budgets'));
  assert.ok(metrics?.routes.includes('skills/dispatch/usage.md'));
  assert.ok(!metrics?.routes.includes('doctrine:recovery#context recovery'));

  const persistent = current.find(({ file, key }) => file === root && key.startsWith('acting on a recalled memory;'));
  assert.deepEqual(persistent?.routes, ['doctrine:recovery#persistent memory']);
  const nontrivial = current.find(({ file, key }) => file === root && key.startsWith('before closing non-trivial implementation work,'));
  assert.deepEqual(nontrivial?.routes, ['doctrine:review-gates']);

  const controls = [
    ...lesson.key.split('; ').map((cue) => [lesson, cue]),
    [checkpoint, 'standalone checkpoint comparison'],
    [checkpoint, 'approved estimate of installed context overhead'],
  ];
  for (const [entry, cue] of controls) {
    const edited = docs(root).replace(new RegExp(cue, 'i'), '');
    const differences = compareRoutes(expected, startupRoutes((file) => file === root ? edited : docs(file)));
    assert.ok(differences.some((line) => line.startsWith('missing:') && line.includes(entry.key)), cue);
  }
});

test('distillation counts supplied occurrences and uses a separately authorized owner section for canonical conclusions', () => {
  const rules = part(guide, 'Distill supplied rules');
  assert.match(rules, /Count occurrences only in the supplied corpus at its supplied revisions/);
  assert.match(rules, /Cite each path, revision and heading/);
  assert.match(rules, /mirror, quotation or generated copy points back to one occurrence/);
  assert.match(rules, /narrow example supports only its own setting/);
  assert.match(rules, /use only a supplied owner section separately authorized for comparison/);
  assert.match(rules, /The reference adds no occurrence/);
  assert.match(rules, /With evidence, mark equivalence as duplicate, divergence as conflict, or a corroborated gap as candidate/);
  assert.match(rules, /name the proposed owner|Name the proposed owner/);
  assert.match(rules, /leave the documents untouched/);
});

test('distillation holds canonical classifications when the supplied reference is unavailable or outside scope', () => {
  const rules = part(guide, 'Distill supplied rules');
  assert.match(rules, /If the owner section is unavailable or outside scope, mark the comparison unknown and hold classification/);
  assert.match(rules, /rule capture[^\n]*only with separate authorization/);
});


test('correction review requires supplied scope and corroboration before sending a private proposal', () => {
  const procedure = part(guide, 'Review supplied corrections');
  assert.match(procedure, /within the supplied ranges and purpose/);
  assert.match(procedure, /Put the permitted source ranges, relevant repository and revision, the steps below, and whether capture is authorized in the private brief/);
  assert.match(procedure, /duplicated excerpts[^.]*do not corroborate/);
  assert.match(procedure, /repository scope and revision[^.]*redacted source labels and turn ranges/);
  assert.match(procedure, /cannot verify the scope or evidence[^.]*hold the proposal/);
  assert.match(procedure, /draft privately to root with the requested owner decision/);
  assert.match(procedure, /review-only request, keep the result out of the captured lesson fields/);
});

test('leaf routes declared candidates through the existing capture hook and can return a review without storing it', (t) => {
  const entrance = 'workflows/AGENTS.leaf.md';
  const template = 'templates/subagent-result.md';
  assertRoute(entrance, part(entrance, 'Execution and return'), template, 'compact-schema');
  assertRoute(guide, part(guide, 'Review supplied corrections'), template, 'compact-schema');

  const tmp = makeTmp('doctrine-learn-test-');
  t.after(() => rmTmp(tmp));
  const env = { CLAUDE_PLUGIN_DATA: tmp, DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE };
  const candidates = join(tmp, 'lesson-candidates.jsonl');
  const handback = {
    hook_event_name: 'PostToolUse',
    tool_name: 'SubagentHandback',
    agent_id: 'fixture-leaf',
    cwd: 'example/reporting',
  };

  const draft = validResult();
  handle({ ...handback, tool_input: { message: reportWith(draft, 'Private preview for root.') } }, env);
  assert.equal(existsSync(candidates), false);

  const lesson = {
    trigger: 'Preparing a report after refreshing the input',
    lesson: 'Check the exact input revision before calling the report final.',
    evidence: 'Excerpt A turns 7–9 and 14–16 at revision abc1234',
  };
  const declared = reportWith(validResult({ lessons: [lesson] }));
  handle({ ...handback, tool_input: { message: declared } }, env);
  const lines = readFileSync(candidates, 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.task_id, draft.task_id);
  assert.deepEqual({ trigger: record.trigger, lesson: record.lesson, evidence: record.evidence }, lesson);
});

test('status keeps unverified scope and old candidates visible while respecting supersession', () => {
  const status = part(guide, 'Review status and pending age');
  assert.match(status, /evidenced repository, explicitly verified cross-project applicability, or unknown scope/);
  assert.match(status, /A working directory alone does not establish applicability/);
  assert.match(status, /old entries stay pending until reviewed/);
  assert.match(status, /superseded correction names its replacement/);
  assert.match(status, /replacement is absent[^.]*hold the correction for review/);
  assert.match(status, /private read-only summary/);
});

test('bundle preview checks scope before admitting additions and separates duplicates from conflicts', () => {
  const preview = part(guide, 'Preview a lesson bundle');
  assertRoute(guide, preview, guide, 'export-approved-lessons');
  assert.match(preview, /validate the version, required fields and unique IDs/);
  assert.match(preview, /a duplicate for the same ID with matching content, scope and provenance/);
  assert.match(preview, /a conflict for the same ID with a difference/);
  assert.match(preview, /Hold entries with unverifiable provenance, private material or scope mismatch/);
  assert.match(preview, /repeated ID within the file blocks the preview/);
  assert.match(preview, /Preview alone makes no writes/);
  assertRoute(guide, preview, guide, 'record-an-authorized-addition');
  assert.match(preview, /including pending and closed imports/);
});

test('approved additions preserve the complete entry and distinguish local authorization from sender provenance', () => {
  const record = part(guide, 'Record an authorized addition');
  assert.match(record, /`lesson-imports\.v1\.json` beside the host's private candidate file/);
  const envelope = record.match(/`(\{"version":.*?\})`/)?.[1];
  assert.ok(envelope, 'missing the documented private import envelope');
  assert.deepEqual(JSON.parse(envelope), { version: 1, candidates: [] });
  assert.match(record, /complete validated bundle entry[^.]*sender provenance/);
  assert.match(record, /`authorization` is the sanitized locator of the local decision covering the ID and destination/);
  assert.match(record, /`status` is `pending` or `closed`. Both are inactive/);
  assert.match(record, /changed destination[^.]*blocks the addition/);
  assert.match(record, /Reopen the saved file and confirm the complete entry and local approval/);
  assert.match(record, /closed entries so the next preview cannot mistake their IDs for new additions/);
});

test('stale guidance is withdrawn before a successor can qualify', () => {
  const review = part(guide, 'Review stale guidance');
  assert.match(review, /stop using it and withhold it from export/);
  assert.match(review, /mark the entry `candidate` in both the index and detail/);
  assert.match(review, /After verifying a replacement at the identified revision/);
  assert.match(review, /old entry `superseded` in the index and detail/);
  assert.match(review, /replacement lacks passing evidence[^.]*withhold the replacement too/);
});

test('export carries versioned provenance and holds records with an unsafe provenance or destination', () => {
  const exportSection = part(guide, 'Export approved lessons');
  assert.match(exportSection, /explicitly requested[^.]*approved, currently verified catalog entries/);
  assert.match(exportSection, /Exclude pending and superseded entries/);
  const envelope = exportSection.match(/`(\{"version":.*?\})`/)?.[1];
  assert.ok(envelope, 'missing the documented JSON envelope');
  assert.deepEqual(JSON.parse(envelope), { version: 1, entries: [] });
  assert.match(exportSection, /`provenance` \(an object with `source`, `revision` and `decision`/);
  assert.match(exportSection, /If necessary provenance cannot be represented safely, omit that entry/);
  assert.match(exportSection, /outside the requested private scope requires a different destination before writing/);
});
