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
    pipeline: (items, step) => Promise.all(items.map(step)),
    parallel: (steps) => Promise.all(steps.map((step) => step())),
    workflow: async () => null, phase: () => {}, log: () => {},
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', source)(...Object.values(hooks), args);
  return { result, calls };
}

const HEAD = 'a'.repeat(40);
const ASKS = [/local-proof\.mjs run --out <file outside the repository> --base <train> --affected/, /final committed head/, /see each new test fail/, /acceptance checks before the code/];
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
