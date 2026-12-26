import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectAnchors, parseFrontmatter, section } from '../../../scripts/check-docs/markdown.mjs';
import { run } from '../../../scripts/plan.mjs';
import { nodeFile } from '../../../scripts/plan/store.mjs';

const readRepo = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const architecture = readRepo('skills/architecture/SKILL.md');
const leafIndex = section(readRepo('workflows/AGENTS.leaf.md'), 'Leaf index')?.lines.join('\n') ?? '';
const designRoute = /^\|\s*[^|\n]*\bdesign decisions\b[^|\n]*\|\s*`doctrine:architecture`\s*\|\s*$/m;

test('the two role entrances share architecture for consequential product design decisions', () => {
  const root = readRepo('workflows/AGENTS.root.md');
  assert.match(root, /^Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.match(leafIndex, designRoute);
  assert.match(leafIndex, /^\|\s*Non-code personal work\b[^|\n]*\|\s*`doctrine:everyday-tasks`\s*\|\s*$/m);
  assert.equal(parseFrontmatter(architecture)?.name, 'architecture');
  assert.match(architecture, /Role: shared\..*Load when:.*product design decision/);
  assert.ok(collectAnchors(architecture).has('product-evidence-and-scope'));
});

test('the architecture route check rejects retargeted design decisions and an unrelated architecture row', () => {
  const wrongOwner = leafIndex.replace(designRoute, '| Design decisions | `doctrine:research` |');
  assert.notEqual(wrongOwner, leafIndex);
  assert.doesNotMatch(wrongOwner + '\n| Existing interface inventory | `doctrine:architecture` |', designRoute);
});

const procedures = [
  [
    'Product evidence and scope',
    'product design: evaluate an expense pilot without counting speculative savings',
    /six observed monthly close sessions.*four of five representative users.*within two minutes/,
    /30% time saving with no timed observations as unverified.*If consent for the trial is missing, leave the comparison open and continue the desk review/,
  ],
  [
    'Product evidence and scope',
    'requested design rubric: surface a failed user journey despite high visual marks',
    /Entry clarity earns 2 when the user enters the amount unaided, 1 with a hint, and 0 when they cannot proceed/,
    /receipt cannot be recovered after restart.*fails even when the design scores 2 on both criteria/,
  ],
  [
    'Product evidence and scope',
    'brand interview: resume with sourced answers and unresolved stakeholder views',
    /keep the last answered topic, the evidence source for each claim, the next unanswered question, and any stakeholder disagreement/i,
    /return unresolved claims to the decision owner.*pause only the affected choice/,
  ],
  [
    'Retrospective and change impact',
    'historical intent and consumer coverage: distinguish claims from observed results',
    /Reconcile the map with the final diff and verification results/,
    /replay fixture produces two records.*receipt format diff that also touches the monthly export requires evidence from the exporter even when API contract tests pass/s,
  ],
  [
    'Ports and adapters',
    'SQLite adapter choice: retain the previous adapter when receipt scope regresses',
    /composition root.*same contract checks against the old and new adapters/,
    /returns another workspace's receipt fails the contract.*Keep the previous adapter active until the scope check passes/,
  ],
  [
    'Decision records and dissent',
    'decision record: preserve the open meaning of a term across supersession',
    /strongest disagreement.*observation that could resolve it.*status and supersession in both directions/,
    /Leave a gate that depends on the disputed term open until its meaning is settled/,
  ],
  [
    'First persistent slice',
    'greenfield: reopen the same store and reject a scaffold that loses the receipt',
    /npm run dev.*fresh local database.*R-001 with amount 12\.34.*restart the app on the same database.*R-001 once with the same amount/,
    /rejected amount must leave the persisted count unchanged.*loses it after restart fails the first-slice check.*Stop later slices that depend on persistence/,
  ],
  [
    'Revision-bound plan feedback',
    'review annotation: return a pending record and reject a stale revision',
    /guard the render and every supporting read with .*--if-revision.*canonical plan.*batch ID.*exact revision.*reviewed snapshot/s,
    /On reopening r18, mark the r17 batch stale and leave it unapplied.*current revision or anchor cannot be verified, leave the annotation unresolved.*Preserve the plan and rendered artifact bytes/,
  ],
];

for (const [heading, request, sufficient, insufficient] of procedures) {
  test('planning procedure covers ' + request, () => {
    const procedure = architecture.split('\n### ' + heading + '\n')[1]?.split(/\n#{2,3} /)[0];
    assert.ok(procedure, heading);
    assert.match(procedure, sufficient);
    assert.match(procedure, insufficient);
  });
}

function planFixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'doctrine-plan-procedure-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const directory = join(temp, 'plan');
  const invoke = (artifact, ...args) => run([...args, '--plan', artifact], { cwd: temp, env: {} });
  const plan = (...args) => {
    const result = invoke(directory, ...args);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.code ?? 0, 0, result.value);
    return result.value.trim();
  };
  plan('init', '--title', 'Receipt design');
  plan('add', 'STORE', '--title', 'Prepare storage', '--kind', 'pr', '--size', 'minor-set', '--group', 'next');
  plan('add', 'MIGRATE', '--title', 'Migration', '--kind', 'pr', '--size', 'minor-set', '--group', 'current',
    '--depends', 'STORE', '--accept', 'Show rollback evidence');
  return { plan, directory, temp, invoke };
}

