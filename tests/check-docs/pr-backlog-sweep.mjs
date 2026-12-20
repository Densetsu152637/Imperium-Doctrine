// pr-backlog-sweep: routing rules, run with scripted agents and a stub child triage-ci.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = readFileSync(join(root, 'workflows', 'pr-backlog-sweep.js'), 'utf8').replace(/^export const meta = \{/, 'const meta = {');
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

/** Run the script; `facts` is what the explorer returns per repo, `verdicts` maps "repo#n" to a dependency verdict. */
async function run(args, { facts, verdicts = {}, triageClass = 'real', triageThrows = false, refuteNull = false } = {}) {
  const seen = { agents: [], children: [] };
  const hooks = {
    agent: async (prompt, opts = {}) => {
      seen.agents.push(opts);
      if (opts.label?.startsWith('facts:')) return { prs: facts[opts.label.slice(6)] || [] };
      if (opts.label?.startsWith('bump:')) return verdicts[opts.label.slice(5)] || { verdict: 'merge', reason: 'ok' };
      if (opts.label?.startsWith('refute:')) return refuteNull ? null : { agree: true, reason: 'ok' };
      return null;
    },
    parallel: (t) => Promise.all(t.map((f) => f())),
    pipeline: (items, ...stages) => Promise.all(items.map(async (item, i) => { let r = item; for (const s of stages) r = await s(r, item, i); return r; })),
    phase: () => {},
    log: () => {},
    workflow: async (name, input) => {
      seen.children.push({ name, input });
      if (triageThrows) throw new Error('boom');
      return { checks: input.checks.map((c) => ({ name: c.name, class: triageClass, signature: 'sig', cause: 'c' })) };
    },
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', SRC)(...Object.values(hooks), args);
  return { result, seen };
}

const REPOS = [{ name: 'R', slug: 'o/R', base: 'main', path: 'F:/R' }];
const pr = (n, over = {}) => ({ n, title: `pr${n}`, labels: [], mergeable: 'MERGEABLE', behind: 0, headSha: 'h', lastRunHeadSha: 'h', files: [`f${n}`], dependency: false, bump: 'none', dataFormat: false, checks: [{ name: 'test', os: 'linux', state: 'success' }], ...over });
const find = (r, n) => r.result.prs.find((p) => p.n === n);

test('a PR green on a stale head is unverified, not green', async () => {
  const r = await run({ repos: REPOS }, { facts: { R: [pr(1, { lastRunHeadSha: 'old' })] } });
  assert.equal(find(r, 1).class, 'stale-green');
  assert.notEqual(find(r, 1).action, 'merge-train');
  assert.ok(r.result.unverified.some((u) => /R#1.*stale head/.test(u)));
  assert.equal(r.result.verified, false);
});

test('a CONFLICTING PR with no checks returns update-branch and is not triaged', async () => {
  const r = await run({ repos: REPOS }, { facts: { R: [pr(2, { mergeable: 'CONFLICTING', lastRunHeadSha: '', checks: [] })] } });
  assert.equal(find(r, 2).action, 'update-branch');
  assert.equal(r.seen.children.length, 0);
});

test('a security-labelled green PR is hand-merged by root', async () => {
  const r = await run({ repos: REPOS, securityLabels: ['Security'] }, { facts: { R: [pr(3, { labels: ['security'] }), pr(4)] } });
  assert.equal(find(r, 3).action, 'hand-merge-security');
  assert.equal(find(r, 4).action, 'merge-train');
  assert.equal(r.result.verified, true);
  assert.equal(r.result.pushed, false);
});

test('triage-ci is called exactly once with every failing check of every PR', async () => {
  const failing = (n) => pr(n, { checks: [{ name: 'a', os: 'linux', state: 'failure' }, { name: 'b', os: 'windows', state: 'failure' }] });
  const r = await run({ repos: REPOS }, { facts: { R: [failing(5), failing(6), pr(7)] } });
  assert.equal(r.seen.children.length, 1);
  assert.equal(r.seen.children[0].input.checks.length, 4);
  assert.equal(find(r, 5).action, 'fix-round');
  assert.equal(find(r, 7).action, 'merge-train');
});

test('an old macOS cancellation is infra by rule and needs no triage', async () => {
  const p = pr(8, { checks: [{ name: 'mac', os: 'macos', state: 'cancelled', ageHours: 30 }] });
  const r = await run({ repos: REPOS }, { facts: { R: [p] } });
  assert.equal(r.seen.children.length, 0);
  assert.equal(find(r, 8).class, 'infra');
  assert.equal(find(r, 8).action, 'rerun');
});

test('PRs that touch the same file are chained in number order', async () => {
  const r = await run({ repos: REPOS }, { facts: { R: [pr(9, { files: ['x', 'y'] }), pr(10, { files: ['y'] }), pr(11, { files: ['z'] })] } });
  assert.deepEqual(find(r, 10).after, [9]);
  assert.deepEqual(find(r, 11).after, []);
  assert.deepEqual(r.result.chains, [[{ repo: 'R', n: 9 }, { repo: 'R', n: 10 }]]);
});

test('deps mode: model by bump size, close candidates and major data-format flag, ceiling caps models', async () => {
  const facts = { R: [pr(20, { dependency: true, bump: 'patch' }), pr(21, { dependency: true, bump: 'major', dataFormat: true }), pr(22, { dependency: true, bump: 'minor' })] };
  const r = await run({ repos: REPOS, mode: 'deps' }, { facts, verdicts: { 'R#22': { verdict: 'close', reason: 'superseded' } } });
  const model = (label) => r.seen.agents.find((o) => o.label === label).model;
  assert.equal(model('bump:R#20'), 'haiku');
  assert.equal(model('bump:R#21'), 'sonnet');
  assert.deepEqual(r.result.closeCandidates, [{ repo: 'R', n: 22, reason: 'superseded' }]);
  assert.equal(find(r, 22).action, 'close');
  assert.ok(r.result.ownerDecisions.some((d) => /R#21.*data format/.test(d)));
  const capped = await run({ repos: REPOS, mode: 'deps', ceiling: 'economy' }, { facts });
  assert.ok(capped.seen.agents.every((o) => o.model === 'haiku'));
});

test('tier 1 sweeps one repository, runs no verdicts and lists the rest as unverified', async () => {
  const repos = [...REPOS, { name: 'S', slug: 'o/S', base: 'main', path: 'F:/S' }];
  const facts = { R: [pr(30, { dependency: true, bump: 'minor' })], S: [pr(31)] };
  const r = await run({ repos, mode: 'deps', tier: 1 }, { facts });
  assert.equal(r.seen.agents.length, 1);
  assert.equal(r.result.verified, false);
  assert.ok(r.result.unverified.some((u) => /not swept: S/.test(u)));
});

test('every agent call sets model and effort', () => {
  const calls = SRC.match(/\bagent\(/g) || [];
  assert.ok(calls.length >= 3);
  assert.equal((SRC.match(/\bmodel: modelFor\(/g) || []).length, calls.length);
  assert.equal((SRC.match(/\beffort: /g) || []).length, calls.length);
});

test('a triage-ci that fails twice parks the failing PRs and is listed as unverified', async () => {
  const p = pr(40, { checks: [{ name: 'a', os: 'linux', state: 'failure' }] });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageThrows: true });
  assert.equal(find(r, 40).class, 'unknown');
  assert.equal(find(r, 40).action, 'park');
  assert.ok(r.result.unverified.some((u) => /triage-ci failed; 1 failing checks unclassified/.test(u)));
  assert.equal(r.result.verified, false);
});

test('tier 3: a failed refuting critic is listed as unverified', async () => {
  const facts = { R: [pr(50, { dependency: true, bump: 'patch' })] };
  const r = await run({ repos: REPOS, mode: 'deps', tier: 3 }, { facts, refuteNull: true });
  assert.ok(r.result.unverified.some((u) => /R#50: refuting critic failed/.test(u)));
});
