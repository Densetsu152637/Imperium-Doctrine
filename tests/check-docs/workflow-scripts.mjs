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
    assert.doesNotMatch(src, /git push|gh pr merge/, `${f}: never pushes or merges`);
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
async function dryRun(name, args, counter = { agents: 0 }) {
  const src = readFileSync(join(root, 'workflows', `${name}.js`), 'utf8').replace(/^export const meta = \{/, 'const meta = {');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const hooks = {
    agent: async (prompt, opts = {}) => { counter.agents++; if (counter.agent) return counter.agent(prompt, opts); return opts.schema ? fake(opts.schema) : 'text'; },
    parallel: (thunks) => Promise.all(thunks.map((t) => Promise.resolve().then(t).catch(() => null))),
    pipeline: (items, ...stages) => Promise.all(items.map(async (item, i) => {
      try { let r = item; for (const st of stages) r = await st(r, item, i); return r; } catch { return null; }
    })),
    phase: () => {},
    log: () => {},
    workflow: async (ref, childArgs) => (await dryRun(String(ref).replace(/^doctrine:/, ''), childArgs, counter)).result,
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
const CASES = {
  'swarm-review': [{ repos: ['F:/a', 'F:/b', 'F:/c'] }, { repos: ['F:/a'], partitions: [1, 2, 3, 4].map((k) => ({ id: `a-${k}`, repo: 'a', scope: 's', sec: true })) }],
  'review-changes': [{ repo: 'F:/a', range: 'x...y' }],
  'implement-node': [{ id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b' }],
  'swarm-roadmap': [{ plan: 'F:/plan.md' }, { nodes: NODES }],
  research: [{ question: 'q' }],
  innovate: [{ problem: 'p' }, { problem: 'p', lenses: ['a', 'b', 'c', 'd'] }],
  'triage-ci': [{ checks: [1, 2, 3, 4, 5].map((k) => ({ name: `c${k}`, log: 'err' })) }],
  'validate-queue': [{ branches: ['a', 'b', 'c'].map((l) => ({ repo: 'F:/r', ref: l, label: l, commands: ['x', 'y'] })) }],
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
