import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { nodeFile, loadPlan, planRevision } from '../../scripts/plan/store.mjs';
import { newNode } from '../../scripts/plan/schema.mjs';
import { main } from '../../scripts/pursue-checkin.mjs';
import { makeTmp, replay, rmTmp } from './helpers.mjs';

const NOW = Date.UTC(2026, 11, 20, 12);
const SESSION = 'root-pool';
const GOAL = 'pool-goal';
const REPO = 'example/app';
const OTHER = 'example/site';
const REVIEW = 'REVIEW-2';
const MODEL = 'fixture-model';
const PRIVATE = 'private fixture text';
const POLICY = {
  'pool.keepAtCap': true,
  'pool.ciWaitHoldsSlot': false,
  'pool.prsBeforeFeatures': true,
  'pool.featuresAfter': REVIEW,
};

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const json = (file, value) => write(file, JSON.stringify(value));
const writes = (relative, repo = REPO) => [{ repo, path: relative }];

function node(id, extra = {}) {
  return newNode({ id, title: PRIVATE, repos: [REPO], paths: ['src/next'], ...extra });
}

function candidate(id = 'NEXT', relative = 'src/next', repo = REPO) {
  return { node: id, class: 'feature', writes: writes(relative, repo), profile: 'implementer', model: MODEL, pr: null };
}

function eligibility(assignment, extra = {}) {
  return {
    node: assignment.node, slot: 'slot-' + assignment.node, profile: assignment.profile, model: assignment.model,
    available: true, provider: 'other', local: null, ...extra,
  };
}

function worker(extra = {}) {
  return {
    id: 'writer-a', parent: 'other-parent', node: 'CURRENT', stage: 'resuming', pr: null, prRole: null, wait: null,
    writes: writes('src/current'), poolSlot: true, ...extra,
  };
}

function pull(extra = {}) {
  return {
    id: REPO + '#17', state: 'open', train: false, ci: 'pending', catchUp: 'clear', writes: writes('src/current'), ...extra,
  };
}