test('a timebox projection retains the canonical dependency outside its displayed group', (t) => {
  const { plan } = planFixture(t);
  const revision = plan('revision');
  const sprint = plan('list', '--group', 'current');
  assert.match(sprint, /MIGRATE.*pending/);
  assert.doesNotMatch(sprint, /STORE/);
  assert.match(plan('show', 'MIGRATE'), /STORE/);
  assert.doesNotMatch(plan('ready'), /MIGRATE/);
  assert.equal(plan('revision'), revision);
});

test('guarded review rejects a revision changed before rendering and supporting reads', (t) => {
  const { plan, directory, temp, invoke } = planFixture(t);
  const captured = plan('revision');
  const refusedView = join(temp, 'stale.html');
  plan('set', 'MIGRATE', 'title', 'Migration and restart');

  const render = invoke(directory, 'view', '--out', refusedView, '--made-from', captured, '--if-revision', captured);
  assert.equal(render.ok, false);
  assert.match(render.error, /stale revision/);
  assert.equal(existsSync(refusedView), false);

  const supportingRead = invoke(directory, 'show', 'MIGRATE', '--if-revision', captured);
  assert.equal(supportingRead.ok, false);
  assert.match(supportingRead.error, /stale revision/);
});

test('the review batch refers to the canonical plan and preserves a separate verified view', (t) => {
  const { plan, directory, temp, invoke } = planFixture(t);
  const captured = plan('revision');
  assert.match(captured, /^[0-9a-f]{64}$/);
  const preview = join(temp, 'r17.html');
  const data = join(directory, 'plan.json');
  const node = nodeFile(directory, 'MIGRATE');
  const originalData = readFileSync(data);
  const originalNode = readFileSync(node);
  plan('view', '--out', preview, '--made-from', captured, '--if-revision', captured);
  const originalView = readFileSync(preview);
  assert.match(originalView.toString(), new RegExp(captured));
  assert.match(originalView.toString(), /Show rollback evidence/);
  assert.match(plan('show', 'MIGRATE', '--if-revision', captured), /Show rollback evidence/);

  const annotation = join(temp, 'review.json');
  writeFileSync(annotation, JSON.stringify({
    artifact: directory, snapshot: preview, batchId: 'receipt-review', revision: captured,
    anchor: 'MIGRATE / Show rollback evidence', comment: 'Supply a rollback run result',
    delivery: 'pending',
  }));
  const batch = JSON.parse(readFileSync(annotation, 'utf8'));
  assert.equal(batch.batchId, 'receipt-review');
  assert.equal(batch.delivery, 'pending');
  assert.notEqual(batch.artifact, batch.snapshot);
  const pending = invoke(batch.artifact, 'revision');
  assert.equal(pending.ok, true, pending.error);
  assert.equal(pending.value.trim(), batch.revision);
  assert.deepEqual(readFileSync(data), originalData);
  assert.deepEqual(readFileSync(node), originalNode);
  assert.deepEqual(readFileSync(batch.snapshot), originalView);

  plan('set', 'MIGRATE', 'title', 'Migration and restart');
  const stale = invoke(batch.artifact, 'revision');
  assert.equal(stale.ok, true, stale.error);
  assert.notEqual(stale.value.trim(), batch.revision);
  assert.doesNotMatch(plan('show', 'MIGRATE'), /Supply a rollback run result/);
  assert.deepEqual(readFileSync(batch.snapshot), originalView);
});
