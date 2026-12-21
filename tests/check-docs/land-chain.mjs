// land-chain workflow: custom stub hooks drive each branch (slot collision across a chain, wave and whole-chain modes,
// security boundary, leftover old slot string, failed stages) and record every agent and child call. The shared dry-run
// cases in workflow-scripts.mjs cover the tier caps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = readFileSync(join(root, 'workflows', 'land-chain.js'), 'utf8');
const FIX_SRC = readFileSync(join(root, 'workflows', 'fix-round.js'), 'utf8').replace(/^export const meta = \{/, 'const meta = {');

const SLOT = { name: 'version', file: 'CHANGELOG-0.16.md', pattern: '### (\\d+\\.\\d+\\.\\d+)', kind: 'version' };
const pr = (ref, extra = {}) => ({
  ref, branch: `node/${ref}`, head: `head-${ref}`, conflicts: false, ready: true, blocked: '', files: ['CHANGELOG-0.16.md'],
  claims: [{ slot: 'version', value: '0.16.1', file: 'CHANGELOG-0.16.md' }],
  derived: [{ slot: 'version', path: `docs/${ref}.md`, text: 'version 0.16.1' }],
  ...extra,
});
const BASE_SHA = '2'.repeat(40);
const CHAIN_HEADS = { 12: '3'.repeat(40), 13: '4'.repeat(40) };
const CLAIMS = { baseSha: BASE_SHA, taken: [{ slot: 'version', values: ['0.16.0'] }], prs: [pr('11'), pr('12'), pr('13')] };
const VERIFY = { baseSha: BASE_SHA, heads: [{ pr: '12', head: CHAIN_HEADS[12] }, { pr: '13', head: CHAIN_HEADS[13] }], leftovers: [], checks: [] };
const ARGS = { repo: 'F:/d', chain: [{ pr: '11' }, { pr: '12' }, { pr: '13' }], slots: [SLOT] };

/** Run land-chain.js with stub hooks; `claims` and `verify` set what the two agents return, `child` what fix-round returns. */
async function run(args, { claims = CLAIMS, verify = VERIFY, child = null } = {}) {
  const src = SRC.replace(/^export const meta = \{/, 'const meta = {');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const calls = { agents: [], children: [] };
  const hooks = {
    agent: async (prompt, opts = {}) => { calls.agents.push({ prompt, opts }); return opts.label === 'claims' ? claims : opts.label === 'verify' ? verify : null; },
    parallel: (t) => Promise.all(t.map((f) => f())),
    pipeline: async () => [],
    phase: () => {},
    log: () => {},
    workflow: async (ref, childArgs) => {
      calls.children.push({ ref, childArgs });
      if (child) return typeof child === 'function' ? child(childArgs) : child;
      return { kind: 'conflict', status: 'fixed', commit: `c-${childArgs.branch}`, head: CHAIN_HEADS[childArgs.branch.split('/').at(-1)] || `h-${childArgs.branch}`, worktree: `F:/w/${childArgs.branch}`, rounds: [{ round: 1, confirmed: [] }], open: [], pushed: false };
    },
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', src)(...Object.values(hooks), { ...ARGS, ...args });
  return { result, calls };
}

test('B1: a sibling that holds the slot renumbers the later PRs and reports the derived mention each touches', async () => {
  const { result } = await run({});
  assert.deepEqual(result.order, ['11', '12', '13']);
  assert.deepEqual(result.slots.map((s) => [s.pr, s.from, s.to]), [['12', '0.16.1', '0.16.2'], ['13', '0.16.1', '0.16.3']]);
  assert.deepEqual(result.slots[0].derived, ['docs/12.md']);
  assert.deepEqual(result.clean, ['11']);
  assert.equal(result.pushed, false);
});

test('B2 and B7: wave defaults to true and resolves one PR, returning the rest for root to merge between waves', async () => {
  const { result, calls } = await run({});
  assert.equal(calls.children.length, 1);
  assert.equal(calls.children[0].childArgs.branch, 'node/12');
  assert.equal(calls.children[0].childArgs.kind, 'conflict');
  assert.deepEqual(result.resolved.map((r) => r.pr), ['12']);
  assert.deepEqual(result.remaining, ['13']);
  assert.equal(result.status, 'wave-done');
  assert.equal(result.resolved[0].head, CHAIN_HEADS[12], 'the validator must confirm the reviewed head');
});

test('B8: slotAssignment is passed to fix-round from the allocation', async () => {
  const { calls } = await run({});
  assert.deepEqual(calls.children[0].childArgs.slotAssignment, { name: 'version', file: 'CHANGELOG-0.16.md', from: '0.16.1', to: '0.16.2', derived: ['docs/12.md'] });
  assert.match(calls.children[0].ref, /fix-round$/);
});

test('wave false resolves the whole chain and merges each earlier head into the next PR', async () => {
  const { result, calls } = await run({ wave: false });
  assert.equal(calls.children.length, 2);
  assert.equal(calls.children[0].childArgs.base, BASE_SHA);
  assert.equal(calls.children[1].childArgs.base, CHAIN_HEADS[12]);
  assert.deepEqual(result.remaining, []);
  assert.equal(result.status, 'resolved');
});

test('B3: a security boundary reaches fix-round so its critic runs at Frontier', async () => {
  const { calls } = await run({ securityBoundary: true });
  assert.equal(calls.children[0].childArgs.securityBoundary, true);
  const plain = await run({});
  assert.equal(plain.calls.children[0].childArgs.securityBoundary, undefined);
});

test('B4: a leftover old slot string in a derived file fails verify and the status', async () => {
  const leftover = { ...VERIFY, leftovers: [{ pr: '12', slot: 'version', path: 'docs/12.md', line: 'version 0.16.1' }] };
  const { result } = await run({}, { verify: leftover });
  assert.equal(result.status, 'verify-failed');
  assert.equal(result.verified, false);
  assert.deepEqual(result.verify.map((v) => v.pass), [false]);
  const clean = await run({});
  assert.deepEqual(clean.result.verify.map((v) => v.pass), [true]);
  assert.equal(clean.result.verified, true);
});

test('stated checks are verified; a refused lease (unverified) is not a pass', async () => {
  const verify = { ...VERIFY, checks: [{ check: 'node scripts/check-docs.mjs', pass: true, unverified: true, note: 'relyOnCi' }] };
  const { result } = await run({ checks: ['node scripts/check-docs.mjs'] }, { verify });
  assert.deepEqual(result.verify.at(-1), { check: 'node scripts/check-docs.mjs', pass: false });
  assert.equal(result.verified, false);
});

test('tier 1 resolves one PR with only the claims agent here, and leaves verify undone', async () => {
  const { result, calls } = await run({ tier: 1, maxRounds: 5 });
  assert.equal(calls.children[0].childArgs.agentBudget, 2);
  assert.equal(calls.children[0].childArgs.kind, 'conflict');
  assert.equal(calls.children[0].childArgs.maxRounds, 1);
  assert.equal(calls.agents.length, 1, 'only the claims agent; the child is stubbed');
  assert.equal(calls.children.length, 1);
  assert.equal(result.verified, false);
  assert.deepEqual(result.remaining, ['13']);
});

test('with no slots and no conflicts nothing is resolved and every PR is clean', async () => {
  const claims = { baseSha: BASE_SHA, taken: [], prs: [pr('11', { claims: [], derived: [] }), pr('12', { claims: [], derived: [] })] };
  const { result, calls } = await run({ chain: [{ pr: '11' }, { pr: '12' }], slots: [] }, { claims });
  assert.equal(result.status, 'nothing-to-do');
  assert.deepEqual(result.clean, ['11', '12']);
  assert.equal(calls.children.length, 0);
});

test('a conflicting PR with slots [] is the integrate-leaves case', async () => {
  const claims = { baseSha: BASE_SHA, taken: [], prs: [pr('11', { claims: [], derived: [], conflicts: true })] };
  const { result, calls } = await run({ chain: [{ pr: '11' }], slots: [] }, { claims });
  assert.equal(calls.children.length, 1);
  assert.equal(calls.children[0].childArgs.slotAssignment, undefined);
  assert.equal(result.resolved.length, 1);
});

test('an order argument sets the merge order and the allocation follows it', async () => {
  const { result } = await run({ order: ['13', '11'] });
  assert.deepEqual(result.order, ['13', '11', '12']);
  assert.deepEqual(result.slots.map((s) => [s.pr, s.to]), [['11', '0.16.2'], ['12', '0.16.3']]);
});

test('a blocked PR or an unparseable claim is returned under blocked and takes no slot', async () => {
  const claims = { baseSha: BASE_SHA, taken: CLAIMS.taken, prs: [pr('11', { blocked: 'branch is missing' }), pr('12', { claims: [{ slot: 'version', value: 'next', file: 'CHANGELOG-0.16.md' }] }), pr('13')] };
  const { result } = await run({}, { claims });
  assert.deepEqual(result.blocked.map((b) => b.pr).sort(), ['11', '12']);
  assert.deepEqual(result.slots, []);
  assert.deepEqual(result.clean, ['13']);
});

test('a failed fix-round blocks that PR and a failed claims stage fails the run; neither pushes', async () => {
  const failed = await run({}, { child: { status: 'failed', commit: null, open: [{ title: 'conflict not resolved' }] } });
  assert.deepEqual(failed.result.blocked.map((b) => b.pr), ['12']);
  assert.equal(failed.result.status, 'failed');
  assert.equal(failed.result.pushed, false);
  const noClaims = await run({}, { claims: null });
  assert.equal(noClaims.result.status, 'failed');
  assert.deepEqual(noClaims.result.remaining, ['11', '12', '13']);
});

test('every agent call sets model and effort, and the ceiling clamps them', async () => {
  for (const [ceiling, model] of [[undefined, 'haiku'], ['light', 'haiku'], ['heavy', 'haiku']]) {
    const { calls } = await run({ ceiling });
    assert.equal(calls.agents.length, 2);
    for (const { opts } of calls.agents) { assert.equal(opts.model, model); assert.ok(opts.effort); }
  }
});

test('the script never pushes, merges or tags', () => {
  assert.doesNotMatch(SRC, /git\s+push|gh\s+pr\s+merge|gh\s+pr\s+ready|git\s+tag/);
});

test('a pending resolution retains current and later units, slot files, CI checks and merge order', async () => {
  const { result, calls } = await run({ checks: ['docs'] }, {
    child: { status: 'handoff', handoff: { action: 'resume-pr-fix' } },
  });
  assert.equal(calls.children.length, 1);
  assert.equal(result.verified, false);
  assert.equal(result.handoff.action, 'resume-pr-fix');
  assert.equal(result.handoff.current.id, '12');
  assert.deepEqual(result.handoff.current.slots[0].derived, ['docs/12.md']);
  assert.deepEqual(result.handoff.later.map((unit) => unit.id), ['13']);
  assert.deepEqual(result.handoff.verify.checks, ['docs']);
  assert.deepEqual(result.handoff.merge.order, ['11', '12', '13']);
});

test('a reviewed current continuation goes straight to slot verification and a moved head cannot pass', async () => {
  const head = 'a'.repeat(40);
  const base = BASE_SHA;
  const claims = { baseSha: BASE_SHA, taken: [], prs: [pr('12', { head, claims: [], derived: [] })] };
  const continuations = { 12: {
    branch: 'node/12', head, reviewedHead: head, base, reviewedBase: base, worktree: 'F:/w/12',
    slots: [{ name: 'version', file: 'CHANGELOG-0.16.md', from: '0.16.1', to: '0.16.2', derived: ['docs/12.md'] }],
  } };
  const args = { chain: [{ pr: '12' }], continuations };
  const good = await run(args, { claims, verify: { ...VERIFY, heads: [{ pr: '12', head }] } });
  assert.equal(good.calls.children.length, 0);
  assert.equal(good.result.verified, true);
  assert.equal(good.result.verify[0].pass, true);
  const changedBase = await run(args, { claims: { ...claims, baseSha: '9'.repeat(40) } });
  assert.equal(changedBase.calls.children.length, 0);
  assert.equal(changedBase.result.handoff.current.baseRef, 'origin/main');
  assert.equal(changedBase.result.handoff.current.base, '9'.repeat(40));
  const moved = await run(args, { claims, verify: { ...VERIFY, heads: [{ pr: '12', head: base }] } });
  assert.equal(moved.result.status, 'verify-failed');
  assert.equal(moved.result.resolved[0].head, head);
  const baseMovedDuringVerify = await run(args, { claims, verify: { ...VERIFY, baseSha: '9'.repeat(40), heads: [{ pr: '12', head }] } });
  assert.equal(baseMovedDuringVerify.result.status, 'verify-failed');
  const stale = await run(args, { claims: { baseSha: BASE_SHA, taken: [], prs: [pr('12', { head: base, claims: [], derived: [] })] } });
  assert.equal(stale.calls.children.length, 0);
  assert.equal(stale.result.handoff.action, 'recheck-chain-revision');
});

test('a verified unpublished branch-only entry runs the real standalone fix and review', async () => {
  const branch = 'topic/leaf';
  const head = '5'.repeat(40);
  const fixedHead = '6'.repeat(40);
  const worktree = 'F:/leaf';
  const entry = { branch, worktree, standalone: true };
  const facts = pr(branch, { branch, head, conflicts: true, claims: [], derived: [], unpublished: true });
  const observed = { baseSha: BASE_SHA, taken: [], prs: [facts] };
  const verify = { ...VERIFY, heads: [{ pr: branch, head: fixedHead }] };
  const roles = [];
  const runFix = async (args) => {
    const agent = async (prompt, options) => {
      roles.push(options.agentType);
      if (options.phase === 'Fix') return { branch, worktree, commit: fixedHead, summary: 'resolved' };
      if (options.phase === 'Review') return { findings: [] };
      assert.fail(`unexpected ${options.phase}`);
    };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    return new AsyncFunction('args', 'agent', 'phase', 'log', FIX_SRC)(args, agent, () => {}, () => {});
  };
  const repaired = await run({ chain: [entry], slots: [] }, { claims: observed, verify, child: runFix });
  assert.equal(repaired.calls.children[0].childArgs.standalone, true);
  assert.deepEqual(roles, ['doctrine:implementer', 'doctrine:critic']);
  assert.equal(repaired.result.verified, true);
  assert.equal(repaired.result.resolved[0].head, fixedHead);

  for (const observation of [{ unpublished: false }, { unpublished: undefined }, { pullRequest: '42' }]) {
    roles.length = 0;
    const pending = await run({ chain: [entry], slots: [] }, {
      claims: { ...observed, prs: [{ ...facts, ...observation }] }, verify, child: runFix,
    });
    assert.equal(pending.calls.children[0].childArgs.standalone, undefined);
    assert.deepEqual(roles, []);
    assert.equal(pending.result.handoff.action, 'resume-pr-fix');
    assert.equal(pending.result.handoff.current.pr, observation.pullRequest ?? null);
  }
});
