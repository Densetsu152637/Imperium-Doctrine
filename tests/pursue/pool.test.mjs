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
  putNode(node(REVIEW, { status: 'done' }));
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
  }),

  replay('pool-one-writer', async (t) => {
    const fixture = setup(t);
    const facts = fixture.facts();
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
    assert.match(reuse, /existing assignment NEXT: reconcile or reuse the existing node worker/);
    assertNoDispatch(reuse);
    fixture.putNode(node('NEXT'));
    fixture.putNode(node(REVIEW, { status: 'in review' }));
    assert.match(await fixture.collect(fixture.facts()), /propose NEXT: the required review must be marked done/);
  }),

  replay('pool-pr-author-critic-train', async (t) => {
    const fixture = setup(t);
    fixture.putNode(node('PARALLEL', { repos: [OTHER] }));
    const facts = fixture.facts([candidate(), candidate('PARALLEL', 'src/next', OTHER)]);
    const pr = REPO + '#17';
    const author = worker({ id: 'author-a', pr, prRole: 'author' });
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
];
