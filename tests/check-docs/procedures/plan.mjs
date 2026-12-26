import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectAnchors, parseFrontmatter } from '../../../scripts/check-docs/markdown.mjs';
import { run } from '../../../scripts/plan.mjs';

const readRepo = (path) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const architecture = readRepo('skills/architecture/SKILL.md');

test('the two role entrances share architecture for consequential product design decisions', () => {
  const root = readRepo('workflows/AGENTS.root.md');
  const leaf = readRepo('workflows/AGENTS.leaf.md');
  assert.match(root, /^Shared owners: every entry in the \[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/m);
  assert.match(leaf, /^\| Architecture, interface migrations, design decisions \| `doctrine:architecture` \|$/m);
  assert.match(leaf, /^\| Non-code personal work; .* \| `doctrine:everyday-tasks` \|$/m);
  assert.equal(parseFrontmatter(architecture)?.name, 'architecture');
  assert.match(architecture, /Role: shared\..*Load when:.*product design decision/);
  assert.ok(collectAnchors(architecture).has('product-evidence-and-scope'));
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
    /artifact reference, exact revision, stable node ID and specific heading or check.*outside the plan and rendered artifact/,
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
  const plan = (...args) => {
    const result = run([...args, '--plan', directory], { cwd: temp, env: {} });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.code ?? 0, 0, result.value);
    return result.value.trim();
  };
  plan('init', '--title', 'Receipt design');
  plan('add', 'STORE', '--title', 'Prepare storage', '--kind', 'pr', '--size', 'minor-set', '--group', 'next');
  plan('add', 'MIGRATE', '--title', 'Migration', '--kind', 'pr', '--size', 'minor-set', '--group', 'current',
    '--depends', 'STORE', '--accept', 'Show rollback evidence');
  return { plan, directory, temp };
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

test('a revision-labelled view supports a separate read-only annotation record', (t) => {
  const { plan, directory, temp } = planFixture(t);
  const originalRevision = plan('revision');
  assert.match(originalRevision, /^[0-9a-f]{64}$/);
  const preview = join(temp, 'r17.html');
  const data = join(directory, 'plan.json');
  const originalData = readFileSync(data);
  plan('view', '--out', preview, '--made-from', originalRevision);
  const originalView = readFileSync(preview);
  assert.match(originalView.toString(), new RegExp(originalRevision));
  assert.match(plan('show', 'MIGRATE'), /Show rollback evidence/);

  const annotation = join(temp, 'review.json');
  writeFileSync(annotation, JSON.stringify({
    artifact: preview, batchId: 'receipt-review', revision: originalRevision,
    anchor: 'MIGRATE / Show rollback evidence', comment: 'Supply a rollback run result',
    delivery: 'pending',
  }));
  const recorded = JSON.parse(readFileSync(annotation, 'utf8'));
  assert.equal(recorded.revision, plan('revision'));
  assert.deepEqual(readFileSync(data), originalData);
  assert.deepEqual(readFileSync(preview), originalView);

  plan('set', 'MIGRATE', 'title', 'Migration and restart');
  assert.notEqual(recorded.revision, plan('revision'));
  assert.doesNotMatch(plan('show', 'MIGRATE'), /Supply a rollback run result/);
  assert.deepEqual(readFileSync(preview), originalView);
});