function setup(t) {
  const data = makeTmp();
  t.after(() => rmTmp(data));
  const plan = path.join(data, 'plan');
  const factsFile = path.join(data, 'pool.json');
  const ledgerFile = path.join(data, 'pursue', 'ledger.jsonl');
  const questionsFile = path.join(data, 'pursue', 'questions.json');
  const snapshot = path.join(data, 'pursue', 'check-ins', createHash('sha256').update(SESSION).digest('hex'), 'state.json');
  const goal = path.join(data, 'pursue', 'goals', GOAL, 'goal.md');
  const overrides = path.join(data, 'workflow', 'local-paths', 'overrides.md');
  const env = { CLAUDE_PLUGIN_OPTION_WORKFLOWDIR: path.join(data, 'workflow') };
  const putNode = (value) => json(nodeFile(plan, value.id), value);
  const setLedger = (entries) => write(ledgerFile, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  const setQuestions = (questions) => json(questionsFile, { schema: 'doctrine-ledger/1', questions });
  const invoke = (argv, now = NOW) => main(
    [...argv, '--session', SESSION, '--data-dir', data], env, {
      clock: () => now,
      launch: () => assert.fail('pool collection cannot launch a command'),
    },
  );

  const fence = String.fromCharCode(96).repeat(3);
  write(goal, [
    '# Goal', fence + 'json', JSON.stringify({
      schema: 'doctrine-goal/1', id: GOAL, checks: [{ id: 'fixture-check', cmd: 'must not execute' }],
    }), fence,
  ].join('\n'));
  json(path.join(plan, 'plan.json'), { schema: 1, title: PRIVATE, groups: [], gates: [], revisions: [], moves: [] });
  putNode(node(REVIEW, { kind: 'review', status: 'done' }));
  putNode(node('NEXT', { depends: [REVIEW] }));
  setLedger([{ id: 'OWNER-POOL', kind: 'owner', policy: POLICY, quote: PRIVATE }]);
  setQuestions([]);

  return {
    factsFile, goal, ledgerFile, questionsFile, snapshot, putNode, setLedger, setQuestions,
    setWriterCap: (cap) => write(overrides, 'implementers_per_repo: ' + cap + '\n'),
    facts(candidates = [candidate()]) {
      const loaded = loadPlan(plan);
      assert.ok(loaded.ok, loaded.error);
      return {
        schema: 'doctrine-pursue-pool/1', complete: true, session: SESSION, goal: { id: GOAL, active: true }, observedAt: NOW,
        plan: { directory: plan, revision: planRevision(loaded.value), authorized: true, repos: [], candidates },
        pool: { host: 'fixture-host', cap: 2, writerCap: 2, claudeUsagePct: null, eligible: candidates.map((row) => eligibility(row)) },
        coveredRepos: [REPO, OTHER], workers: [], pulls: [],
      };
    },
    async collect(facts) {
      json(factsFile, facts);
      const result = await invoke(['collect', '--goal', GOAL, '--pool-json', factsFile]);
      assert.equal(result.code, 0, result.out);
      const report = await invoke(['report']);
      assert.equal(report.code, 0, report.out);
      return report.out;
    },
    report: (now = NOW, maxAge = '120') => invoke(['report', '--max-age-sec', maxAge], now),
  };
}

function assertNoDispatch(out) {
  assert.doesNotMatch(out, /^\s+dispatch /m);
}

export const CASES = [
  replay('pool-refill', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    facts.pool.cap = 1;
    facts.pool.writerCap = 1;
    const out = await fixture.collect(facts);
    assert.match(out, /fixture-host \| free slots 1 \| plan revision [a-f0-9]{64}/);
    assert.match(out, /dispatch NEXT as implementer, fixture-model \(advisory\)/);
    const saved = fs.readFileSync(fixture.snapshot, 'utf8');
    assert.doesNotMatch(saved, /private fixture text|example\/app|src\/next|must not execute/);
    fs.unlinkSync(fixture.factsFile);
    fs.unlinkSync(fixture.ledgerFile);
    assert.equal((await fixture.report()).out, out);
    assert.equal(fs.readFileSync(fixture.snapshot, 'utf8'), saved);

    const historical = JSON.parse(saved);
    const { followUps, ...pool } = historical.sources.pool.value;
    historical.sources.pool.value = { ...pool, reuse: followUps };
    json(fixture.snapshot, historical);
    const old = await fixture.report();
    assert.equal(old.code, 0, old.out);
    assert.match(old.out, /unknown: unsupported record/);
    assertNoDispatch(old.out);
  }),

  replay('pool-one-writer', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    fixture.setWriterCap(1);
    for (const stage of ['pending', 'active', 'resuming']) {
      facts.workers = [worker({ stage, poolSlot: false })];
      const report = await fixture.collect(facts);
      assert.match(report, /free slots 1/);
      assertNoDispatch(report);
    }
    fixture.setWriterCap(2);
    assert.match(await fixture.collect(facts), /dispatch NEXT/);
    facts.workers = [worker(), worker()];
    assert.match(await fixture.collect(facts), /unknown: incomplete pool evidence/);
  }),

  replay('pool-independent-writers', async (t) => {
    const fixture = setup(t);
    const candidates = Array.from({ length: 51 }, (_, index) => {
      const id = 'PARALLEL-' + index;
      const scope = 'src/parallel-' + index;
      fixture.putNode(node(id, { paths: [scope] }));
      return candidate(id, scope);
    });
    const facts = fixture.facts(candidates);
    facts.pool.cap = null;
    facts.pool.writerCap = null;
    facts.workers = [worker()];
    const report = await fixture.collect(facts);
    assert.match(report, /no task cap reported/);
    assert.equal((report.match(/^  dispatch /gm) ?? []).length, 51);

    facts.pool.cap = 3;
    assert.equal(((await fixture.collect(facts)).match(/^  dispatch /gm) ?? []).length, 2);
  }),

  replay('pool-many-active-workers', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    facts.pool.cap = null;
    facts.pool.writerCap = null;
    facts.workers = Array.from({ length: 51 }, (_, index) => worker({
      id: 'writer-' + index, node: null, writes: writes('src/current-' + index),
    }));
    assert.match(await fixture.collect(facts), /dispatch NEXT/);

    facts.workers[50].writes = writes('src/next');
    assertNoDispatch(await fixture.collect(facts));
  }),

  replay('pool-ci-wait', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    facts.pool.cap = 1;
    facts.pool.writerCap = 1;
    facts.workers = [worker({ stage: 'waiting', wait: 'ci-only', pr: REPO + '#17', prRole: 'author' })];
    facts.pulls = [pull()];
    assert.match(await fixture.collect(facts), /dispatch NEXT/);
    facts.workers = [worker({ stage: 'waiting', pr: REPO + '#17', prRole: 'author' })];
    assertNoDispatch(await fixture.collect(facts));
    facts.workers = [worker({ stage: 'waiting', wait: 'ci-only', pr: REPO + '#17', prRole: 'author' })];
    facts.pulls = [pull({ catchUp: 'needed' })];
    assert.match(await fixture.collect(facts), /unknown: incomplete worker and PR evidence/);
    facts.pulls = [pull()];
    fixture.setLedger([{ id: 'OWNER-POOL', kind: 'owner', policy: { ...POLICY, 'pool.ciWaitHoldsSlot': true } }]);
    assertNoDispatch(await fixture.collect(facts));
  }),

  replay('pool-missing-stale-blocked', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    fs.unlinkSync(fixture.questionsFile);
    assert.match(await fixture.collect(facts), /unknown: question queue missing/);
    fixture.setQuestions([{ id: 'ASK', text: PRIVATE, blocks: ['NEXT'], state: 'surfaced', surfacedCount: 1 }]);
    const blocked = await fixture.collect(facts);
    assert.match(blocked, /propose NEXT: an unanswered owner question/);
    assertNoDispatch(blocked);
    assert.doesNotMatch(blocked, /private fixture text/);
    fixture.setQuestions([]);
    assert.match(await fixture.collect(facts), /dispatch NEXT/);
    const stale = await fixture.report(NOW + 121_000, '300');
    assert.match(stale.out, /unknown: stale pool evidence/);
    assertNoDispatch(stale.out);
    const old = await fixture.collect({ ...facts, observedAt: NOW - 121_000 });
    assert.match(old, /unknown: stale input/);
    assertNoDispatch(old);
    assert.match(await fixture.collect({ ...facts, complete: false }), /unknown: incomplete pool evidence/);
    fs.unlinkSync(fixture.ledgerFile);
    assert.match(await fixture.collect(facts), /unknown: ledger missing/);
    fs.unlinkSync(fixture.goal);
    assert.match(await fixture.collect(facts), /unknown: active goal unavailable/);
  }),

  replay('pool-plan-scope', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    fixture.putNode(node('UNAUTHORIZED', { repos: [OTHER] }));
    assert.match(await fixture.collect(facts), /unknown: plan revision changed/);
    const scoped = fixture.facts();
    scoped.plan.candidates = [candidate('NEXT', 'irrelevant')];
    assert.match(await fixture.collect(scoped), /propose NEXT: confirm the node write scope/);
    scoped.plan.candidates = [candidate()];
    const out = await fixture.collect(scoped);
    assert.match(out, /dispatch NEXT/);
    assert.doesNotMatch(out, /UNAUTHORIZED/);
    assert.match(await fixture.collect({ ...scoped, session: 'other-root' }), /unknown: incomplete pool evidence/);
    assert.match(await fixture.collect({ ...scoped, coveredRepos: [] }), /unknown: incomplete pool evidence/);
    fixture.putNode(node('NEXT', { depends: ['UNAUTHORIZED'] }));
    const blocked = fixture.facts();
    blocked.plan.candidates[0].ready = true;
    assertNoDispatch(await fixture.collect(blocked));
  }),

  replay('pool-overlap-multiple', async (t) => {
    const fixture = setup(t);
    fixture.putNode(node('NESTED', { paths: ['src/next/nested'] }));
    fixture.putNode(node('PARALLEL', { repos: [OTHER] }));
    const facts = fixture.facts([candidate(), candidate('NESTED', 'src/next/nested'), candidate('PARALLEL', 'src/next', OTHER)]);
    fixture.setWriterCap(2);
    const out = await fixture.collect(facts);
    assert.match(out, /dispatch NEXT/);
    assert.match(out, /dispatch PARALLEL/);
    assert.doesNotMatch(out, /dispatch NESTED/);
    facts.pool.eligible[2].slot = facts.pool.eligible[0].slot;
    const shared = await fixture.collect(facts);
    assert.match(shared, /dispatch NEXT/);
    assert.doesNotMatch(shared, /dispatch PARALLEL/);
    facts.workers = [worker({ writes: writes('src') })];
    const busy = await fixture.collect(facts);
    assert.doesNotMatch(busy, /dispatch NEXT|dispatch NESTED/);
    assert.match(busy, /dispatch PARALLEL/);
  }),

  replay('pool-catch-up-review-reuse', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    facts.pulls = [pull({ catchUp: 'needed', ci: 'other' })];
    assert.match(await fixture.collect(facts), /propose NEXT: open pull requests need attention first/);
    fixture.putNode(node('NEXT', { prs: [REPO + '#17'] }));
    const joined = fixture.facts();
    joined.pulls = [pull()];
    joined.plan.candidates[0].pr = REPO + '#17';
    joined.workers = [worker({ node: 'NEXT', pr: REPO + '#17', prRole: 'author' })];
    const reuse = await fixture.collect(joined);
    assert.match(reuse, /existing assignment NEXT: reconcile or reuse the existing pull request implementer/);
    assertNoDispatch(reuse);
    fixture.putNode(node('NEXT'));
    fixture.putNode(node(REVIEW, { kind: 'review', status: 'in review' }));
    assert.match(await fixture.collect(fixture.facts()), /propose NEXT: the required review must be marked done/);
  }),

  replay('pool-pr-author-critic-train', async (t) => {
    const fixture = setup(t);
    fixture.putNode(node('PARALLEL', { repos: [OTHER] }));
    const pr = REPO + '#17';
    fixture.putNode(node('NEXT', { prs: [pr], paths: ['src/current'] }));
    const facts = fixture.facts([{ ...candidate('NEXT', 'src/current'), pr }, candidate('PARALLEL', 'src/next', OTHER)]);
    const author = worker({ id: 'author-a', node: 'NEXT', pr, prRole: 'author' });
    const critic = worker({
      id: 'critic-a', pr, prRole: 'critic', stage: 'active', poolSlot: false, writes: [],
    });
    const fixer = worker({ id: 'fixer-a', pr, prRole: 'train-implementer', writes: writes('src/train') });
    facts.pulls = [pull()];
    facts.workers = [author, critic];
    const paired = await fixture.collect(facts);
    assert.match(paired, /free slots 1/);
    assert.match(paired, /dispatch PARALLEL/);
    assert.doesNotMatch(paired, /dispatch NEXT/);
    assert.match(paired, /existing assignment NEXT: [^\n]+\(author-a\)/);

    facts.workers = [author, critic, fixer];
    assert.match(await fixture.collect(facts), /unknown: incomplete worker and PR evidence/);
    facts.pulls = [pull({ train: true })];
    const full = await fixture.collect(facts);
    assert.match(full, /free slots 0/);
    assertNoDispatch(full);
    facts.pool.cap = 3;
    facts.pool.writerCap = 3;
    const train = await fixture.collect(facts);
    assert.match(train, /dispatch PARALLEL/);
    assert.doesNotMatch(train, /dispatch NEXT/);
    assert.match(train, /existing assignment NEXT: [^\n]+\(fixer-a\)/);

    facts.workers = [author, { ...critic, id: 'extra-author', prRole: 'author', writes: writes('other') }];
    assert.match(await fixture.collect(facts), /unknown: incomplete worker and PR evidence/);
    facts.workers = [author, { ...critic, writes: writes('other') }];
    assert.match(await fixture.collect(facts), /unknown: incomplete pool evidence/);
  }),

  replay('pool-prefers-cleared-work', async (t) => {
    const fixture = setup(t);
    fixture.putNode(node('PARALLEL', { repos: [OTHER] }));
    fixture.setQuestions([{ id: 'ASK', text: PRIVATE, blocks: ['NEXT'], state: 'queued', surfacedCount: 0 }]);
    const facts = fixture.facts([candidate(), candidate('PARALLEL', 'src/next', OTHER)]);
    facts.pool.cap = 1;
    const out = await fixture.collect(facts);
    assert.match(out, /dispatch PARALLEL/);
    assert.doesNotMatch(out, /propose NEXT/);
    facts.pool.cap = 2;
    const spare = await fixture.collect(facts);
    assert.match(spare, /dispatch PARALLEL[^\n]*\n  propose NEXT: an unanswered owner question/);
  }),

  replay('pool-review-gates-maintenance', async (t) => {
    const fixture = setup(t);
    fixture.putNode(node('NEXT'));
    fixture.putNode(node(REVIEW, { kind: 'review', status: 'in review' }));
    const facts = fixture.facts([{ ...candidate(), class: 'maintenance' }]);
    const blocked = await fixture.collect(facts);
    assert.match(blocked, /propose NEXT: the required review must be marked done/);
    assertNoDispatch(blocked);

    fixture.setLedger([{ id: 'PARTIAL', kind: 'owner', policy: { 'pool.keepAtCap': true } }]);
    const missing = await fixture.collect(facts);
    assert.match(missing, /propose NEXT: applicable pool policy needs an owner decision/);
    assertNoDispatch(missing);
    facts.workers = [worker({ node: 'NEXT', writes: writes('src/next') })];
    const reuse = await fixture.collect(facts);
    assert.match(reuse, /existing assignment NEXT: reconcile or reuse the existing node writer \(writer-a\)/);
    assertNoDispatch(reuse);

    fixture.putNode(node(REVIEW, { kind: 'review', status: 'done' }));
    fixture.setLedger([{ id: 'MAINTENANCE', kind: 'owner', policy: { 'pool.keepAtCap': true, 'pool.featuresAfter': REVIEW } }]);
    const cleared = fixture.facts([{ ...candidate(), class: 'maintenance' }]);
    assert.match(await fixture.collect(cleared), /dispatch NEXT/);
    fixture.putNode(node(REVIEW, { status: 'done' }));
    const wrongKind = fixture.facts([{ ...candidate(), class: 'maintenance' }]);
    assert.match(await fixture.collect(wrongKind), /propose NEXT: the required review must be marked done/);
  }),

  replay('pool-unstaffed-pr-catch-up', async (t) => {
    const fixture = setup(t);
    const first = REPO + '#17';
    const second = REPO + '#18';
    const train = REPO + '#19';
    fixture.putNode(node('NEXT', { prs: [first] }));
    fixture.putNode(node('COMPONENT', { prs: [second], paths: ['src/component'] }));
    fixture.putNode(node('TRAIN', { prs: [train], paths: ['src/train'] }));
    const facts = fixture.facts([
      { ...candidate(), pr: first },
      { ...candidate('COMPONENT', 'src/component'), pr: second },
      { ...candidate('TRAIN', 'src/train'), pr: train },
    ]);
    facts.pulls = [
      pull({ id: first, ci: 'other', catchUp: 'needed', writes: writes('src/next') }),
      pull({ id: second, ci: 'other', catchUp: 'needed', writes: writes('src/component') }),
      pull({ id: train, train: true, ci: 'other', catchUp: 'needed', writes: writes('src/train') }),
    ];
    const unstaffed = await fixture.collect(facts);
    assert.match(unstaffed, /propose NEXT: no pull request implementer observed/);
    assert.doesNotMatch(unstaffed, /existing assignment/);
    assertNoDispatch(unstaffed);

    const critic = worker({ id: 'critic-only', pr: first, prRole: 'critic', writes: [] });
    facts.workers = [critic];
    const criticOnly = await fixture.collect(facts);
    assert.match(criticOnly, /propose NEXT: no pull request implementer observed/);
    assert.doesNotMatch(criticOnly, /existing assignment/);

    const author = worker({ id: 'first-author', pr: first, prRole: 'author', writes: writes('src/next') });
    const otherAuthor = worker({ id: 'second-author', pr: second, prRole: 'author', writes: writes('src/component') });
    const trainAuthor = worker({ id: 'train-author', pr: train, prRole: 'author', writes: writes('src/train') });
    const trainCritic = worker({ id: 'train-critic', pr: train, prRole: 'critic', writes: [] });
    facts.workers = [critic, author, otherAuthor, trainAuthor, trainCritic];
    const withoutFixer = await fixture.collect(facts);
    assert.match(withoutFixer, /existing assignment NEXT: [^\n]+\(first-author\)/);
    assert.match(withoutFixer, /existing assignment COMPONENT: [^\n]+\(second-author\)/);
    assert.match(withoutFixer, /propose TRAIN: no pull request implementer observed/);
    assert.doesNotMatch(withoutFixer, /existing assignment TRAIN/);

    const fixer = worker({ id: 'train-fixer', pr: train, prRole: 'train-implementer', writes: writes('src/train') });
    facts.workers.push(fixer);
    const staffed = await fixture.collect(facts);
    assert.match(staffed, /existing assignment NEXT: [^\n]+\(first-author\)/);
    assert.match(staffed, /existing assignment COMPONENT: [^\n]+\(second-author\)/);
    assert.match(staffed, /existing assignment TRAIN: [^\n]+\(train-fixer\)/);
    assertNoDispatch(staffed);

    facts.workers[3] = { ...otherAuthor, id: fixer.id };
    assert.match(await fixture.collect(facts), /unknown: incomplete pool evidence/);
  }),

  replay('pool-idle-pr-bindings', async (t) => {
    const fixture = setup(t);
    const pr = REPO + '#17';
    const train = REPO + '#18';
    fixture.putNode(node('NEXT', { prs: [pr], paths: ['src/current'] }));
    fixture.putNode(node('TRAIN', { prs: [train], paths: ['src/train'] }));
    fixture.putNode(node('OVERLAP', { paths: ['src/current/nested'] }));
    fixture.putNode(node('PARALLEL', { repos: [OTHER] }));
    fixture.putNode(node('DISJOINT', { paths: ['src/disjoint'] }));
    const facts = fixture.facts([
      { ...candidate('NEXT', 'src/current'), pr },
      { ...candidate('TRAIN', 'src/train'), pr: train },
      candidate('OVERLAP', 'src/current/nested'),
      candidate('PARALLEL', 'src/next', OTHER),
      candidate('DISJOINT', 'src/disjoint'),
    ]);
    facts.pool.cap = 1;
    facts.pool.writerCap = 1;
    facts.pulls = [pull({ id: pr }), pull({ id: train, train: true, writes: writes('src/train') })];
    const idle = (id, prId, prRole) => worker({
      id, pr: prId, prRole, stage: 'idle', poolSlot: false, writes: [],
    });
    const author = idle('idle-author', pr, 'author');
    facts.workers = [
      author,
      idle('idle-critic', pr, 'critic'),
      idle('idle-train-author', train, 'author'),
      idle('idle-train-critic', train, 'critic'),
      idle('idle-train-fixer', train, 'train-implementer'),
    ];
    const observed = await fixture.collect(facts);
    assert.match(observed, /free slots 1/);
    assert.match(observed, /existing assignment NEXT: verify renewed admission[^\n]+\(idle-author\)/);
    assert.match(observed, /existing assignment TRAIN: verify renewed admission[^\n]+\(idle-train-fixer\)/);
    assert.match(observed, /dispatch PARALLEL/);
    assert.doesNotMatch(observed, /dispatch OVERLAP|dispatch NEXT|dispatch TRAIN/);

    facts.pool.eligible = facts.pool.eligible.filter(({ node: id }) => id !== 'PARALLEL');
    const sameRepo = await fixture.collect(facts);
    assert.match(sameRepo, /dispatch DISJOINT/);
    assert.doesNotMatch(sameRepo, /dispatch OVERLAP/);

    facts.workers[0] = { ...author, id: 'waiting-author', stage: 'waiting', poolSlot: true, writes: writes('src/current') };
    const waiting = await fixture.collect(facts);
    assert.match(waiting, /free slots 0/);
    assert.match(waiting, /existing assignment NEXT: reconcile or reuse[^\n]+\(waiting-author\)/);
    assertNoDispatch(waiting);
  }),

  replay('pool-rejects-contradictory-idle-bindings', async (t) => {
    const fixture = setup(t);
    const pr = REPO + '#17';
    const facts = fixture.facts();
    facts.pulls = [pull({ id: pr })];
    const idle = worker({ id: 'idle-owner', stage: 'idle', pr, prRole: 'author', poolSlot: false, writes: [] });
    const malformed = [
      { pr: null, prRole: null },
      { prRole: null },
      { wait: 'ci-only' },
      { poolSlot: true },
      { poolSlot: undefined },
      { writes: writes('src/current') },
    ];
    for (const patch of malformed) {
      facts.workers = [{ ...idle, ...patch }];
      assert.match(await fixture.collect(facts), /unknown: incomplete pool evidence/);
    }

    facts.workers = [{ ...idle, pr: REPO + '#99' }];
    assert.match(await fixture.collect(facts), /unknown: incomplete worker and PR evidence/);
    facts.workers = [idle, worker({ id: 'current-author', pr, prRole: 'author' })];
    assert.match(await fixture.collect(facts), /unknown: incomplete worker and PR evidence/);
    facts.workers = [{ ...idle, prRole: 'train-implementer' }];
    assert.match(await fixture.collect(facts), /unknown: incomplete worker and PR evidence/);
    facts.workers = [idle];
    facts.pulls = [pull({ id: pr, state: 'closed', ci: 'other', writes: [] })];
    assert.match(await fixture.collect(facts), /unknown: incomplete worker and PR evidence/);
  }),

  replay('pool-requires-active-assignment-policy', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    const owner = (id, policy, fields = {}) => ({ id, kind: 'owner', policy, ...fields });
    const policyReason = /propose NEXT: applicable pool policy needs an owner decision/;
    const eligibilityReason = /propose NEXT: current host, profile or model eligibility/;

    facts.pool.eligible[0].provider = 'claude';
    facts.pool.claudeUsagePct = 100;
    assert.match(await fixture.collect(facts), policyReason);
    const usage = owner('USAGE', { 'usage.claudeImplementerMaxPct': 85 });
    fixture.setLedger([owner('POOL', POLICY), { ...usage, active: false }]);
    assert.match(await fixture.collect(facts), policyReason);
    fixture.setLedger([owner('POOL', POLICY), usage, owner('REPLACED', {}, { supersedes: 'USAGE' })]);
    assert.match(await fixture.collect(facts), policyReason);

    fixture.setLedger([owner('POOL', POLICY), usage]);
    assert.match(await fixture.collect(facts), eligibilityReason);
    facts.pool.claudeUsagePct = null;
    assert.match(await fixture.collect(facts), eligibilityReason);
    facts.pool.claudeUsagePct = 84;
    assert.match(await fixture.collect(facts), /dispatch NEXT/);

    facts.pool.eligible[0].provider = 'other';
    facts.pool.eligible[0].local = { environment: 'approved-env', locks: ['gpu', 'vram'] };
    const env = owner('ENVIRONMENT', { 'local.environment': 'approved-env' });
    const locks = owner('LOCKS', { 'local.requireLocks': ['gpu', 'vram'] });
    fixture.setLedger([owner('POOL', POLICY), env]);
    assert.match(await fixture.collect(facts), policyReason);
    fixture.setLedger([owner('POOL', POLICY), locks, { ...env, active: false }]);
    assert.match(await fixture.collect(facts), policyReason);
    fixture.setLedger([owner('POOL', POLICY), env, locks, owner('REPLACED', {}, { supersedes: 'LOCKS' })]);
    assert.match(await fixture.collect(facts), policyReason);

    fixture.setLedger([owner('POOL', POLICY), env, locks]);
    assert.match(await fixture.collect(facts), /dispatch NEXT/);
    facts.pool.eligible[0].local.locks = ['gpu'];
    assert.match(await fixture.collect(facts), eligibilityReason);
    facts.pool.eligible[0].local = { environment: 'wrong-env', locks: ['gpu', 'vram'] };
    assert.match(await fixture.collect(facts), eligibilityReason);
  }),

  replay('pool-typed-policy-and-eligibility', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    fixture.setLedger([
      { id: 'OLD', kind: 'owner', policy: { 'pool.keepAtCap': false }, quote: PRIVATE },
      { id: 'CURRENT', kind: 'owner', supersedes: 'OLD', policy: { ...POLICY, 'usage.claudeImplementerMaxPct': 80 } },
      { id: 'UNRELATED', kind: 'owner', scope: 'external-scope', policy: { 'ci.green': true }, override: 'implementers_per_repo' },
      { id: 'HISTORY', kind: 'owner', active: false, supersedes: 'CURRENT', policy: { 'pool.keepAtCap': false } },
    ]);
    assert.match(await fixture.collect(facts), /dispatch NEXT/);
    facts.pool.eligible[0].provider = 'claude';
    assert.match(await fixture.collect(facts), /propose NEXT: current host, profile or model eligibility/);
    facts.pool.claudeUsagePct = 79;
    assert.match(await fixture.collect(facts), /dispatch NEXT/);
    facts.pool.eligible[0].available = false;
    assertNoDispatch(await fixture.collect(facts));
    fixture.setLedger([{ id: 'MALFORMED', kind: 'owner', active: 'false', policy: POLICY }]);
    assert.match(await fixture.collect(facts), /unknown: invalid ledger/);
    fixture.setLedger([]);
    assert.match(await fixture.collect(facts), /propose NEXT: applicable pool policy needs an owner decision/);
  }),

  replay('pool-historical-ledger', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
    const history = { id: 'D-OWN-003', kind: 'owner', active: false, policy: POLICY, quote: PRIVATE.repeat(1400) };
    fixture.setLedger([history]);
    assert.match(await fixture.collect(facts), /unknown: ledger missing/);
    const active = { id: 'FIXTURE-ACTIVE', kind: 'owner', policy: POLICY, quote: 'x'.repeat(120 * 1024) };
    fixture.setLedger([active, history]);
    assert.match(await fixture.collect(facts), /dispatch NEXT/);
    fixture.setLedger([{ ...active, quote: 'x'.repeat(128 * 1024) }, history]);
    assert.match(await fixture.collect(facts), /unknown: over limit/);
    for (const link of [{ supersedes: history.id }, { overrides: [history.id] }]) {
      fixture.setLedger([history, { id: 'FIXTURE-CORRECTION', kind: 'owner', policy: POLICY, ...link }]);
      assert.match(await fixture.collect(facts), /dispatch NEXT/);
    }
  }),
];
