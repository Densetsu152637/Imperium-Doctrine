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
async function run(args, { facts, verdicts = {}, triageClass = 'real', triageGroups = () => [], triageThrows = false, rootConfirmed = true } = {}) {
  const seen = { agents: [], children: [] };
  const hooks = {
    agent: async (prompt, opts = {}) => {
      seen.agents.push(opts);
      if (opts.label?.startsWith('facts:')) return { prs: facts[args.repos.find((repo) => repo.slug === opts.label.slice(6)).name] || [] };
      return null;
    },
    parallel: (t) => Promise.all(t.map((f) => f())),
    pipeline: (items, ...stages) => Promise.all(items.map(async (item, i) => { let r = item; for (const s of stages) r = await s(r, item, i); return r; })),
    phase: () => {},
    log: () => {},
    workflow: async (name, input) => {
      seen.children.push({ name, input });
      if (triageThrows) throw new Error('boom');
      return { groups: triageGroups(input), checks: input.pullRequests.flatMap((pr) => pr.checks.map((c) => ({ name: c.name, checkId: c.checkId, repo: pr.repo, pr: pr.pr, head: pr.head, class: typeof triageClass === 'function' ? triageClass(c) : triageClass, signature: 'sig', cause: 'c' }))) };
    },
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const records = Object.fromEntries(Object.entries(verdicts).map(([key, verdict]) => {
    const [label, id] = key.split('#');
    const repository = args.repos.find((repo) => repo.name === label);
    const observed = facts[label].find((item) => String(item.n) === id);
    return [`${repository.slug}#${id}`, { owners: { critic: `critic-${id}` },
      dependencyReview: { ...verdict, critic: `critic-${id}`, head: observed.headSha, rootConfirmed } }];
  }));
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', SRC)(...Object.values(hooks), { ...args, triageRecords: { ...records, ...args.triageRecords } });
  return { result, seen };
}

const REPOS = [{ name: 'R', slug: 'o/R', base: 'main', path: 'F:/R' }];
const HEAD = 'a'.repeat(40);
const pr = (n, over = {}) => ({ n, title: `pr${n}`, labels: [], mergeable: 'MERGEABLE', behind: 0, headSha: HEAD, headBranch: 'topic/x', lastRunHeadSha: HEAD, files: [`f${n}`], dependency: false, bump: 'none', dataFormat: false, checks: [{ name: 'test', os: 'linux', state: 'success' }], ...over });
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
  assert.deepEqual(r.seen.children[0].input.pullRequests.map((pr) => [pr.repo, pr.pr, pr.head, pr.checks.length]),
    [['o/R', '5', HEAD, 2], ['o/R', '6', HEAD, 2]]);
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
  assert.deepEqual(r.result.chains, [[{ repo: 'o/R', n: 9 }, { repo: 'o/R', n: 10 }]]);
});

test('deps mode applies only recorded dependency verdicts and retains the major data-format flag', async () => {
  const facts = { R: [pr(20, { dependency: true, bump: 'patch' }), pr(21, { dependency: true, bump: 'major', dataFormat: true }), pr(22, { dependency: true, bump: 'minor' })] };
  const r = await run({ repos: REPOS, mode: 'deps' }, { facts, verdicts: { 'R#22': { verdict: 'close', reason: 'superseded' } } });
  assert.deepEqual(r.seen.agents.map((options) => options.label), ['facts:o/R']);
  assert.equal(find(r, 20).action, 'park');
  assert.deepEqual(r.result.closeCandidates, [{ repo: 'o/R', n: 22, reason: 'superseded' }]);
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
  assert.ok(r.result.unverified.some((u) => /not swept: o\/S/.test(u)));
});

test('every agent call sets model and effort', () => {
  const calls = SRC.match(/\bagent\(/g) || [];
  assert.equal(calls.length, 1);
  assert.equal((SRC.match(/\bmodel: modelFor\(/g) || []).length, calls.length);
  assert.equal((SRC.match(/\beffort: /g) || []).length, calls.length);
});

test('a triage-ci that fails parks the failing PRs and is listed as unverified', async () => {
  const p = pr(40, { checks: [{ name: 'a', os: 'linux', state: 'failure' }] });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageThrows: true });
  assert.equal(find(r, 40).class, 'unknown');
  assert.equal(find(r, 40).action, 'park');
  assert.ok(r.result.unverified.some((u) => /triage-ci failed; 1 failing checks unclassified/.test(u)));
  assert.equal(r.result.verified, false);
});

test('tier 3 leaves an unconfirmed dependency verdict with the assigned critic and root', async () => {
  const facts = { R: [pr(50, { dependency: true, bump: 'patch' })] };
  const r = await run({ repos: REPOS, mode: 'deps', tier: 3 }, {
    facts, verdicts: { 'R#50': { verdict: 'close', reason: 'superseded' } }, rootConfirmed: false,
  });
  assert.equal(find(r, 50).action, 'park');
  assert.deepEqual(r.seen.agents.map((options) => options.label), ['facts:o/R']);
  assert.equal(r.result.triageHandoffs[0].critic, 'critic-50');
  assert.equal(r.result.triageHandoffs[0].head, HEAD);
});

