// Rule 16 (built-in workflow scripts): the pure-literal meta parser, phase and agentType checks, and the shipped
// library itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLiteral, phaseUses, workflowProblems } from '../../scripts/check-docs/workflow-scripts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const AGENTS = new Set(['critic', 'implementer']);

/** A minimal valid script, with optional overrides of its meta text and body. */
const script = ({ meta, body } = {}) => `export const meta = ${meta ?? `{
  name: 'demo',
  description: 'demo workflow',
  whenToUse: 'testing',
  phases: [{ title: 'Find', detail: 'x' }, { title: 'Fix', detail: 'y' }],
}`}
${body ?? `phase('Find')
const r = await agent('find', { phase: 'Find', agentType: 'doctrine:critic' })
await agent('fix', { phase: 'Fix', agentType: r ? 'doctrine:implementer' : 'doctrine:critic' })
return r`}
`;
const problems = (src) => workflowProblems('workflows/demo.js', src, AGENTS).map(([, m]) => m);

test('parseLiteral accepts pure literals and rejects variables, calls, spreads and interpolation', () => {
  assert.deepEqual(parseLiteral(`{ a: 'x', "b": [1, -2.5, true, null], c: \`t\`, d: { e: 'it\\'s' }, }`).value,
    { a: 'x', b: [1, -2.5, true, null], c: 't', d: { e: "it's" } });
  for (const [src, re] of [
    ['{ a: X }', /variable or call/],
    ["{ a: f('x') }", /variable or call/],
    ['{ ...o }', /spread/],
    ['{ a: [...o] }', /spread/],
    ['{ a: `x${y}` }', /interpolation/],
    ['{ [k]: 1 }', /computed key/],
    ['{ a }', /shorthand/],
  ]) assert.throws(() => parseLiteral(src), re, src);
});

test('phaseUses collects phase() calls and phase options', () => {
  assert.deepEqual(phaseUses("phase('A')\nagent('x', { phase: \"B\" })").map((u) => u.title), ['A', 'B']);
});

test('a valid script has no problems', () => {
  assert.deepEqual(problems(script()), []);
});

test('meta must be a pure literal and first', () => {
  assert.match(problems(script({ meta: "{ name: NAME, description: 'd', whenToUse: 'w', phases: [] }" }))[0], /not a pure literal/);
  assert.match(problems(`// c\n${script()}`)[0], /must begin with/);
});

test('meta fields: name equals stem, one-line description and whenToUse', () => {
  const p = problems(script({ meta: "{ name: 'other', description: 'd', phases: [{ title: 'Find' }, { title: 'Fix' }] }" }));
  assert.ok(p.some((m) => /must equal the file stem/.test(m)), p.join('\n'));
  assert.ok(p.some((m) => /meta\.whenToUse/.test(m)), p.join('\n'));
});

test('phases must match the phase() calls and options both ways', () => {
  const extra = problems(script({ body: "phase('Find')\nphase('Ship')\nawait agent('x', { phase: 'Fix' })" }));
  assert.deepEqual(extra, ['phase "Ship" is not in meta.phases']);
  const unused = problems(script({ body: "phase('Find')" }));
  assert.deepEqual(unused, ['meta phase "Fix" has no phase() call or phase option']);
  assert.ok(problems(script({ body: "phase('Find')\nphase(t)\nawait agent('x', { phase: 'Fix' })" })).some((m) => /literal title/.test(m)));
});

test('agentType must be a doctrine agent literal (or a ternary of two) with an agents/ file', () => {
  const base = "phase('Find')\nawait agent('x', { phase: 'Fix', agentType: ";
  assert.deepEqual(problems(script({ body: `${base}'doctrine:nobody' })` })), ['agentType "doctrine:nobody": no agents/nobody.md']);
  assert.deepEqual(problems(script({ body: `${base}'general-purpose' })` })), ['agentType "general-purpose" must be a doctrine:<agent> type']);
  assert.match(problems(script({ body: `${base}KIND })` }))[0], /must be a 'doctrine:<agent>' literal/);
  assert.deepEqual(problems(script({ body: `${base}x ? 'doctrine:critic' : 'doctrine:ghost' })` })), ['agentType "doctrine:ghost": no agents/ghost.md']);
});

test('the script API excludes imports and clock or random calls, and the body must compile', () => {
  for (const [line, re] of [["import fs from 'node:fs'", /import is not available/], ['const t = Date.now()', /Date\.now/], ['const r = Math.random()', /Math\.random/], ['const d = new Date()', /new Date/], ["const m = await import('x')", /import\(\)/]]) {
    assert.ok(problems(script({ body: `${line}\n${"phase('Find')\nawait agent('x', { phase: 'Fix' })"}` })).some((m) => re.test(m)), line);
  }
  assert.ok(problems(script({ body: "phase('Find')\nawait agent('x', { phase: 'Fix' }" })).some((m) => /does not compile/.test(m)));
});

test('every shipped workflow script passes and plugin.json lists exactly them', () => {
  const agents = new Set(readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));
  const scripts = readdirSync(join(root, 'workflows')).filter((f) => f.endsWith('.js')).sort();
  assert.ok(scripts.length >= 7, scripts.join(', '));
  for (const f of scripts) {
    const src = readFileSync(join(root, 'workflows', f), 'utf8');
    assert.deepEqual(workflowProblems(`workflows/${f}`, src, agents), [], f);
    assert.match(src, /\* args\b[\s\S]*\* returns\b/, `${f}: header comment documents args and returns`);
    assert.doesNotMatch(src, /gh pr merge|gh pr ready|--force/, `${f}: never merges, marks ready or forces`);
    // Only the implementer script tells an agent to push (its own feature branch) and open a draft PR.
    if (f === 'implement-node.js') assert.match(src, /gh pr create --draft/, `${f}: the implementer opens a draft PR`);
    else assert.doesNotMatch(src, /git push|gh pr create/, `${f}: does not push or open PRs itself`);
  }
  const listed = JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8')).workflows.slice().sort();
  assert.deepEqual(listed, scripts.map((f) => `./workflows/${f}`));
});

