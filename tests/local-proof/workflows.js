// The built-in workflows under merge evidence: what the prompts ask for and how the backlog sweep decides.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const AsyncFunction = (async () => {}).constructor;

async function script(name, args, answer) {
  const source = fs.readFileSync(path.join(ROOT, 'workflows', name + '.js'), 'utf8').replace(/^export const meta/m, 'const meta');
  const calls = [];
  const hooks = {
    agent: async (prompt, options) => { calls.push({ prompt, options }); return answer(prompt, options); },
    pipeline: (items, ...steps) => Promise.all(items.map((item) => steps.reduce(async (value, step) => step(await value, item), item))),
    parallel: (steps) => Promise.all(steps.map((step) => step())),
    workflow: async () => null, phase: () => {}, log: () => {},
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', source)(...Object.values(hooks), args);
  return { result, calls };
}

const HEAD = 'a'.repeat(40);
const ASKS = [/Local Rust CI cache.+exact routes.+local-proof\.mjs run/, /local-proof\.mjs run --out <file outside the repository> --base <train> --affected/, /final committed head/, /see each new test fail/, /acceptance checks before the code/];
const done = { worktree: 'w', branch: 'b', commit: HEAD, pr: 'p', summary: 's', acceptance: [], receipt: 'RECEIPT-PATH' };
const implement = (extra = {}) => script('implement-node', { id: 'N', brief: 'do', branch: 'b', ...extra },
  (_, o) => (o.agentType === 'doctrine:implementer' ? done : { findings: [] }));
const fix = (extra = {}) => script('fix-round', { branch: 'b', head: HEAD, check: { name: 't', log: 'boom' }, standalone: true, classification: { class: 'real', head: HEAD, cause: 'c', excerpt: 'e' }, ...extra },
  (_, o) => (o.agentType === 'doctrine:implementer' ? done : { findings: [] }));

test('implement-node asks for the receipt and gives it to the critic', async () => {
  const { calls } = await implement();
  for (const want of ASKS) assert.match(calls[0].prompt, want);
  assert.ok(calls[0].options.schema.properties.receipt);
  assert.match(calls[1].prompt, /receipt is RECEIPT-PATH/);
  assert.match(calls[1].prompt, new RegExp(`verify <receipt> --head ${HEAD}`));
});

test('fix-round asks for the receipt and gives it to the critic', async () => {
  const { calls } = await fix();
  for (const want of ASKS) assert.match(calls[0].prompt, want);
  assert.ok(calls[0].options.schema.properties.receipt);
  assert.match(calls[1].prompt, /receipt is RECEIPT-PATH/);
  const bound = await script('fix-round', { branch: 'b', pr: '1', head: HEAD, check: { name: 't', log: 'boom' }, classification: { class: 'real', head: HEAD, cause: 'c', excerpt: 'e' } }, () => null);
  for (const want of ASKS) assert.match(bound.result.handoff.evidence.implementerBrief, want);
  assert.match(bound.result.handoff.evidence.criticBrief, /local-proof\.mjs verify/);
});

test('a machine that may not build is asked for no local run', async () => {
  for (const { calls } of [await implement({ noBuilds: true }), await fix({ noBuilds: true })]) {
        for (const call of calls) assert.doesNotMatch(call.prompt, /local-proof/);
    assert.match(calls[0].prompt, /independently authorized local Rust check.+local-rust-cache\.mjs/);
  }
});

const pending = [{ name: 'gate', state: 'pending' }];
const pr = (over = {}) => ({ n: 1, labels: [], mergeable: 'MERGEABLE', behind: 0, headSha: HEAD, headBranch: 'node/x', baseBranch: 'release/1.2.0', lastRunHeadSha: HEAD, files: [], checks: pending, ...over });
const proof = { head: HEAD, critic: 'c1', receiptVerified: true, converged: true, ordinary: true };
async function sweep({ facts = pr(), record = proof, evidence = 'local-proof', owners = { implementer: 'i1', critic: 'c1' }, args = {} } = {}) {
  const { result } = await script('pr-backlog-sweep', {
    repos: [{ name: 'r', slug: 'o/r', path: '.', base: 'main', mergeEvidence: evidence }],
    securityLabels: ['security'],
    triageRecords: { 'o/r#1': { owners, localProof: record } },
    ...args,
  }, () => ({ prs: [facts] }));
  return result.prs[0];
}

test('under local-proof a verified receipt and a converged critic merge without waiting', async () => {
  for (const checks of [pending, [], [{ name: 'gate', state: 'success' }]]) {
    const row = await sweep({ facts: pr({ checks }) });
    assert.deepStrictEqual([row.class, row.action], ['proof', 'merge-local-proof'], JSON.stringify(checks));
  }
});

test('anything short of that is decided as under hosted-ci', async () => {
  const short = {
    'hosted-ci setting': { evidence: 'hosted-ci' },
    'no setting given': { evidence: null },
    'receipt not verified': { record: { ...proof, receiptVerified: false } },
    'receipt for another head': { record: { ...proof, head: 'b'.repeat(40) } },
    'critic not converged': { record: { ...proof, converged: false } },
    'not confirmed ordinary': { record: { ...proof, ordinary: undefined } },
    'not the recorded critic': { record: { ...proof, critic: 'other' } },
    'critic is the implementer': { owners: { implementer: 'c1', critic: 'c1' } },
    'no record': { record: null },
    'security label': { facts: pr({ labels: ['Security'] }) },
    'into main': { facts: pr({ baseBranch: 'main' }) },
    'base unknown': { facts: pr({ baseBranch: undefined }) },
    'a train PR': { facts: pr({ headBranch: 'release/1.1.0' }) },
    'a required check not passed': { facts: pr({ checks: [{ name: 'gate', state: 'pending', required: true }] }) },
  };
  for (const [name, input] of Object.entries(short)) assert.strictEqual((await sweep(input)).action, 'wait', name);
});

test('a red check already visible still blocks a proven pull request', async () => {
  const row = await sweep({ facts: pr({ checks: [{ name: 'gate', state: 'failure' }] }) });
  assert.strictEqual(row.action, 'park');
});

test('in deps mode a proven dependency bump still needs the recorded verdict', async () => {
  const row = await sweep({ facts: pr({ dependency: true, bump: 'patch' }), args: { mode: 'deps' } });
  assert.strictEqual(row.action, 'park');
});

test('the owner file says who follows the setting', () => {
  const owner = fs.readFileSync(path.join(ROOT, 'skills/git-publication/SKILL.md'), 'utf8');
  assert.match(owner, /`pr-backlog-sweep` follows the setting/);
  assert.match(owner, /`scripts\/merge-train\.mjs` still requires green hosted checks[^\n]*Imperium-Tools/);
});

test('a record that does not confirm the change ordinary makes it security work', async () => {
  const green = pr({ checks: [{ name: 'gate', state: 'success' }] });
  for (const ordinary of [false, undefined, null, 'yes']) {
    const row = await sweep({ facts: green, record: { ...proof, ordinary } });
    assert.strictEqual(row.action, 'hand-merge-security', String(ordinary));
  }
  assert.strictEqual((await sweep({ facts: green, record: null })).action, 'merge-train');
});

const twins = (args = {}) => {
  const owners = { implementer: 'i1', critic: 'c1' };
  return script('pr-backlog-sweep', {
    repos: [{ name: 'r', slug: 'one/r', path: '1', mergeEvidence: 'local-proof' }, { name: 'r', slug: 'two/r', path: '2', mergeEvidence: 'hosted-ci' }],
    triageRecords: { 'one/r#1': { owners, localProof: proof }, 'two/r#1': { owners, localProof: proof } },
    ...args,
  }, (_, o) => ({ prs: [pr({ files: ['a'] })] }));
};

test('two repositories of one name keep their own setting, rows and order', async () => {
  const { result, calls } = await twins();
  assert.deepStrictEqual(result.prs.map((row) => [row.repo, row.action, row.after]), [['one/r', 'merge-local-proof', []], ['two/r', 'wait', []]]);
  assert.deepStrictEqual(calls.map((call) => call.options.label), ['facts:one/r', 'facts:two/r']);
  assert.deepStrictEqual(result.chains, []);
});

test('a repository is named by owner/name, or by its name only when no other has it', async () => {
  assert.deepStrictEqual((await twins({ prs: [{ repo: 'two/r', n: 1 }] })).result.prs.map((row) => row.repo), ['two/r']);
  const vague = (await twins({ prs: [{ repo: 'r', n: 1 }] })).result;
  assert.deepStrictEqual(vague.prs, []);
  assert.match(vague.unverified.join('\n'), /"r" names more than one repository/);
  const outage = { name: 'gate', state: 'failure', outageCause: 'billing', required: false };
  const { result } = await script('pr-backlog-sweep', { repos: [{ name: 'r', slug: 'o/r', path: '.' }], actRehearsals: [{ repo: 'r', n: 1, head: HEAD, passed: false }] }, () => ({ prs: [pr({ checks: [outage] })] }));
  assert.notStrictEqual(result.prs[0].action, 'act-fallback');
});

const green = () => pr({ checks: [{ name: 'gate', state: 'success' }] });
const owners = { implementer: 'i1', critic: 'c1' };
const sweepAs = (repos, triageRecords, facts = green(), args = {}) => script('pr-backlog-sweep', { repos, triageRecords, ...args }, () => ({ prs: [facts] }));
const listing = (slug, mergeEvidence = 'local-proof') => ({ name: 'r', slug, path: '.', mergeEvidence });

test('owner/name is compared without case', async () => {
  const { result } = await sweepAs([listing('Own/R')], { 'own/r#1': { owners, localProof: { ...proof, ordinary: false } } });
  assert.deepStrictEqual([result.prs[0].repo, result.prs[0].action], ['Own/R', 'hand-merge-security']);
  const named = await sweepAs([listing('Own/R')], {}, green(), { prs: [{ repo: 'OWN/r', n: 1 }] });
  assert.strictEqual(named.result.prs.length, 1);
  const rehearsal = { n: 1, head: HEAD };
  const failed = await sweepAs([listing('Own/R')], {}, pr({ checks: [{ name: 'g', state: 'failure', outageCause: 'billing', required: false }] }),
    { actRehearsals: [{ ...rehearsal, repo: 'Own/R', passed: true }, { ...rehearsal, repo: 'own/r', passed: false }] });
  assert.notStrictEqual(failed.result.prs[0].action, 'act-fallback');
});

test('on duplicates the strictest setting and the strictest record win', async () => {
  const proved = { owners, localProof: proof };
  for (const repos of [[listing('o/r'), listing('O/R', 'hosted-ci')], [listing('o/r', 'hosted-ci'), listing('O/R')]]) {
    const { result, calls } = await sweepAs(repos, { 'o/r#1': proved }, pr());
    assert.deepStrictEqual(result.prs.map((row) => row.action), ['wait']);
    assert.strictEqual(calls.length, 1);
  }
  const doubted = { owners, localProof: { ...proof, ordinary: false } };
  for (const records of [{ 'o/r#1': proved, 'O/R#1': doubted }, { 'o/r#1': doubted, 'O/R#1': proved }]) {
    assert.strictEqual((await sweepAs([listing('o/r')], records)).result.prs[0].action, 'hand-merge-security');
  }
  const unproved = { 'o/r#1': proved, 'O/R#1': { owners, localProof: { ...proof, converged: false } } };
  assert.strictEqual((await sweepAs([listing('o/r')], unproved, pr())).result.prs[0].action, 'wait');
});

test('a record that matches no listed pull request is reported', async () => {
  const { result } = await sweepAs([listing('o/r')], { 'o/other#1': { owners } }, green(), { actRehearsals: [{ repo: 'o/r', n: 9, head: HEAD, passed: false }] });
  assert.match(result.unverified.join('\n'), /o\/other#1: .*matches no listed pull request/);
  assert.match(result.unverified.join('\n'), /o\/r#9: .*matches no listed pull request/);
  assert.strictEqual(result.verified, false);
});

const node = (id, repo, over = {}) => ({ id, title: id, repo, status: 'pending', deps: [], gated: false, gate: '', acceptance: ['a'], brief: 'b', security: false, ...over });
async function roadmap(given) {
  const { contentOf } = await import('../../scripts/swarm-train/plan-review.mjs');
  const args = { ...given, planReview: { nodes: given.nodes.map((n) => ({ id: n.id, revision: contentOf(n), verdict: 'pass' })) } };
  const inputs = [];
  const source = fs.readFileSync(path.join(ROOT, 'workflows', 'swarm-roadmap.js'), 'utf8').replace(/^export const meta/m, 'const meta');
  const hooks = { agent: async () => null, pipeline: async () => [], parallel: async () => [], phase: () => {}, log: () => {},
    workflow: async (_, input) => { inputs.push(input); return { id: input.id, status: 'converged', branch: input.branch }; },
    budget: { total: null, spent: () => 0, remaining: () => Infinity } };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', source)(...Object.values(hooks), args);
  return { result, inputs };
}

test('swarm-roadmap reads repository names without case and refuses one name for two checkouts', async () => {
  const { result, inputs } = await roadmap({ nodes: [node('A', 'Own/R'), node('B', 'own/r')], writers: { 'own/r': 1, 'OWN/R': 2 }, repos: { 'OWN/r': '/x' }, repoKeys: { 'own/R': 'own/r' } });
  assert.strictEqual(result.size.servable, 2);
  assert.ok(inputs.length >= 2 && inputs.every((input) => input.repo === '/x' && input.repoKey === 'own/r'));
  assert.deepStrictEqual(inputs.slice(0, 2).map((input) => input.id), ['A', 'A'], 'one writer: the retry of A runs before B');
  const twins = await roadmap({ nodes: [node('A', 'r', { root: '/1' }), node('B', 'R', { root: '/2' })] });
  assert.strictEqual(twins.inputs.length, 0);
  assert.match(twins.result.blocked[0].reason, /more than one checkout/);
});

const review = (args) => script('swarm-review', args, (_, o) => (o.label.startsWith('review:') ? { coverage: 'all', findings: [] } : o.label.startsWith('scout:') ? { partitions: [], skipped: [] } : null));

test('swarm-review keeps repositories of one name apart and reports a partition it cannot place', async () => {
  const { calls } = await review({ repos: ['/1/app', '/2/App'] });
  assert.deepStrictEqual(calls.map((call) => call.options.label).filter((label) => label.startsWith('scout:')), ['scout:/1/app', 'scout:/2/App']);
  for (const tier of [1, 2]) {
    const { result, calls: made } = await review({ tier, repos: ['/1/app', '/2/app'], partitions: [{ id: 'p1', repo: 'app', scope: 's', sec: false }] });
    assert.match(result.coverage.skipped.join('\n'), /p1: .*no single listed repository/);
    assert.ok(!made.some((call) => call.options.label === 'review:p1'));
  }
  const cased = await review({ tier: 1, repos: ['/1/App'], partitions: [{ id: 'p1', repo: 'app', scope: 's', sec: false }] });
  assert.match(cased.calls[0].prompt, /\/1\/App/);
});