// act-fallback (node /8b): a hosted outage on the current head, not required by branch protection, with no failed act rehearsal.
const outage = (over = {}) => [{ name: 'test', os: 'linux', state: 'failure', outageCause: 'runner outage', required: false, ...over }];

test('a PR whose hosted checks did not run for a recorded runner outage returns act-fallback, with triage-ci called once', async () => {
  const p = pr(60, { checks: outage() });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageClass: 'infra' });
  assert.equal(find(r, 60).action, 'act-fallback');
  assert.equal(find(r, 60).class, 'infra');
  assert.match(find(r, 60).evidence, /runner outage.*not yet run/);
  assert.equal(r.seen.children.length, 1);
  assert.equal(r.result.pushed, false);
});

test('a failed local act rehearsal of the same head means the failure reproduces, so no act-fallback', async () => {
  const p = pr(61, { checks: outage() });
  const r = await run({ repos: REPOS, actRehearsals: [{ repo: 'R', n: 61, head: HEAD, passed: false }] }, { facts: { R: [p] }, triageClass: 'real' });
  assert.notEqual(find(r, 61).action, 'act-fallback');
  assert.equal(find(r, 61).action, 'fix-round');
});

test('a passed local act rehearsal of the same head is recorded in the evidence', async () => {
  const p = pr(62, { checks: outage() });
  const r = await run({ repos: REPOS, actRehearsals: [{ repo: 'R', n: 62, head: HEAD, passed: true }] }, { facts: { R: [p] }, triageClass: 'infra' });
  assert.equal(find(r, 62).action, 'act-fallback');
  assert.match(find(r, 62).evidence, /passed/);
});

test('a check required by branch protection never takes act-fallback', async () => {
  const p = pr(63, { checks: outage({ required: true }) });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageClass: 'infra' });
  assert.equal(find(r, 63).action, 'rerun');
});

test('a failure with no recorded outside cause never takes act-fallback', async () => {
  const p = pr(64, { checks: outage({ outageCause: '' }) });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageClass: 'real' });
  assert.equal(find(r, 64).action, 'fix-round');
});

test('a stale head with a recorded outage never takes act-fallback', async () => {
  const p = pr(65, { lastRunHeadSha: 'old', checks: outage() });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageClass: 'infra' });
  assert.notEqual(find(r, 65).action, 'act-fallback');
});

test('a mixed PR with one real failure and one outage never takes act-fallback', async () => {
  const p = pr(66, { checks: [...outage(), { name: 'lint', os: 'linux', state: 'failure', outageCause: '', required: false }] });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageClass: 'real' });
  assert.equal(find(r, 66).action, 'fix-round');
});

test('same-name OS jobs use different backlog identities and retain their own classifications', async () => {
  const p = pr(75, { checks: [
    { checkId: 'gha-41', name: 'unit', os: 'ubuntu', state: 'failure', url: 'https://example.invalid/job/41' },
    { checkId: 'gha-42', name: 'unit', os: 'windows', state: 'failure', url: 'https://example.invalid/job/42' },
  ] });
  const r = await run({ repos: REPOS }, { facts: { R: [p] }, triageClass: (job) => job.os === 'ubuntu' ? 'real' : 'infra' });
  const checks = r.seen.children[0].input.pullRequests[0].checks;
  assert.equal(checks[0].name, checks[1].name);
  assert.notEqual(checks[0].checkId, checks[1].checkId);
  assert.match(find(r, 75).evidence, /unit \(ubuntu\): real.*unit \(windows\): infra/);
});

test('backlog routes a single release-head failure only to an authorized train fixer', async () => {
  const failure = [{ checkId: 'job1', name: 'unit', os: 'linux', state: 'failure' }];
  const facts = { R: [pr(81, { headBranch: 'release/0.17.1', checks: failure })] };
  const held = await run({ repos: REPOS }, { facts });
  assert.equal(find(held, 81).action, 'park');
  const reviewed = await run({ repos: REPOS }, { facts, triageGroups: ({ pullRequests }) => {
    const p = pullRequests[0];
    return [{ repo: p.repo, pr: p.pr, head: p.head, class: 'real', checkIds: p.checks.map((job) => job.checkId),
      route: { action: 'resume-train-fixer', role: 'train-implementer', owner: 'train-worker' } }];
  } });
  assert.equal(find(reviewed, 81).action, 'resume-train-fixer');
  const node = await run({ repos: [{ ...REPOS[0], base: 'release/0.17.1' }] }, {
    facts: { R: [pr(82, { headBranch: 'topic/fix', checks: failure })] },
  });
  assert.equal(find(node, 82).action, 'fix-round');
});