// --- Dry runs: each shipped script runs against stub hooks whose agents return minimal schema-shaped values (every
// array two items, every boolean true), so the widest paths run; the stub counts agents, children included.

/** A minimal value for a JSON schema: arrays of two items, booleans true, first enum value; an `id` is id<index>, so
 * verdicts match the findings they judge. */
function fake(schema, path = 'v', i = 0) {
  if (schema.enum) return schema.enum[0];
  switch (schema.type) {
    case 'object': return Object.fromEntries(Object.entries(schema.properties || {}).map(([k, s]) => [k, k === 'id' ? `id${i}` : fake(s, `${path}.${k}`, i)]));
    case 'array': return [0, 1].map((j) => fake(schema.items || {}, `${path}${j}`, j));
    case 'boolean': return true;
    case 'number': return 1;
    default: return path;
  }
}

/** Run workflows/<name>.js with stub hooks; returns { agents, result }. */
async function dryRun(name, args, counter = { agents: 0 }, { respond = null, calls = [] } = {}) {
  const src = readFileSync(join(root, 'workflows', `${name}.js`), 'utf8').replace(/^export const meta = \{/, 'const meta = {');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const hooks = {
    agent: async (prompt, opts = {}) => {
      counter.agents++;
      counter.calls?.push({ prompt, opts });
      calls.push({ prompt, opts });
      counter.opts?.push(opts);
      if (counter.agent) return counter.agent(prompt, opts);
      const over = respond ? respond(prompt, opts) : undefined;
      return over !== undefined ? over : opts.schema ? fake(opts.schema) : 'text';
    },
    parallel: (thunks) => Promise.all(thunks.map((t) => Promise.resolve().then(t).catch(() => null))),
    pipeline: (items, ...stages) => Promise.all(items.map(async (item, i) => {
      try { let r = item; for (const st of stages) r = await st(r, item, i); return r; } catch { return null; }
    })),
    phase: () => {},
    log: () => {},
    workflow: async (ref, childArgs) => (counter.children?.push(childArgs), counter.failChildren && name === 'review-fix' ? (() => { throw new Error('child failed'); })() : 0, await dryRun(String(ref).replace(/^doctrine:/, ''), childArgs, counter)).result,
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const fn = new AsyncFunction(...Object.keys(hooks), 'args', src);
  const result = await fn(...Object.values(hooks), args);
  return { agents: counter.agents, result };
}

const NODES = [
  { id: 'N1', title: 'a', repo: 'R1', status: 'pending', deps: [], gated: false, gate: '', acceptance: ['ok'], brief: 'b' },
  { id: 'N2', title: 'b', repo: 'R2', status: 'pending', deps: [], gated: false, gate: '', acceptance: ['ok'], brief: 'b' },
  { id: 'N3', title: 'c', repo: 'R1', status: 'pending', deps: ['N1'], gated: false, gate: '', acceptance: ['ok'], brief: 'b' },
];
const FINDINGS = [
  { id: 'F1', repo: 'R1', location: 'src/a.js:3', title: 't1' },
  { id: 'F2', repo: 'R1', location: 'src/b.js:9', title: 't2' },
  { id: 'F3', repo: 'R2', location: 'lib/c.js:1', title: 't3' },
  { id: 'F4', repo: 'R1', location: 'docs/x.md:1', title: 't4' },
];
const CASES = {
  'swarm-review': [{ repos: ['F:/a', 'F:/b', 'F:/c'] }, { repos: ['F:/a'], partitions: [1, 2, 3, 4].map((k) => ({ id: `a-${k}`, repo: 'a', scope: 's', sec: true })) }],
  'review-changes': [{ repo: 'F:/a', range: 'x...y' }],
  'review-fix': [{ findings: FINDINGS, repos: { R1: 'F:/r1', R2: 'F:/r2' } }],
  'implement-node': [{ id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b' }],
  'swarm-roadmap': [{ plan: 'F:/plan.md' }, { nodes: NODES }],
  research: [{ question: 'q' }],
  innovate: [{ problem: 'p' }, { problem: 'p', lenses: ['a', 'b', 'c', 'd'] }],
  // The fake explorer names its contradictions and removed lines `v.contradictions<j>.locator` and `v.removed<j>.locator`;
  // replaces names them all so the dry run reaches every stage. currentVersion and openClaims skip the unparseable fake.
  'capture-rule': [{ rule: 'Never push on Fridays.', repo: 'F:/a', currentVersion: '0.13.2', openClaims: ['0.13.3'], replaces: ['v.contradictions0.locator', 'v.contradictions1.locator', 'v.removed0.locator', 'v.removed1.locator'] }],
  'shepherd-local': [{ start: { env: 'e', profile: 'aedile', model: 'm', prompt: 'p' }, worktree: 'F:/w' }],
  'triage-ci': [{ checks: [1, 2, 3, 4, 5].map((k) => ({ name: `c${k}`, log: 'err' })) }],
  'debug-failure': [{ symptom: 's' }, { symptom: 's', oldRev: 'a', newRev: 'b', incident: true, hypotheses: 3 }],
  'fix-round': [{ kind: 'ci', repo: 'F:/a', branch: 'b', check: { name: 'c', log: 'err' } }, { kind: 'conflict', repo: 'F:/a', branch: 'b', base: 'origin/main' }],
  'pr-backlog-sweep': [{ repos: [{ name: 'a', slug: 'o/a', base: 'main', path: 'F:/a' }, { name: 'b', slug: 'o/b', base: 'main', path: 'F:/b' }], mode: 'deps' }],
  'validate-queue': [{ branches: ['a', 'b', 'c'].map((l) => ({ repo: 'F:/r', ref: l, label: l, commands: ['x', 'y'] })) }],
  'inspect-media': [
    { artifacts: [{ path: 'shots/a.png', kind: 'image' }, { path: 'shots/b.png', kind: 'image' }, { path: 'talk.wav', kind: 'audio' }], acceptance: 'the dialog is readable', capabilities: { vision: true, audio: true }, revision: 'r1' },
    { artifacts: [{ path: 'talk.wav', kind: 'audio' }], acceptance: 'the audio is clear', capabilities: { vision: true, audio: true } },
  ],
};

test('every shipped workflow has a dry-run case', () => {
  const scripts = readdirSync(join(root, 'workflows')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(Object.keys(CASES).sort(), scripts);
});

test('tier 1 ("cook") runs at most 3 agents in total, children included', async () => {
  for (const [name, cases] of Object.entries(CASES)) {
    for (const args of cases) {
      const { agents } = await dryRun(name, { ...args, tier: 1 });
      assert.ok(agents >= 1 && agents <= 3, `${name} ${JSON.stringify(args).slice(0, 60)}: ${agents} agents at tier 1`);
    }
  }
});

test('tiers 2 and 3 run to a result and never use fewer agents than tier 1', async () => {
  for (const [name, cases] of Object.entries(CASES)) {
    for (const args of cases) {
      const t1 = (await dryRun(name, { ...args, tier: 1 })).agents;
      const t2 = await dryRun(name, { ...args, tier: 2 });
      const t3 = await dryRun(name, { ...args, tier: 3 });
      assert.ok(t2.result && t3.result, `${name}: no result`);
      assert.ok(t1 <= t2.agents && t2.agents <= t3.agents, `${name}: agents by tier ${t1}, ${t2.agents}, ${t3.agents}`);
    }
  }
});

test('swarm-roadmap dispatches only ready nodes and passes the tier to implement-node', async () => {
  const seen = [];
  const counter = { agents: 0 };
  const src = await dryRun('swarm-roadmap', { nodes: NODES, writers: { default: 5 }, tier: 2 }, counter);
  for (const d of src.result.delivered) seen.push(d.id);
  assert.deepEqual(seen.sort(), ['N1', 'N2']);
  assert.equal(src.result.size.ready, 2);
});

test('implement-node close stage: PR draft and lesson candidates at tier 2, no change without close', async () => {
  const args = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', tier: 2 };
  const plain = await dryRun('implement-node', args);
  assert.equal('close' in plain.result, false);
  const closed = await dryRun('implement-node', { ...args, close: true });
  const c = closed.result.close;
  assert.equal(c.ran, true);
  assert.deepEqual(Object.keys(c.pr).sort(), ['body', 'title']);
  assert.ok(Array.isArray(c.docs) && Array.isArray(c.lessonCandidates) && c.lessonCandidates.length > 0);
  assert.equal(closed.agents, plain.agents + 2);
  assert.equal(closed.result.pushed, plain.result.pushed);
});

test('implement-node close stage is skipped at tier 1 unless agentBudget is raised', async () => {
  const args = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', tier: 1, close: true };
  const skipped = await dryRun('implement-node', args);
  assert.equal(skipped.agents <= 3, true);
  assert.equal(skipped.result.close.ran, false);
  assert.match(skipped.result.close.skipped, /needs 2/);
  const raised = await dryRun('implement-node', { ...args, agentBudget: 7 });
  assert.equal(raised.result.close.ran, true);
  assert.ok(raised.agents <= 7);
});

test('implement-node and swarm-roadmap set an explicit minimum model on every agent', async () => {
  const run = async (name, args) => {
    const counter = { agents: 0, calls: [] };
    await dryRun(name, args, counter);
    return counter.calls;
  };
  const base = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', tier: 2, close: true };
  const byType = (calls, t) => calls.filter((c) => c.opts.agentType === `doctrine:${t}`);
  const low = await run('implement-node', base);
  assert.ok(low.length > 0 && low.every((c) => c.opts.model === 'haiku'), 'default is haiku for every call');
  const high = await run('implement-node', { ...base, model: 'sonnet', criticModel: 'opus' });
  assert.ok(byType(high, 'implementer').every((c) => c.opts.model === 'sonnet'));
  assert.ok(byType(high, 'documenter').every((c) => c.opts.model === 'sonnet'));
  assert.ok(byType(high, 'explorer').every((c) => c.opts.model === 'haiku'));
  const critics = high.filter((c) => /^critic:/.test(c.opts.label));
  const verifiers = high.filter((c) => /^verify:/.test(c.opts.label));
  assert.ok(critics.length && critics.every((c) => c.opts.model === 'opus'));
  assert.ok(verifiers.length && verifiers.every((c) => c.opts.model === 'haiku'));
  const roadmap = await run('swarm-roadmap', { nodes: NODES, model: 'sonnet', criticModel: 'opus', tier: 2 });
  assert.ok(roadmap.every((c) => c.opts.model), 'every agent has a model');
  assert.ok(roadmap.some((c) => c.opts.model === 'sonnet') && roadmap.some((c) => c.opts.model === 'opus'));
});

test('debug-failure: default is one debugger and one critic, hypotheses add debuggers, regression is null with a reason, no edit or push', async () => {
  const calls = [];
  const run = async (args) => {
    const src = readFileSync(join(root, 'workflows', 'debug-failure.js'), 'utf8').replace(/^export const meta = \{/, 'const meta = {');
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    const hooks = {
      agent: async (prompt, opts = {}) => { calls.push(opts.agentType); return opts.schema ? fake(opts.schema) : 'text'; },
      parallel: (thunks) => Promise.all(thunks.map((t) => Promise.resolve().then(t))),
      pipeline: async () => [], phase: () => {}, log: () => {}, workflow: async () => null,
      budget: { total: null, spent: () => 0, remaining: () => Infinity },
    };
    return new AsyncFunction(...Object.keys(hooks), 'args', src)(...Object.values(hooks), args);
  };
  const count = (t) => calls.filter((c) => c === t).length;
  const base = await run({ symptom: 's' });
  assert.equal(count('doctrine:debugger'), 1);
  assert.equal(count('doctrine:critic'), 1);
  assert.equal(calls.length, 3);
  assert.equal(base.regression, null);
  assert.match(base.regressionReason, /oldRev and newRev/);
  assert.equal(base.pushed, false);
  // A defect's outcome is an issue, not a plan node: the shape is title, body with acceptance checks, and the bug label.
  assert.equal(base.issue.title, 'Bug: s');
  assert.deepEqual(base.issue.labels, ['bug']);
  assert.match(base.issue.body, /## Observed[\s\S]*## Expected[\s\S]*## Cause[\s\S]*## Acceptance checks\n- \[ \] /);
  assert.doesNotMatch(base.issue.body, /roadmap|plan node/i);
  calls.length = 0;
  await run({ symptom: 's', hypotheses: 3 });
  assert.equal(count('doctrine:debugger'), 3);
  calls.length = 0;
  const full = await run({ symptom: 's', oldRev: 'a', newRev: 'b' });
  assert.deepEqual(full.regression, { test: 'v.test', failsOnOld: true, passesOnNew: true });
  assert.match(full.issue.body, /`v.test` fails on the last failing revision/);
  // Observed always names a build or commit; Proposed repair never renders empty; no section renders null or undefined.
  assert.match(base.issue.body, /Build or commit: unknown \(fill in before filing\)/);
  assert.match(full.issue.body, /Build or commit: a \/ b/);
  const built = await run({ symptom: 's', build: 'build-42' });
  assert.match(built.issue.body, /Build or commit: build-42/);
  const sectionBody = (body, name) => body.split(/^## /m).find((s) => s.startsWith(name))?.split('\n').slice(1).join('\n').trim() ?? '';
  for (const r of [base, full, built]) {
    for (const name of ['Observed', 'Expected', 'Cause', 'Proposed repair', 'Acceptance checks']) {
      assert.notEqual(sectionBody(r.issue.body, name), '', `${name} must not be empty`);
    }
    assert.doesNotMatch(r.issue.body, /\bnull\b|\bundefined\b/);
  }
  // An empty repair from the debugger falls back to the ledger pointer.
  const emptyRepair = await (async () => {
    const src = readFileSync(join(root, 'workflows', 'debug-failure.js'), 'utf8').replace(/^export const meta = \{/, 'const meta = {');
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    const hooks = {
      agent: async (prompt, opts = {}) => {
        const out = opts.schema ? fake(opts.schema) : 'text';
        if (opts.schema && opts.schema.properties && 'repair' in opts.schema.properties) out.repair = '';
        return out;
      },
      parallel: (thunks) => Promise.all(thunks.map((t) => Promise.resolve().then(t))),
      pipeline: async () => [], phase: () => {}, log: () => {}, workflow: async () => null,
      budget: { total: null, spent: () => 0, remaining: () => Infinity },
    };
    return new AsyncFunction(...Object.keys(hooks), 'args', src)(...Object.values(hooks), { symptom: 's' });
  })();
  assert.equal(sectionBody(emptyRepair.issue.body, 'Proposed repair'), 'No repair established yet; see the hypothesis ledger.');
  const src = readFileSync(join(root, 'workflows', 'debug-failure.js'), 'utf8');
  assert.ok(!calls.includes('doctrine:implementer'));
  assert.doesNotMatch(src, /doctrine:implementer/);
});

// --- fix-round: routing by classification, stage prompts and the no-act rules.
const FIX_CI = { kind: 'ci', repo: 'F:/a', branch: 'b', head: 'abc', check: { name: 'c', log: 'err' } };
const byType = (calls, type) => calls.filter((c) => c.opts.agentType === type);

test('fix-round: a flake spawns no implementer and recommends a rerun', async () => {
  const calls = [];
  const flake = (p, o) => (o.phase === 'Classify' && o.schema.properties.class ? { class: 'flake', confidence: 'high', cause: 'timing', signature: 'sig', excerpt: 'x' } : o.phase === 'Classify' ? { agree: true, class: 'flake', reason: 'ok' } : undefined);
  const { result } = await dryRun('fix-round', FIX_CI, { agents: 0 }, { respond: flake, calls });
  assert.equal(result.status, 'rerun-recommended');
  assert.equal(result.pushed, false);
  assert.deepEqual(result.rerun, ['c']);
  assert.equal(result.registerEntry.signature, 'sig');
  assert.equal(byType(calls, 'doctrine:implementer').length, 0);
});

test('fix-round: a real failure runs one implementer and one critic per round and converges on no findings', async () => {
  const calls = [];
  const real = (p, o) => (o.phase === 'Classify' ? { class: 'real', confidence: 'high', cause: 'bug', signature: 'sig', excerpt: 'the line' } : o.phase === 'Review' ? { findings: [] } : undefined);
  const { result } = await dryRun('fix-round', FIX_CI, { agents: 0 }, { respond: real, calls });
  assert.equal(result.status, 'fixed');
  assert.equal(byType(calls, 'doctrine:implementer').length, 1);
  assert.equal(byType(calls, 'doctrine:critic').length, 1);
  assert.equal(result.rounds.length, 1);
  assert.ok(result.commit);
  const critic = byType(calls, 'doctrine:critic')[0].prompt;
  assert.match(critic, /cause the log shows, not only the symptom/);
  assert.match(critic, /skipped, weakened or loosened/);
  assert.match(critic, /does not reopen the earlier findings/);
  assert.match(critic, /no improvements/);
  assert.match(byType(calls, 'doctrine:implementer')[0].prompt, /the line/);
});

test('fix-round: a conflict spawns an implementer and a critic and returns a commit; open findings stay unconverged', async () => {
  const calls = [];
  const { result } = await dryRun('fix-round', { kind: 'conflict', repo: 'F:/a', branch: 'b', base: 'origin/main' }, { agents: 0 }, { respond: (p, o) => (o.phase === 'Review' ? { findings: [] } : undefined), calls });
  assert.equal(result.status, 'fixed');
  assert.ok(result.commit);
  assert.equal(byType(calls, 'doctrine:implementer').length, 1);
  assert.equal(byType(calls, 'doctrine:critic').length, 1);
  assert.equal(byType(calls, 'doctrine:debugger').length, 0);
  const open = await dryRun('fix-round', { kind: 'conflict', repo: 'F:/a', branch: 'b', base: 'origin/main', tier: 2 });
  assert.equal(open.result.status, 'unconverged');
  assert.ok(open.result.open.length > 0);
});

test('fix-round: the ceiling clamps every stage model and securityBoundary picks Frontier only when allowed', async () => {
  const real = (p, o) => (o.phase === 'Classify' ? { class: 'real', confidence: 'high', cause: 'c', signature: 's', excerpt: 'e' } : o.phase === 'Review' ? { findings: [] } : undefined);
  const run = async (extra) => { const calls = []; await dryRun('fix-round', { ...FIX_CI, ...extra }, { agents: 0 }, { respond: real, calls }); return calls.map((c) => c.opts.model); };
  assert.deepEqual(await run({}), ['sonnet', 'sonnet', 'sonnet']);
  assert.deepEqual(await run({ securityBoundary: true }), ['sonnet', 'sonnet', 'opus']);
  assert.deepEqual(await run({ securityBoundary: true, ceiling: 'balanced' }), ['sonnet', 'sonnet', 'sonnet']);
  assert.deepEqual(await run({ ceiling: 'light' }), ['haiku', 'haiku', 'haiku']);
  assert.deepEqual(await run({ known: true }), ['haiku', 'sonnet', 'sonnet']);
});

test('fix-round never reruns, writes the register or pushes', () => {
  const src = readFileSync(join(root, 'workflows', 'fix-round.js'), 'utf8');
  assert.doesNotMatch(src, /gh run rerun|git push|gh pr merge|writeFile|appendFile/);
  assert.match(src, /pushed: false/);
});

test('fix-round: a failed critic or fixer is an open entry, never a clean unreviewed commit', async () => {
  const conflict = { kind: 'conflict', repo: 'F:/a', branch: 'b', base: 'origin/main' };
  const noCritic = await dryRun('fix-round', conflict, { agents: 0 }, { respond: (p, o) => (o.phase === 'Review' ? null : undefined) });
  assert.equal(noCritic.result.status, 'unconverged');
  assert.ok(noCritic.result.open.some((f) => /review failed/.test(f.title)));
  const noFixer = await dryRun('fix-round', conflict, { agents: 0 }, { respond: (p, o) => (o.phase === 'Fix' ? null : undefined) });
  assert.notEqual(noFixer.result.status, 'fixed');
  assert.ok(noFixer.result.open.length > 0);
  assert.equal(noFixer.result.commit, null);
  // A fixer failing in a later round keeps the earlier commit but reports the failure.
  let fixes = 0;
  const late = await dryRun('fix-round', conflict, { agents: 0 }, { respond: (p, o) => (o.phase === 'Fix' && ++fixes > 1 ? null : undefined) });
  assert.equal(late.result.status, 'unconverged');
  assert.ok(late.result.open.some((f) => /fix agent failed/.test(f.title)));
});


test('review-fix skips ownedElsewhere findings with a reason and lists every finding id exactly once', async () => {
  const repos = { R1: 'F:/r1', R2: 'F:/r2' };
  const { result } = await dryRun('review-fix', { findings: FINDINGS, repos, ownedElsewhere: ['src/b.js', { path: 'docs', owner: 'other PR' }], writers: { default: 2 } });
  assert.deepEqual(result.skipped.map((s) => s.id).sort(), ['F2', 'F4']);
  assert.ok(result.skipped.every((s) => /owned elsewhere/.test(s.reason)));
  const ids = [...result.nodes.flatMap((n) => n.findings), ...result.skipped.map((s) => s.id), ...result.handedToRoot.map((h) => h.id)];
  assert.deepEqual(ids.sort(), FINDINGS.map((f) => f.id).sort());
  assert.equal(result.pushed, false);
  assert.equal(result.nodes.length, 2);
});

test('review-fix tier 1 runs one group and hands the rest to root, still covering every id once', async () => {
  const counter = { agents: 0, children: [] };
  const { result } = await dryRun('review-fix', { findings: FINDINGS, repos: { R1: 'F:/r1', R2: 'F:/r2' }, tier: 1 }, counter);
  assert.equal(result.nodes.length, 1);
  assert.equal(result.verified, false);
  assert.ok(result.remaining.length >= 1);
  const ids = [...result.nodes.flatMap((n) => n.findings), ...result.skipped.map((s) => s.id), ...result.handedToRoot.map((h) => h.id)];
  assert.deepEqual(ids.sort(), FINDINGS.map((f) => f.id).sort());
  assert.ok(counter.agents <= 3);
});

test('review-fix skips findings for repos outside the map and passes model to every agent and child', async () => {
  const counter = { agents: 0, opts: [], children: [] };
  const { result } = await dryRun('review-fix', { reportPaths: ['F:/report.md'], repos: { R1: 'F:/r1' } }, counter);
  assert.ok(result.skipped.length >= 1 && result.skipped.every((s) => /repos map/.test(s.reason) || /owned/.test(s.reason) || /location/.test(s.reason)));
  assert.ok(counter.opts.length >= 1 && counter.opts.every((o) => o.model && o.effort), 'explorer passes model and effort');
  const run = await dryRun('review-fix', { findings: FINDINGS, repos: { R1: 'F:/r1', R2: 'F:/r2' }, ceiling: 'economy' }, counter);
  assert.ok(run.result.nodes.length >= 1);
  assert.ok(counter.children.length >= 1 && counter.children.every((c) => c.model === 'haiku' && c.effort), 'children get the ceiling-capped model');
});

test('review-fix passes model on every agent() call', () => {
  const src = readFileSync(join(root, 'workflows', 'review-fix.js'), 'utf8');
  const calls = src.split(/await agent\(/).slice(1);
  assert.ok(calls.length >= 1);
  for (const c of calls) assert.match(c.slice(0, 1500), /model:/);
});

test('review-fix: a writer cap of 0 or a failing child never reports verified, and leftovers go to root', async () => {
  const repos = { R1: 'F:/r1', R2: 'F:/r2' };
  const capped = await dryRun('review-fix', { findings: FINDINGS, repos, writers: { R1: 0, default: 1 } });
  assert.equal(capped.result.verified, false);
  assert.ok(capped.result.remaining.length >= 1);
  assert.ok(capped.result.handedToRoot.some((h) => /not started/.test(h.reason)));
  assert.ok(capped.result.nodes.every((n) => n.status !== 'failed'));
  const ids = [...capped.result.nodes.flatMap((n) => n.findings), ...capped.result.skipped.map((s) => s.id), ...capped.result.handedToRoot.map((h) => h.id)];
  assert.deepEqual(ids.sort(), FINDINGS.map((f) => f.id).sort());
  const failed = await dryRun('review-fix', { findings: FINDINGS, repos }, { agents: 0, failChildren: true });
  assert.equal(failed.result.verified, false);
  assert.ok(failed.result.nodes.length >= 1 && failed.result.nodes.every((n) => n.status === 'failed'));
});

test('review-fix skips id-less findings with a reason and honours branchPrefix', async () => {
  const counter = { agents: 0, children: [] };
  const { result } = await dryRun('review-fix', { findings: [...FINDINGS.slice(0, 1), { repo: 'R1', location: 'src/z.js:1', title: 'x' }, { repo: 'R1', location: 'src/y.js:1', title: 'y' }], repos: { R1: 'F:/r1' }, branchPrefix: 'fix/run2' }, counter);
  assert.equal(result.skipped.filter((s) => s.reason === 'no finding id').length, 2);
  assert.ok(counter.children.every((c) => c.branch.startsWith('fix/run2-')));
});

// --- validate-queue

const VQ = ['a', 'b'].map((l) => ({ repo: 'F:/r', ref: l, label: l, commands: ['build', 'test'] }));
const holderReply = (over = {}) => (prompt, opts) => (opts.label === 'holder'
  ? { leaseGranted: true, holder: 'me', branches: VQ.map((b) => ({ label: b.label, worktree: `W/${b.label}`, removed: true, commands: b.commands.map((cmd) => ({ cmd, exit: 0 })) })), ...over }
  : { digest: 'd' });

test('validate-queue: a refused lease returns unverified for the batch, runs nothing and relies on CI (B1)', async () => {
  const { result, agents } = await dryRun('validate-queue', { branches: VQ }, { agents: 0, agent: holderReply({ leaseGranted: false, holder: 'other', branches: [] }) });
  assert.equal(agents, 1);
  assert.deepEqual(result.results.map((r) => [r.status, r.commands.length]), [['unverified', 0], ['unverified', 0]]);
  assert.equal(result.relyOnCi, true);
  assert.equal(result.verified, false);
  assert.equal(result.pushed, false);
});

test('validate-queue: success leaves no worktree and passes every branch (B2)', async () => {
  const { result } = await dryRun('validate-queue', { branches: VQ }, { agents: 0, agent: holderReply() });
  assert.deepEqual(result.results.map((r) => r.status), ['pass', 'pass']);
  assert.deepEqual(result.worktreesLeft, []);
  assert.equal(result.relyOnCi, false);
  const left = await dryRun('validate-queue', { branches: VQ, cleanup: false }, { agents: 0, agent: holderReply({ branches: VQ.map((b) => ({ label: b.label, worktree: `W/${b.label}`, removed: false, commands: [] })) }) });
  assert.deepEqual(left.result.worktreesLeft, ['W/a', 'W/b']);
});

test('validate-queue: the lease derives from cores, never the host (B3), and every agent sets model and effort', async () => {
  const seen = [];
  const agent = (prompt, opts) => { seen.push({ prompt, opts }); return holderReply()(prompt, opts); };
  const { result } = await dryRun('validate-queue', { branches: VQ, cores: 6, leaseWaitMin: 3 }, { agents: 0, agent });
  assert.deepEqual(result.lease, { cpu: 6, ram: 12288, resources: ['cpu', 'ram', 'disk'], waitMin: 3 });
  assert.match(seen[0].prompt, /"cpu": 6, "ram": 12288/);
  const huge = await dryRun('validate-queue', { branches: VQ, cores: 1000 }, { agents: 0, agent: holderReply() });
  assert.equal(huge.result.lease.cpu, 64);
  for (const s of seen) assert.ok(s.opts.model && s.opts.effort, JSON.stringify(s.opts));
});

test('validate-queue: a failing command fails the branch, a short run is unverified, tier 1 runs one branch', async () => {
  const mixed = holderReply({ branches: [
    { label: 'a', worktree: 'W/a', removed: true, commands: [{ cmd: 'build', exit: 0 }, { cmd: 'test', exit: 2 }] },
    { label: 'b', worktree: 'W/b', removed: true, commands: [{ cmd: 'build', exit: 0 }] },
  ] });
  const t3 = await dryRun('validate-queue', { branches: VQ, tier: 3 }, { agents: 0, agent: mixed });
  assert.deepEqual(t3.result.results.map((r) => r.status), ['fail', 'unverified']);
  assert.equal(t3.result.results[0].digest, 'd');
  assert.equal(t3.agents, 2);
  const t1 = await dryRun('validate-queue', { branches: VQ, tier: 1 }, { agents: 0, agent: holderReply() });
  assert.deepEqual(t1.result.remaining, ['b']);
  assert.equal(t1.result.verified, false);
  assert.equal((await dryRun('validate-queue', { branches: [] })).agents, 0);
});

test('validate-queue: a null or partial holder report marks worktrees unknown and relies on CI; a shifted command list is not a pass', async () => {
  const none = await dryRun('validate-queue', { branches: VQ }, { agents: 0, agent: () => null });
  assert.deepEqual(none.result.worktreesLeft, ['<unknown:a>', '<unknown:b>']);
  assert.equal(none.result.relyOnCi, true);
  const partial = await dryRun('validate-queue', { branches: VQ }, { agents: 0, agent: holderReply({ branches: [{ label: 'a', worktree: 'W/a', removed: true, commands: [{ cmd: 'build', exit: 0 }, { cmd: 'test', exit: 0 }] }] }) });
  assert.deepEqual(partial.result.worktreesLeft, ['<unknown:b>']);
  assert.equal(partial.result.relyOnCi, true);
  const shifted = await dryRun('validate-queue', { branches: VQ }, { agents: 0, agent: holderReply({ branches: VQ.map((b) => ({ label: b.label, worktree: `W/${b.label}`, removed: true, commands: [{ cmd: 'test', exit: 0 }, { cmd: 'extra', exit: 0 }] })) }) });
  assert.deepEqual(shifted.result.results.map((r) => r.status), ['unverified', 'unverified']);
});

test('validate-queue: the holder output tail reaches the tier 3 reader', async () => {
  const prompts = [];
  const agent = (prompt, opts) => { prompts.push(prompt); return holderReply({ branches: [{ label: 'a', worktree: 'W/a', removed: true, commands: [{ cmd: 'build', exit: 1, tail: 'TAILMARK' }] }] })(prompt, opts); };
  await dryRun('validate-queue', { branches: [VQ[0]], tier: 3 }, { agents: 0, agent });
  assert.ok(prompts.some((p) => p.includes('TAILMARK')));
});

// --- inspect-media
const IM_UNITS = [{ path: 'shots/a.png', kind: 'image', range: 'page 1' }, { path: 'talk.wav', kind: 'audio', range: '0-300' }];
const imReply = ({ select = { revision: 'r1', units: IM_UNITS, notes: [] }, items = [{ verdict: 'pass', locator: 'shots/a.png page 1', severity: 'none', evidence: 'ok', correction: '' }], verdicts = [], notInspected = [] } = {}) => (prompt, opts) => {
  if (opts.label === 'select') return select;
  if (opts.label.startsWith('inspect:')) return { items, inspected: ['page 1'], notInspected };
  if (opts.label.startsWith('verify:')) return { verdicts };
  return null;
};

test('inspect-media: tier 1 is one inspector on one unit, unverified, and never reports complete coverage (B0)', async () => {
  const args = { artifacts: [{ path: 'shots/a.png', kind: 'image' }, { path: 'talk.wav', kind: 'audio' }], acceptance: 'ok', capabilities: { vision: true, audio: true }, revision: 'r1', tier: 1 };
  const { agents, result } = await dryRun('inspect-media', args, { agents: 0, agent: imReply() });
  assert.equal(agents, 1);
  assert.equal(result.verified, false);
  assert.equal(result.coverage.complete, false);
  assert.deepEqual(result.coverage.notInspected, ['u2']);
  assert.equal(result.pushed, false);
});

test('inspect-media: a text-only environment never sends an audio unit to an inspector, returns unable and sets transcriptOnly (B2)', async () => {
  const calls = [];
  const args = { artifacts: [{ path: 'shots/a.png', kind: 'image' }, { path: 'talk.wav', kind: 'audio' }], acceptance: 'the audio is clear', capabilities: { vision: true, audio: false } };
  const { result } = await dryRun('inspect-media', args, { agents: 0, agent: imReply() }, { calls });
  assert.ok(!calls.some((c) => c.opts.label.startsWith('inspect') && c.prompt.includes('talk.wav 0-300 (audio)')), 'the audio unit reached an inspector');
  const audio = result.items.find((it) => it.locator === 'talk.wav 0-300');
  assert.equal(audio.verdict, 'unable');
  assert.equal(result.transcriptOnly, true);
  assert.equal(result.verified, false);
});

test('inspect-media: a sampled range is never complete coverage (B1)', async () => {
  const args = { artifacts: [{ path: 'shots/a.png', kind: 'image', ranges: [{ start: 1, end: 1 }] }], acceptance: 'ok', capabilities: { vision: true }, revision: 'r1' };
  const { result } = await dryRun('inspect-media', args, { agents: 0, agent: imReply({ select: { revision: 'r1', units: [{ path: 'shots/a.png', kind: 'image', range: '1-1' }], notes: [] }, items: [{ verdict: 'pass', locator: 'shots/a.png page 1', severity: 'none', evidence: 'ok', correction: '' }] }) });
  assert.equal(result.coverage.complete, false);
  assert.equal(result.verified, false);
});

test('inspect-media: a batch whose inspector lists ranges it did not reach is not complete coverage, even with a verdict', async () => {
  const args = { artifacts: [{ path: 'shots/a.png', kind: 'image' }], acceptance: 'ok', capabilities: { vision: true }, revision: 'r1', tier: 1 };
  const one = [{ path: 'shots/a.png', kind: 'image', range: 'page 1' }];
  const { result } = await dryRun('inspect-media', args, { agents: 0, agent: imReply({ select: { revision: 'r1', units: one, notes: [] }, notInspected: ['pages 2 to 9'] }) });
  assert.equal(result.coverage.complete, false);
  assert.deepEqual(result.coverage.inspected, []);
  assert.deepEqual(result.coverage.notInspected, ['u1']);
  assert.equal(result.verified, false);
  assert.ok(result.unverified.some((u) => u.includes('not reached: pages 2 to 9')), JSON.stringify(result.unverified));
});

test('inspect-media: a pass is bound to one revision, and without a revision it is unable (B3)', async () => {
  const { result } = await dryRun('inspect-media', { artifacts: [{ path: 'shots/a.png', kind: 'image' }], acceptance: 'ok', capabilities: { vision: true }, tier: 2 }, { agents: 0, agent: imReply({ select: { revision: null, units: [{ path: 'shots/a.png', kind: 'image', range: 'whole' }], notes: [] } }) });
  assert.equal(result.revision, null);
  assert.ok(result.items.every((it) => it.verdict !== 'pass'), JSON.stringify(result.items));
  assert.equal(result.verified, false);
  const bound = await dryRun('inspect-media', { artifacts: [{ path: 'shots/a.png', kind: 'image' }], acceptance: 'ok', capabilities: { vision: true }, revision: 'r9', tier: 2 }, { agents: 0, agent: imReply({ select: { revision: null, units: [{ path: 'shots/a.png', kind: 'image', range: 'whole' }], notes: [] } }) });
  assert.equal(bound.result.revision, 'r9');
  assert.equal(bound.result.items[0].verdict, 'pass');
});

test('inspect-media: a second inspector that disagrees makes a fail unable; agreement keeps it a fail (tier 2)', async () => {
  const one = [{ path: 'shots/a.png', kind: 'image', range: 'page 1' }];
  const fail = [{ verdict: 'fail', locator: 'shots/a.png page 1', severity: 'high', evidence: 'text is clipped', correction: 'widen the box' }];
  const args = { artifacts: [{ path: 'shots/a.png', kind: 'image' }], acceptance: 'the dialog is readable', capabilities: { vision: true }, revision: 'r1', tier: 2 };
  const disagree = await dryRun('inspect-media', args, { agents: 0, agent: imReply({ select: { revision: 'r1', units: one, notes: [] }, items: fail, verdicts: [{ id: 'i1', verdict: 'pass', evidence: 'fine' }] }) });
  assert.equal(disagree.result.items[0].verdict, 'unable');
  assert.match(disagree.result.items[0].correction, /disagree: first fail, second pass/);
  const agree = await dryRun('inspect-media', args, { agents: 0, agent: imReply({ select: { revision: 'r1', units: one, notes: [] }, items: fail, verdicts: [{ id: 'i1', verdict: 'fail', evidence: 'clipped' }] }) });
  assert.equal(agree.result.items[0].verdict, 'fail');
  assert.equal(agree.result.verified, true);
});

test('inspect-media: every agent sets model and effort, and a light ceiling clamps the inspector to Economy', async () => {
  const seen = [];
  const agent = (prompt, opts) => { seen.push(opts); return imReply()(prompt, opts); };
  await dryRun('inspect-media', { artifacts: [{ path: 'shots/a.png', kind: 'image' }], acceptance: 'ok', capabilities: { vision: true }, revision: 'r1', tier: 3 }, { agents: 0, agent });
  assert.ok(seen.length >= 2 && seen.every((o) => o.model && o.effort), JSON.stringify(seen));
  const light = [];
  await dryRun('inspect-media', { artifacts: [{ path: 'shots/a.png', kind: 'image' }], acceptance: 'ok', capabilities: { vision: true }, revision: 'r1', ceiling: 'light' }, { agents: 0, agent: (p, o) => { light.push(o); return imReply()(p, o); } });
  assert.ok(light.filter((o) => o.label.startsWith('inspect')).every((o) => o.model === 'haiku'));
});
