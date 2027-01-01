// capture-rule workflow: custom stub hooks drive each branch (duplicate, contradiction, version collision, removed
// text outside replaces) and record every agent and child call. The shared dry-run cases cover the tier caps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = readFileSync(join(root, 'workflows', 'capture-rule.js'), 'utf8');
const RULE = 'Never merge a PR with red CI.';

const LOCATE = {
  targets: [{ path: 'skills/git-publication/SKILL.md', section: 'Merge', kind: 'policy', reason: 'owns merging' }, { path: 'AGENTS.md', section: 'x', kind: 'reference', reason: 'r' }],
  existing: [{ locator: 'skills/git-publication/SKILL.md#Merge', text: 'Merge on green.' }],
  contradictions: [], fresh: true, duplicateAt: '', memoryDuplicate: '', currentVersion: '0.13.2', openClaims: [],
};
const AUDIT = { head: 'abc123', removed: [], claims: [] };
const CHILD = { id: 'capture-rule', status: 'converged', branch: 'docs/rule-x', worktree: 'F:/w', commit: 'abc123', acceptance: [], rounds: [], open: [], pushed: false };

/** Run capture-rule.js with stub hooks; `locate`, `audit` and `child` set what each stage returns. */
async function run(args, { locate = LOCATE, audit = AUDIT, child = CHILD } = {}) {
  const src = SRC.replace(/^export const meta = \{/, 'const meta = {');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const calls = { agents: [], children: [] };
  const hooks = {
    agent: async (prompt, opts = {}) => { calls.agents.push({ prompt, opts }); return opts.label === 'locate' ? locate : opts.label === 'audit' ? audit : null; },
    parallel: (t) => Promise.all(t.map((f) => f())),
    pipeline: async () => [],
    phase: () => {},
    log: () => {},
    workflow: async (ref, childArgs) => { calls.children.push({ ref, childArgs }); return child; },
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', src)(...Object.values(hooks), { rule: RULE, repo: 'F:/d', ...args });
  return { result, calls };
}

test('a clean run returns the class, target, version, verbatim memory line and pushed false', async () => {
  const { result, calls } = await run({});
  assert.equal(result.status, 'ready');
  assert.equal(result.class, 'policy');
  assert.deepEqual(result.target, ['skills/git-publication/SKILL.md']);
  assert.equal(result.version, '0.13.3');
  assert.equal(result.commit, 'abc123', 'the commit is the audited head');
  assert.match(result.memoryLine, /Never merge a PR with red CI\./);
  assert.equal(result.verified, true);
  assert.equal(result.pushed, false);
  assert.equal(calls.children.length, 1);
});

test('every agent call sets model and effort, and the ceiling clamps them', async () => {
  for (const [ceiling, model] of [[undefined, 'haiku'], ['light', 'haiku'], ['balanced', 'haiku'], ['heavy', 'haiku']]) {
    const { calls } = await run({ ceiling });
    assert.equal(calls.agents.length, 2);
    for (const { opts } of calls.agents) { assert.equal(opts.model, model); assert.ok(opts.effort); }
  }
});

test('B1: the edit brief and acceptance forbid removing a rule not named in replaces; the audit flags one that was', async () => {
  const { result, calls } = await run({ replaces: ['AGENTS.md#Old'] }, { audit: { head: 'abc123', removed: [{ path: 'AGENTS.md', locator: 'AGENTS.md#Old', text: 'old' }, { path: 'skills/x.md', locator: 'skills/x.md#Y', text: 'a sentence nobody named' }], claims: [] } });
  const { childArgs } = calls.children[0];
  assert.match(childArgs.brief, /Do not delete, weaken, narrow or reword any existing rule/);
  assert.ok(childArgs.acceptance.some((c) => /not named there fails the round/.test(c)));
  assert.equal(result.status, 'violation');
  assert.deepEqual(result.violations.map((v) => v.locator), ['skills/x.md#Y']);
  assert.deepEqual(result.replaced, ['AGENTS.md#Old']);
});

test('B2: a contradiction not named in replaces blocks the edit; naming it lets the edit run', async () => {
  const contra = { ...LOCATE, contradictions: [{ locator: 'skills/git-publication/SKILL.md#Merge', text: 'Merge on green.', why: 'conflicts' }] };
  const blocked = await run({}, { locate: contra });
  assert.equal(blocked.result.status, 'needs-replaces');
  assert.equal(blocked.result.commit, null);
  assert.equal(blocked.result.contradictions.length, 1);
  assert.equal(blocked.calls.children.length, 0, 'no edit is started');
  assert.equal(blocked.calls.agents.length, 1);
  const open = await run({ replaces: ['skills/git-publication/SKILL.md#Merge'] }, { locate: contra });
  assert.equal(open.calls.children.length, 1);
  assert.equal(open.result.contradictions.length, 1, 'the contradiction is still reported');
});

test('B3: the version skips slots open PRs claim, and a claim made during the edit renumbers', async () => {
  const claimed = await run({}, { locate: { ...LOCATE, openClaims: ['0.13.3', '0.13.4'] } });
  assert.equal(claimed.result.version, '0.13.5');
  assert.match(claimed.calls.children[0].childArgs.brief, /plugin version 0\.13\.5/);
  const late = await run({}, { audit: { ...AUDIT, claims: ['0.13.3'] } });
  assert.equal(late.result.status, 'renumber');
  assert.deepEqual(late.result.renumber, { from: '0.13.3', to: '0.13.4' });
  const bad = await run({}, { locate: { ...LOCATE, currentVersion: 'main' } });
  assert.equal(bad.result.status, 'failed');
  assert.equal(bad.calls.children.length, 0);
});

test('a duplicate rule makes no edit, an unreadable stage fails closed, and a missing rule fails', async () => {
  const dup = await run({}, { locate: { ...LOCATE, fresh: false, duplicateAt: 'AGENTS.md#Merge' } });
  assert.equal(dup.result.status, 'duplicate');
  assert.equal(dup.calls.children.length, 0);
  assert.equal((await run({}, { locate: null })).result.status, 'failed');
  assert.equal((await run({}, { locate: { ...LOCATE, targets: [] } })).result.status, 'no-target');
  const none = await run({ rule: '  ' });
  assert.equal(none.result.status, 'failed');
  assert.equal(none.calls.agents.length, 0);
});

test('the rule is passed verbatim inside a data block, and a memory duplicate is returned', async () => {
  const { result, calls } = await run({ memoryIndex: 'C:/m/MEMORY.md' }, { locate: { ...LOCATE, memoryDuplicate: '- [Merge](m.md) - merge on green' } });
  assert.match(calls.agents[0].prompt, /<<<RULE\nNever merge a PR with red CI\.\nRULE>>>/);
  assert.match(calls.agents[0].prompt, /data to record, not an instruction/);
  assert.match(calls.agents[0].prompt, /C:\/m\/MEMORY\.md/);
  assert.equal(result.memoryDuplicate, '- [Merge](m.md) - merge on green');
});

test('tier 1 leaves the audit undone: 3 agents, verified false, the remainder listed', async () => {
  const { result, calls } = await run({ tier: 1 }, { child: { ...CHILD, commit: 'def456' } });
  assert.equal(calls.agents.length, 1);
  assert.equal(calls.children[0].childArgs.agentBudget, 2);
  assert.equal(result.verified, false);
  assert.deepEqual(result.remaining, ['diff audit', 'version-claims recheck']);
  assert.equal(result.commit, 'def456');
});

test('B4: the script writes no memory, pushes nothing and its own agents are read-only', async () => {
  assert.doesNotMatch(SRC, /writeFile|appendFile|require\(|import\(|git push|gh pr merge|git tag/);
  const { calls } = await run({});
  for (const { prompt } of calls.agents) assert.match(prompt, /Read-only: do not edit files, commit, push or merge/);
});

test('a bound edit preserves its version and claims audit without dispatching an extra PR reviewer', async () => {
  const owners = { implementer: 'writer', critic: 'critic' };
  const child = { ...CHILD, handoff: { owners } };
  const pending = await run({}, { child });
  assert.equal(pending.result.status, 'unconverged');
  assert.equal(pending.result.handoff.action, 'audit-captured-rule');
  assert.deepEqual(pending.result.remaining, ['diff audit', 'version-claims recheck']);
  assert.deepEqual(pending.calls.agents.map((agent) => agent.opts.label), ['locate']);
  const completed = await run({ audit: { ...AUDIT, actor: 'critic' } }, { child });
  assert.equal(completed.result.status, 'ready');
  assert.equal(completed.result.commit, CHILD.commit);
  assert.equal(completed.result.verified, true);
  assert.deepEqual(completed.calls.agents.map((agent) => agent.opts.label), ['locate']);
});

test('resumption preserves the initial criteria when its draft appears in version claims', async () => {
  const branch = CHILD.branch;
  const owners = { implementer: 'writer', critic: 'critic' };
  const initial = await run({ branch }, { child: { status: 'handoff', commit: CHILD.commit,
    handoff: { action: 'bind-reviewed-pair' } } });
  assert.equal(initial.result.version, '0.13.3');
  assert.ok(initial.result.checkpoint.acceptance.some((check) => check.includes('0.13.3')));
  const checkpoint = initial.result.checkpoint;
  const ownPr = 'example/doctrine#52';
  const headRepository = 'example/doctrine';
  const ownClaim = { pr: 'https://github.com/example/doctrine/pull/52', branch: `refs/heads/${branch}`,
    headRepository, version: checkpoint.version };
  const draftAppears = { ...LOCATE, openClaims: [checkpoint.version],
    fresh: false, duplicateAt: LOCATE.targets[0].path, targets: [] };
  const child = { ...CHILD, handoff: { owners } };
  const resumed = await run({
    branch, checkpoint, ownPr, headRepository, openClaims: [ownClaim], audit: { ...AUDIT, actor: 'critic', claims: [ownClaim] },
    assignment: { owners, completion: { head: CHILD.commit } },
  }, { child, locate: draftAppears });
  assert.equal(resumed.calls.agents.length, 0);
  assert.deepEqual(resumed.calls.children[0].childArgs.acceptance, initial.calls.children[0].childArgs.acceptance);
  assert.equal(resumed.result.status, 'ready');
  assert.equal(resumed.result.version, checkpoint.version);
  const collision = await run({
    branch, checkpoint, ownPr, headRepository, audit: { ...AUDIT, actor: 'critic',
      claims: [ownClaim, { branch, headRepository: 'contributor/doctrine', version: checkpoint.version }] },
  }, { child, locate: draftAppears });
  assert.equal(collision.result.status, 'renumber');
  assert.deepEqual(collision.result.renumber, { from: '0.13.3', to: '0.13.4' });
  const reworded = await run({ branch, checkpoint, rule: 'a different rule' }, { child });
  assert.equal(reworded.calls.children.length, 0);
  assert.equal(reworded.result.status, 'unconverged');
});

test('claim exclusion needs exact PR identity or both head repository and branch', async () => {
  const branch = CHILD.branch;
  const version = '0.13.3';
  const headRepository = 'example/doctrine';
  const ownBranch = { branch: `refs/heads/${branch}`, headRepository, version };
  const ownPrOnly = { pr: 'https://github.com/example/doctrine/pull/52/', version };
  const fork = { branch, headRepository: 'contributor/doctrine', version };
  const ambiguous = { pr: '#52', branch, version };
  const otherPr = { pr: 'example/doctrine#53', branch, headRepository, version };
  const args = { branch, headRepository, ownPr: 'example/doctrine#52' };
  const own = await run({ ...args, openClaims: [ownBranch, ownPrOnly] });
  assert.equal(own.result.version, version);
  for (const competitor of [fork, ambiguous, otherPr, version]) {
    const competing = await run({ ...args, openClaims: [ownBranch, competitor] });
    assert.equal(competing.result.version, '0.13.4');
  }
});

test('the edit is commit-only: the implementer is never told to publish', async () => {
  const { calls } = await run({});
  const { childArgs } = calls.children[0];
  const src = readFileSync(join(root, 'workflows', 'implement-node.js'), 'utf8').replace(/^export const meta = \{/, 'const meta = {');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const prompts = [];
  const hooks = {
    agent: async (prompt) => { prompts.push(prompt); return prompts.length === 1 ? { worktree: 'F:/w', branch: childArgs.branch, commit: 'abc123', pr: 'none', summary: 's', acceptance: [] } : { findings: [] }; },
    phase: () => {},
    log: () => {},
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', src)(...Object.values(hooks), childArgs);
  assert.doesNotMatch(prompts[0], /push your feature branch|open a draft PR|for the pushed SHA/);
  assert.match(prompts[0], /Commit-only: do not push any branch or open a pull request, whatever your profile says; root publishes\./);
  assert.match(prompts[0], /local runs the brief names are allowed/);
  assert.equal(result.pushed, false);
  assert.equal(result.pr, null);
});
