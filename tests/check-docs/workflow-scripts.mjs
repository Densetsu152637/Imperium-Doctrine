// Rule 16 (built-in workflow scripts): the pure-literal meta parser, phase and agentType checks, and the shipped
// library itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentCalls, parseLiteral, phaseUses, workflowProblems } from '../../scripts/check-docs/workflow-scripts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const AGENTS = new Set(['critic', 'implementer']);

/** The header comment every script declares (DCT-ORIGWF/1: class and nesting). */
const HEADER = `/*
 * Imperium Doctrine built-in workflow: demo. Class: procedure. Nesting: none.
 */`;

/** A minimal valid script, with optional overrides of its meta text, body and header (false drops the header). */
const script = ({ meta, body, header } = {}) => `export const meta = ${meta ?? `{
  name: 'demo',
  description: 'demo workflow',
  whenToUse: 'testing',
  phases: [{ title: 'Find', detail: 'x' }, { title: 'Fix', detail: 'y' }],
}`}
${header === false ? '' : `${header ?? HEADER}
`}${body ?? `phase('Find')
const r = await agent('find', { phase: 'Find', model: 'haiku', agentType: 'doctrine:critic' })
await agent('fix', { phase: 'Fix', model: 'sonnet', agentType: r ? 'doctrine:implementer' : 'doctrine:critic' })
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
  const extra = problems(script({ body: "phase('Find')\nphase('Ship')\nawait agent('x', { phase: 'Fix', model: 'haiku' })" }));
  assert.deepEqual(extra, ['phase "Ship" is not in meta.phases']);
  const unused = problems(script({ body: "phase('Find')" }));
  assert.deepEqual(unused, ['meta phase "Fix" has no phase() call or phase option']);
  assert.ok(problems(script({ body: "phase('Find')\nphase(t)\nawait agent('x', { phase: 'Fix', model: 'haiku' })" })).some((m) => /literal title/.test(m)));
});

test('agentType must be a doctrine agent literal (or a ternary of two) with an agents/ file', () => {
  const base = "phase('Find')\nawait agent('x', { phase: 'Fix', model: 'haiku', agentType: ";
  assert.deepEqual(problems(script({ body: `${base}'doctrine:nobody' })` })), ['agentType "doctrine:nobody": no agents/nobody.md']);
  assert.deepEqual(problems(script({ body: `${base}'general-purpose' })` })), ['agentType "general-purpose" must be a doctrine:<agent> type']);
  assert.match(problems(script({ body: `${base}KIND })` }))[0], /must be a 'doctrine:<agent>' literal/);
  assert.deepEqual(problems(script({ body: `${base}x ? 'doctrine:critic' : 'doctrine:ghost' })` })), ['agentType "doctrine:ghost": no agents/ghost.md']);
});

test('the script API excludes imports and clock or random calls, and the body must compile', () => {
  for (const [line, re] of [["import fs from 'node:fs'", /import is not available/], ['const t = Date.now()', /Date\.now/], ['const r = Math.random()', /Math\.random/], ['const d = new Date()', /new Date/], ["const m = await import('x')", /import\(\)/]]) {
    assert.ok(problems(script({ body: `${line}\n${"phase('Find')\nawait agent('x', { phase: 'Fix', model: 'haiku' })"}` })).some((m) => re.test(m)), line);
  }
  assert.ok(problems(script({ body: "phase('Find')\nawait agent('x', { phase: 'Fix', model: 'haiku' }" })).some((m) => /does not compile/.test(m)));
});

test('DCT-ORIGWF/1: every agent() call passes model, literally or through a same-file helper that sets it', () => {
  assert.deepEqual(problems(script({ body: "phase('Find')\nawait agent('x', { phase: 'Fix' })" })), ['every agent() call must pass `model` (a stage model, not an inherited one)']);
  assert.deepEqual(problems(script({ body: "phase('Find')\nconst stage = (w) => ({ model: 'haiku', effort: w })\nawait agent('x', { phase: 'Fix', ...stage('low') })" })), []);
  // A model named only inside a string or a comment is not a model key.
  assert.equal(problems(script({ body: "phase('Find')\nawait agent('model: haiku', { phase: 'Fix' }) // model: haiku" })).length, 1);
  // Text inside comments and strings is not an agent() call.
  assert.deepEqual(problems(script({ body: "// await agent('x', { phase: 'Fix' })\nphase('Find')\nawait agent('x', { phase: 'Fix', model: 'haiku' })" })), []);
  assert.equal(agentCalls("const s = 'agent(x)'\n// agent(y)\nawait agent('z', { model: 'haiku' })").length, 1);
});

test('DCT-ORIGWF/1: the header comment declares class and nesting', () => {
  assert.deepEqual(problems(script({ header: false })), ['the header comment must name the built-in workflow (Imperium Doctrine built-in workflow)']);
  assert.deepEqual(problems(script({ header: '/* Imperium Doctrine built-in workflow: demo. nesting: none. */' })), ['the header must declare `class: procedure` or `class: feature swarm`']);
  assert.deepEqual(problems(script({ header: '/* Imperium Doctrine built-in workflow: demo. class: procedure. */' })), ['the header must declare `nesting:`']);
});

test('DCT-ORIGWF/1: a stage prompt names no root-only skill', () => {
  assert.deepEqual(problems(script({ body: "phase('Find')\nawait agent('Apply the Doctrine implementation-planning rule', { phase: 'Fix', model: 'haiku' })" })),
    ['a stage prompt must not name a root-only skill (subagents are denied them); state the rule in the brief']);
  assert.deepEqual(problems(script({ body: "phase('Find')\nawait agent('Dispatch the work', { phase: 'Fix', model: 'haiku' })" })), []);
});

test('DCT-ORIGWF/1: fix and gate stages carry a task ID in the usage-report form', () => {
  const fix = (taskId) => script({ body: `phase('Find')\nawait agent('x', { label: 'fix:r1', phase: 'Fix', model: 'haiku', ${taskId} })` });
  assert.deepEqual(problems(fix('taskId: `${id}/fix-r${round}`')), []);
  assert.ok(problems(fix("taskId: 'n/fix-r1'")).some((m) => /a fix stage must pass `taskId`/.test(m)));
  assert.ok(problems(fix('')).some((m) => /a fix stage must pass `taskId`/.test(m)));
  const gate = (taskId) => script({ body: `phase('Find')\nawait agent('x', { label: 'gate:impl', phase: 'Fix', model: 'haiku', ${taskId} })` });
  assert.deepEqual(problems(gate('taskId: `${id}/gate-impl-r${round}`')), []);
  assert.ok(problems(gate('')).some((m) => /a gate stage must pass `taskId`/.test(m)));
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
      if (over !== undefined) return over;
      const response = opts.schema ? fake(opts.schema) : 'text';
      if (name === 'fix-round' && opts.phase === 'Fix') response.leaseRefused = false;
      return response;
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
  'plan-check': [{ mode: 'pickup', plan: 'F:/plan.md' }, { mode: 'gate', nodes: NODES }, { mode: 'consolidate', scope: 'x', repo: 'F:/a' }],
  'land-chain': [{ repo: 'F:/a', chain: [{ pr: '1' }, { pr: '2' }], slots: [] }],
  'validate-queue': [{ branches: ['a', 'b', 'c'].map((l) => ({ repo: 'F:/r', ref: l, label: l, commands: ['x', 'y'] })) }],
  'digest-links': [
    { links: ['https://video.example.org/a', 'https://blog.example.org/b'], records: [{ link: 'https://blog.example.org/b', decision: 'rejected', reason: 'superseded' }], roadmap: 'r' },
    { links: ['https://x.example.org/one'] },
  ],
  'memory-prune': [{ memoryDir: 'F:/memory' }, { memoryDir: 'F:/memory', ceiling: 'light' }],
  'migrate': [{ transform: 'Rename f to g' }],
  'upgrade-deps': [{ bumps: ['alpha 1 to 2', 'beta 2 to 3'] }],
  'roadmap-sync': [{ plan: 'roadmap.md', worktree: 'F:/w' }, { plan: 'F:/w/roadmap.md', worktree: 'F:/w', repo: 'roadmap', addRows: [{ id: 'N9', status: 'pending', deps: ['N1'] }], rowFormat: '| ID | Status |', changelog: 'changelog.d/x.md', stale: ['N2'] }],
  // The fake explorer and navigator name their journeys id0 and id1 (the fake gives each id its array index).
  'walk-journeys': [{ target: 'http://localhost:3000', revision: 'r1', journeys: ['id0', 'id1'] }, { target: 'http://localhost:3000', revision: 'r1', diff: 'x...y', update: true }],
  'release-gates': [{ packages: [{ name: 'a', repo: 'F:/a', version: '1.0.0', tag: 'v1.0.0', dryRun: 'npm publish --dry-run', intended: ['x'] }, { name: 'b', repo: 'F:/b', version: '1.0.0', tag: 'v1.0.0', dependsOn: ['a'] }] }, { mode: 'post', packages: [{ name: 'a', repo: 'F:/a', version: '1.0.0', tag: 'v1.0.0', install: 'npm install a@1.0.0', smoke: 'a --version' }] }],
  'inspect-media': [
    { artifacts: [{ path: 'shots/a.png', kind: 'image' }, { path: 'shots/b.png', kind: 'image' }, { path: 'talk.wav', kind: 'audio' }], acceptance: 'the dialog is readable', capabilities: { vision: true, audio: true }, revision: 'r1' },
    { artifacts: [{ path: 'talk.wav', kind: 'audio' }], acceptance: 'the audio is clear', capabilities: { vision: true, audio: true } },
  ],
  'salvage-leaf': [{ worktree: 'F:/w', task: 'node/x', preserveDir: 'F:/p', resultFile: 'F:/w/result.md', goals: ['g'], acceptance: ['a'], expectedHead: 'h', leafStopped: true }],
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
  const prompt = byType(calls, 'doctrine:implementer')[0].prompt;
  assert.match(prompt, /the line/);
  assert.match(prompt, /Root pushes the reviewed SHA and CI judges it/);
  assert.match(prompt, /unless the failing job log cannot explain the failure/);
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


// DCT-ORIGWF/23: the fix-round delta. Every new argument is optional; the default flow is covered above.
const FIX_REAL = { class: 'real', confidence: 'high', cause: 'bug', signature: 'sig', excerpt: 'the line' };
const isClassify = (o) => o.phase === 'Classify' && 'cause' in o.schema.properties;
const fixRun = async (args, fix = {}, classify = FIX_REAL) => {
  const calls = [];
  const respond = (p, o) => (isClassify(o) ? classify : o.phase === 'Fix' ? { worktree: 'F:/a', branch: 'b', commit: 'c1', summary: 's', ...fix } : o.phase === 'Review' ? { findings: [] } : undefined);
  const { result } = await dryRun('fix-round', { ...FIX_CI, ...args }, { agents: 0 }, { respond, calls });
  return { result, calls };
};

test('fix-round: a refused lease returns unverified with the checks CI must cover, and a held lease is fixed', async () => {
  const refused = await fixRun({ preflight: ['cargo fmt --check', 'cargo clippy'] }, { leaseRefused: true, notRun: ['cargo clippy'] });
  assert.equal(refused.result.status, 'unverified');
  assert.ok(refused.result.ciMustCover.length > 0);
  assert.ok(refused.result.ciMustCover.includes('cargo fmt --check'));
  assert.ok(refused.result.ciMustCover.includes('c'));
  assert.equal(refused.result.pushed, false);
  assert.match(byType(refused.calls, 'doctrine:implementer')[0].prompt, /preflight checks[^]*cargo fmt --check/);
  assert.match(byType(refused.calls, 'doctrine:implementer')[0].prompt, /do not run them/);
  const disabled = await fixRun({ noBuilds: true, preflight: ['cargo test'] }, {});
  const disabledPrompt = byType(disabled.calls, 'doctrine:implementer')[0].prompt;
  assert.match(disabledPrompt, /CPU-bound/);
  assert.doesNotMatch(disabledPrompt, /cargo test|unless the failing job/);
  const held = await fixRun({ preflight: ['cargo fmt --check'] }, { leaseRefused: false, notRun: [] });
  assert.equal(held.result.status, 'fixed');
  assert.deepEqual(held.result.ciMustCover, []);
  const plain = await fixRun({});
  assert.doesNotMatch(byType(plain.calls, 'doctrine:implementer')[0].prompt, /preflight/);
});

test('fix-round: a moved PR head is a stale failure and spawns no agent', async () => {
  const stale = await dryRun('fix-round', { ...FIX_CI, worktreeHead: 'def' }, { agents: 0 });
  assert.equal(stale.result.status, 'skipped-stale');
  assert.equal(stale.agents, 0);
  assert.equal(stale.result.pushed, false);
  const current = await dryRun('fix-round', { ...FIX_CI, worktreeHead: 'abc' }, { agents: 0 });
  assert.notEqual(current.result.status, 'skipped-stale');
  assert.ok(current.agents > 0);
});

test('fix-round: a slot rename is applied, grepped by the implementer and critic, and a leftover fails the round', async () => {
  const slotAssignment = { name: 's1', file: 'src/a.js', from: 'OLD', to: 'NEW' };
  const leftover = await fixRun({ slotAssignment }, { slotLeftovers: 2 });
  assert.equal(leftover.result.status, 'failed');
  assert.ok(leftover.result.open.some((f) => /slot string "OLD"/.test(f.title)));
  assert.equal(byType(leftover.calls, 'doctrine:critic').length, 0);
  const missing = await fixRun({ slotAssignment }, {});
  assert.equal(missing.result.status, 'failed');
  const clean = await fixRun({ slotAssignment }, { slotLeftovers: 0 });
  assert.equal(clean.result.status, 'fixed');
  assert.match(byType(clean.calls, 'doctrine:implementer')[0].prompt, /change "OLD" to "NEW"/);
  assert.match(byType(clean.calls, 'doctrine:critic')[0].prompt, /"OLD"; any remaining match is a finding/);
  const bad = await dryRun('fix-round', { ...FIX_CI, slotAssignment: { name: 's1', to: 'NEW' } }, { agents: 0 });
  assert.equal(bad.result.status, 'failed');
  assert.equal(bad.agents, 0);
});

test('fix-round: a format-only failure runs the implementer at Economy, a real failure at Specialist', async () => {
  const modelOf = async (classify) => byType((await fixRun({}, {}, classify)).calls, 'doctrine:implementer')[0].opts.model;
  assert.equal(await modelOf({ ...FIX_REAL, formatOnly: true }), 'haiku');
  assert.equal(await modelOf(FIX_REAL), 'sonnet');
  assert.equal(await modelOf({ ...FIX_REAL, formatOnly: false }), 'sonnet');
});

test('fix-round classifies every failing job of the head in one pass', async () => {
  const checks = [{ name: 'lint', log: 'lint err' }, { name: 'test', log: 'test err' }];
  const { calls, result } = await fixRun({ checks });
  const classify = calls.filter((c) => c.opts.phase === 'Classify');
  assert.equal(classify.length, 1);
  assert.match(classify[0].prompt, /"lint", "test" together/);
  assert.match(classify[0].prompt, /lint err/);
  assert.match(classify[0].prompt, /test err/);
  assert.equal(result.status, 'fixed');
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
  assert.match(seen[0].prompt, /Never poll\. Do not retry acquire/);
  await dryRun('validate-queue', { branches: VQ, leaseWaitMin: 3, onTimeout: 'retry-once' }, { agents: 0, agent });
  assert.match(seen[1].prompt, /queue.*at most 3 minute.*Never poll.*once only when hardware_lock explicitly tells you to retry before that deadline/);
  assert.match(seen[1].prompt, /doctrine-result\/1 fenced JSON block/);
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

// --- DCT-ORIGWF/1b: the improvement pass, the combined round and the small-diff self-check. Every new argument is
// optional; with none set, the flow is the default one covered above.
const critics = (calls) => calls.filter((c) => /^doctrine:(critic|auditor)$/.test(c.opts.agentType));
const IMP = (rank, title) => ({ rank, title, benefit: 'b', cost: 'c', risk: 'r', change: 'x', location: 'a.js:1' });
/** Review-changes stubs: a line count, find critics that return `find`, and verifiers that confirm every finding. */
const gate = (ins, del, find = {}) => (p, o) => {
  if (o.label === 'diffstat') return { insertions: ins, deletions: del };
  if (o.label?.startsWith('find:')) return { findings: [], improvements: [], outOfScope: [], ...find };
  if (o.label?.startsWith('verify-')) return { verdicts: [{ id: 'D1-1', real: true, severity: 'low', reason: 'ok' }] };
  return undefined;
};
const RC = { repo: 'F:/a', range: 'x...y' };

test('DCT-ORIGWF/1b: with no new argument review-changes counts nothing and adds no key', async () => {
  const calls = [];
  const { result } = await dryRun('review-changes', RC, { agents: 0 }, { respond: gate(0, 0), calls });
  assert.equal(calls.some((c) => c.opts.label === 'diffstat' || c.opts.label === 'improve'), false);
  for (const key of ['gate', 'mergeGate', 'diffLines', 'improvements', 'outOfScope', 'skipped']) assert.equal(key in result, false, key);
});

test('DCT-ORIGWF/1b: improve runs one critic pass on a 150-line diff and is skipped under-150-lines at 149', async () => {
  const calls = [];
  const yes = await dryRun('review-changes', { ...RC, improve: true }, { agents: 0 }, { respond: gate(100, 50, { improvements: [IMP(1, 'a')] }), calls });
  assert.equal(calls.filter((c) => c.opts.label === 'improve').length, 1);
  assert.equal(calls.find((c) => c.opts.label === 'improve').opts.agentType, 'doctrine:critic');
  assert.equal(yes.result.skipped, undefined);
  assert.equal(yes.result.diffLines, 150);
  assert.ok(yes.result.improvements.length >= 1 && yes.result.improvements.length <= 3);
  const no = [];
  const under = await dryRun('review-changes', { ...RC, improve: true }, { agents: 0 }, { respond: gate(100, 49), calls: no });
  assert.deepEqual(under.result.improvements, []);
  assert.equal(under.result.skipped, 'under-150-lines');
  assert.equal(no.some((c) => c.opts.label === 'improve'), false);
});

test('DCT-ORIGWF/1b: improve skips mechanical and docs-only diffs, but policy text is not skipped for size', async () => {
  for (const diffKind of ['mechanical', 'docs']) {
    const calls = [];
    const { result } = await dryRun('review-changes', { ...RC, improve: true, diffKind }, { agents: 0 }, { respond: gate(300, 0), calls });
    assert.equal(calls.some((c) => c.opts.label === 'improve'), false, diffKind);
    assert.equal(result.skipped, diffKind === 'mechanical' ? 'mechanical' : 'docs-only');
  }
  const calls = [];
  const { result } = await dryRun('review-changes', { ...RC, improve: true, diffKind: 'policy' }, { agents: 0 }, { respond: gate(60, 40), calls });
  assert.equal(calls.some((c) => c.opts.label === 'improve'), true);
  assert.equal(result.skipped, undefined);
});

test('DCT-ORIGWF/1b: smallDiff self-checks at 60 lines with the two flags, and runs a critic otherwise or on a plan gate', async () => {
  const base = { ...RC, smallDiff: true, boundaryTouched: false, checksGreen: true };
  const calls = [];
  const small = await dryRun('review-changes', base, { agents: 0 }, { respond: gate(40, 20), calls });
  assert.equal(small.result.gate, 'self-check');
  assert.equal(small.result.mergeGate, false);
  assert.equal(small.result.verdict, 'self-check');
  assert.equal(small.result.diffLines, 60);
  assert.equal(critics(calls).length, 0);
  const at61 = [];
  const big = await dryRun('review-changes', base, { agents: 0 }, { respond: gate(41, 20), calls: at61 });
  assert.equal(big.result.gate, 'critic');
  assert.ok(critics(at61).length > 0);
  for (const override of [{ boundaryTouched: true }, { boundaryTouched: undefined }, { checksGreen: false }, { checksGreen: undefined }]) {
    const c = [];
    const r = await dryRun('review-changes', { ...base, ...override }, { agents: 0 }, { respond: gate(10, 0), calls: c });
    assert.equal(r.result.gate, 'critic', JSON.stringify(override));
    assert.ok(critics(c).length > 0, JSON.stringify(override));
  }
  const plan = [];
  const p = await dryRun('review-changes', { ...base, gate: 'plan' }, { agents: 0 }, { respond: gate(10, 0), calls: plan });
  assert.equal(plan.some((c) => c.opts.label === 'diffstat'), false);
  assert.equal('gate' in p.result, false);
  assert.ok(critics(plan).length > 0);
});

test('DCT-ORIGWF/1b: combined asks for improvements only on a 200-line diff and keeps them when the round converges', async () => {
  const find = { improvements: [IMP(2, 'b'), IMP(1, 'a')], outOfScope: ['later'] };
  const asked = [];
  const big = await dryRun('review-changes', { ...RC, improve: true, combined: true }, { agents: 0 }, { respond: gate(150, 50, find), calls: asked });
  const findCalls = asked.filter((c) => c.opts.label?.startsWith('find:'));
  assert.ok(findCalls.length > 0 && findCalls.every((c) => c.prompt.includes('Also return at most 3')));
  assert.equal(asked.some((c) => c.opts.label === 'improve'), false, 'the combined round replaces the separate pass');
  assert.equal(big.result.improvements[0].rank, 1);
  assert.deepEqual(big.result.outOfScope, ['later']);
  const small = [];
  const under = await dryRun('review-changes', { ...RC, improve: true, combined: true }, { agents: 0 }, { respond: gate(100, 0, find), calls: small });
  assert.equal(small.filter((c) => c.opts.label?.startsWith('find:')).some((c) => c.prompt.includes('Also return at most 3')), false);
  assert.equal(under.result.skipped, 'under-150-lines');
});

test('DCT-ORIGWF/1b: a combined round that does not converge discards its improvements and runs no separate pass', async () => {
  const calls = [];
  const find = { findings: [{ id: 'D1-1', severity: 'low', title: 't', location: 'a.js:1', evidence: 'e', fix: 'f' }], improvements: [IMP(1, 'a')] };
  const { result } = await dryRun('review-changes', { ...RC, improve: true, combined: true }, { agents: 0 }, { respond: gate(150, 50, find), calls });
  assert.equal(result.verdict, 'findings');
  assert.deepEqual(result.improvements, []);
  assert.equal(result.skipped, 'not-converged');
  assert.equal(calls.some((c) => c.opts.label === 'improve'), false);
});

test('DCT-ORIGWF/1b: implement-node improve runs after convergence on a 150-line diff, skips under 150, and is off by default', async () => {
  const base = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', improve: true };
  const respond = (ins, del) => (p, o) => {
    if (o.label === 'diffstat:N') return { insertions: ins, deletions: del };
    if (o.label?.startsWith('critic:')) return { findings: [] };
    return undefined;
  };
  const yes = [];
  const run = await dryRun('implement-node', base, { agents: 0 }, { respond: respond(100, 50), calls: yes });
  assert.equal(yes.filter((c) => c.opts.label === 'improve:N').length, 1);
  assert.equal(run.result.status, 'converged');
  assert.ok(run.result.improvements.length >= 1);
  assert.equal(run.result.diffLines, 150);
  const no = [];
  const under = await dryRun('implement-node', base, { agents: 0 }, { respond: respond(100, 49), calls: no });
  assert.deepEqual(under.result.improvements, []);
  assert.equal(under.result.skipped, 'under-150-lines');
  assert.equal(no.some((c) => c.opts.label === 'improve:N'), false);
  const off = [];
  const plain = await dryRun('implement-node', { ...base, improve: undefined }, { agents: 0 }, { respond: respond(100, 50), calls: off });
  assert.equal(off.some((c) => c.opts.label === 'diffstat:N' || c.opts.label === 'improve:N'), false);
  for (const key of ['improvements', 'outOfScope', 'skipped', 'diffLines']) assert.equal(key in plain.result, false, key);
  const tier1 = [];
  const t1 = await dryRun('implement-node', { ...base, tier: 1 }, { agents: 0 }, { respond: respond(100, 50), calls: tier1 });
  assert.equal(t1.result.skipped, 'tier-1-budget');
  assert.equal(tier1.some((c) => c.opts.label === 'diffstat:N'), false);
});

test('DCT-ORIGWF/1b: implement-node combined keeps the converged round improvements and runs no separate pass', async () => {
  const calls = [];
  const respond = (p, o) => {
    if (o.label === 'diffstat:N') return { insertions: 200, deletions: 0 };
    if (o.label?.startsWith('critic:')) return { findings: [], improvements: [IMP(1, 'a'), IMP(2, 'b')], outOfScope: ['o'] };
    return undefined;
  };
  const { result } = await dryRun('implement-node', { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', improve: true, combined: true }, { agents: 0 }, { respond, calls });
  assert.ok(calls.filter((c) => c.opts.label?.startsWith('critic:')).every((c) => c.prompt.includes('Also return at most 3')));
  assert.equal(calls.some((c) => c.opts.label === 'improve:N'), false);
  assert.equal(result.improvements[0].rank, 1);
  assert.deepEqual(result.outOfScope, ['o']);
});

test('DCT-ORIGWF/13: with blindCritic unset there is no draft critic and the first critic prompt has no blind note', async () => {
  const seen = [];
  const { result } = await dryRun('research', { question: 'q', tier: 2 }, { agents: 0 }, { calls: seen });
  assert.ok(result.answer !== undefined);
  assert.equal(seen.some((c) => c.opts.label === 'draft-critic'), false);
  const first = seen.find((c) => c.opts.label === 'completeness:1');
  assert.ok(first, 'completeness:1 ran');
  assert.doesNotMatch(first.prompt, /no answer has been written yet/);
});

test('DCT-ORIGWF/13: blindCritic keeps the first critic blind to the answer and gives the finished answer to a second critic', async () => {
  const seen = [];
  const respond = (p, o) => (o.label === 'synthesize' ? { answer: 'SYNTH-ANSWER-XYZ', confidence: 'high', claims: [], gaps: [] } : undefined);
  const { result } = await dryRun('research', { question: 'q', tier: 2, blindCritic: true }, { agents: 0 }, { respond, calls: seen });
  const first = seen.find((c) => c.opts.label === 'completeness:1');
  assert.ok(first, 'completeness:1 ran');
  assert.match(first.prompt, /no answer has been written yet/);
  assert.doesNotMatch(first.prompt, /SYNTH-ANSWER-XYZ/);
  assert.doesNotMatch(first.prompt, /Answer:/);
  const second = seen.filter((c) => c.opts.label === 'draft-critic');
  assert.equal(second.length, 1);
  assert.match(second[0].prompt, /SYNTH-ANSWER-XYZ/);
  assert.equal(second[0].opts.agentType, 'doctrine:critic');
  assert.equal(second[0].opts.model, 'sonnet');
  assert.ok(seen.indexOf(second[0]) > seen.indexOf(seen.find((c) => c.opts.label === 'synthesize')), 'the second critic reads the finished answer');
  assert.equal(result.answer, 'SYNTH-ANSWER-XYZ');
});

test('DCT-ORIGWF/13: disagreements from the second critic are kept as gaps, not voted on, and a failed critic is recorded', async () => {
  const respond = (p, o) => {
    if (o.label === 'synthesize') return { answer: 'A', confidence: 'medium', claims: [], gaps: ['own gap'] };
    if (o.label === 'draft-critic') return { disagreements: ['claim 2 goes beyond the ledger', 'confidence is too high'] };
    return undefined;
  };
  const { result } = await dryRun('research', { question: 'q', tier: 2, blindCritic: true }, { agents: 0 }, { respond });
  assert.deepEqual(result.gaps, ['own gap', 'draft critic disagreement: claim 2 goes beyond the ledger', 'draft critic disagreement: confidence is too high']);
  assert.equal(result.confidence, 'medium');
  const failed = await dryRun('research', { question: 'q', tier: 2, blindCritic: true }, { agents: 0 }, { respond: (p, o) => (o.label === 'draft-critic' ? null : respond(p, o)) });
  assert.ok(failed.result.gaps.includes('draft critic failed; the answer was not checked against the ledger'));
});

test('DCT-ORIGWF/13: blindCritic is ignored at tier 1, which keeps its two agents', async () => {
  const { agents } = await dryRun('research', { question: 'q', tier: 1, blindCritic: true });
  assert.equal(agents, 2);
});

test('DCT-ORIGWF/13: record returns the paper-research record built from the run, and nothing is returned without it', async () => {
  const withRecord = await dryRun('research', { question: 'q', context: 'c', tier: 2, record: true }, { agents: 0 });
  const rec = withRecord.result.record;
  assert.equal(rec.goal, 'q');
  assert.deepEqual(rec.prompt, { question: 'q', context: 'c' });
  assert.match(rec.methods, /search angles/);
  assert.ok(Array.isArray(rec.dates) && Array.isArray(rec.sources) && Array.isArray(rec.limitations));
  assert.equal(rec.sources.length, withRecord.result.coverage.read);
  const plain = await dryRun('research', { question: 'q', tier: 2 }, { agents: 0 });
  assert.equal('record' in plain.result, false);
});

// --- DCT-ORIGWF/13b: digest-links. A link is judged from its fetched transcript only; tier 1 digests one link.
const DL = ['https://video.example.org/watch?v=alpha', 'https://blog.example.org/beta'];
const DL_RECORDS = [{ link: 'https://www.blog.example.org/beta/', decision: 'rejected', reason: 'superseded' }];

test('DCT-ORIGWF/13b: a link with no transcript is not judged: fetch only, transcript false, unverified-from-title, no research (B1)', async () => {
  const children = [];
  const counter = { agents: 0, children };
  const respond = (p, o) => (o.label === 'fetch:1' ? { title: 't', source: 's', description: 'd', transcript: false, technique: true, summary: 'x' } : undefined);
  const { result } = await dryRun('digest-links', { links: [DL[0]], tier: 2 }, counter, { respond });
  assert.equal(result.digests[0].transcript, false);
  assert.equal(result.digests[0].verdict, 'unverified-from-title');
  assert.equal(counter.agents, 1, 'only the fetch ran: no fit without a transcript');
  assert.equal(children.length, 0, 'a link without a transcript starts no research');
});

test('DCT-ORIGWF/13b: a rejected record matched by normalised URL returns priorRejection; an unmatched link does not (B2)', async () => {
  const { result } = await dryRun('digest-links', { links: DL, records: DL_RECORDS, tier: 2 }, { agents: 0 });
  assert.equal(result.digests.find((d) => d.link === DL[1]).priorRejection, 'superseded');
  assert.equal('priorRejection' in result.digests.find((d) => d.link === DL[0]), false);
});

test('DCT-ORIGWF/13b: tier 1 digests the first link in at most 2 agents, starts no research and lists the rest as unverified (A2)', async () => {
  const children = [];
  const { agents, result } = await dryRun('digest-links', { links: DL, records: DL_RECORDS, roadmap: 'r', tier: 1 }, { agents: 0, children });
  assert.ok(agents >= 1 && agents <= 2, `agents ${agents}`);
  assert.equal(children.length, 0);
  assert.deepEqual(result.digests.map((d) => d.link), [DL[0]]);
  assert.deepEqual(result.unverified.map((u) => u.link), [DL[1]]);
  assert.match(result.unverified[0].reason, /tier 1/);
  assert.equal(result.pushed, false);
});

test('DCT-ORIGWF/13b: research runs as the child only for a transcript that shows a technique and fits, with the link in its context', async () => {
  const children = [];
  const respond = (p, o) => (o.label === 'fit:1' ? { verdict: 'reject', confidence: 'low', fit: 'no fit', reason: 'no fit' } : undefined);
  const { result } = await dryRun('digest-links', { links: DL, tier: 2 }, { agents: 0, children }, { respond });
  assert.equal(children.length, 1, 'only the adopted technique starts research');
  assert.equal(children[0].tier, 2);
  assert.match(children[0].context, /blog\.example\.org\/beta/);
  assert.equal(result.digests[0].evidence, undefined);
  assert.ok(Array.isArray(result.digests[1].evidence.gaps));
});

test('DCT-ORIGWF/13b: a watch verdict returns a watchEntry for root to record; a failed fetch is unverified, never a digest', async () => {
  const respond = (p, o) => {
    if (o.label === 'fit:1') return { verdict: 'watch', confidence: 'medium', fit: 'later', reason: 'revisit after the 0.16 train' };
    if (o.label === 'fetch:2') return null;
    return undefined;
  };
  const { result } = await dryRun('digest-links', { links: DL, tier: 2 }, { agents: 0, children: [] }, { respond });
  assert.deepEqual(result.digests[0].watchEntry, { link: DL[0], reason: 'revisit after the 0.16 train' });
  assert.deepEqual(result.unverified, [{ link: DL[1], reason: 'the fetch stage failed' }]);
  assert.equal(result.digests.length, 1);
});

test('DCT-ORIGWF/13b: every agent sets model and effort, and ceiling clamps the stage models', async () => {
  const opts = [];
  await dryRun('digest-links', { links: DL, tier: 3 }, { agents: 0, opts, children: [] });
  assert.ok(opts.length > 0);
  for (const o of opts) assert.ok(o.model && o.effort, o.label);
  const light = [];
  await dryRun('digest-links', { links: [DL[0]], tier: 2, ceiling: 'light' }, { agents: 0, opts: light, children: [] });
  assert.equal(light.find((o) => o.label === 'fit:1').model, 'haiku');
  assert.equal(light.find((o) => o.label === 'fetch:1').model, 'haiku');
});

// --- DCT-ORIGWF/17b: memory-prune. Read-only; one disposition per entry; a failed batch is unchecked, never kept.
const memories = (n) => Array.from({ length: n }, (_, i) => ({ file: `note-${i + 1}.md`, hook: `hook ${i + 1}` }));
const memoryIds = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `m${from + i}`);
const dispositionsFor = (ids) => ids.map((id, i) => ({ id, disposition: i % 2 ? 'delete' : 'keep', evidence: 'checked', correction: '' }));

test('DCT-ORIGWF/17b: every entry gets exactly one disposition; a failed batch leaves its entries unchecked, never kept (B2)', async () => {
  const respond = (p, o) => {
    if (o.label === 'list') return { entries: memories(12) };
    if (o.label === 'check:1') return { dispositions: dispositionsFor(memoryIds(1, 10)), contradictions: [] };
    if (o.label === 'check:2') return null;
    return undefined;
  };
  const { result } = await dryRun('memory-prune', { memoryDir: 'F:/memory', tier: 2 }, { agents: 0 }, { respond });
  const all = [...result.keep, ...result.update, ...result.delete, ...result.unchecked].map((r) => r.id);
  assert.equal(all.length, 12);
  assert.equal(new Set(all).size, 12, 'one disposition per entry');
  assert.deepEqual(result.unchecked.map((u) => u.id), ['m11', 'm12']);
  assert.match(result.unchecked[0].reason, /check stage failed/);
  assert.equal(result.verified, false);
  assert.equal(result.pushed, false);
});

// --- walk-journeys
const WJ_STEP = (n, verdict, extra = {}) => ({ n, verdict, observation: 'seen', evidence: 'shot.png', heuristic: 'none', severity: 'none', externalEffect: false, staleJourney: false, ...extra });
const WJ_WALK = (steps, variantsNotCovered = []) => ({ journeys: [{ id: 'j1', steps, variantsCovered: ['390 light'], variantsNotCovered }] });

test('walk-journeys: external effects are listed unverified and not run (B1); a fail step gets a verifier and a pass step does not (B2)', async () => {
  const labels = [];
  const agent = (prompt, opts) => {
    labels.push(opts.label);
    if (opts.label === 'walk:j1') return WJ_WALK([WJ_STEP(1, 'pass'), WJ_STEP(2, 'fail', { heuristic: '9', severity: 'major' }), WJ_STEP(3, 'pass', { externalEffect: true })]);
    if (opts.label === 'verify:j1:a') return { steps: [{ n: 2, verdict: 'fail', reason: 'confirmed' }] };
    return null;
  };
  const { result, agents } = await dryRun('walk-journeys', { target: 't', revision: 'r', journeys: ['j1'] }, { agents: 0, agent });
  assert.deepEqual(labels, ['walk:j1', 'verify:j1:a']);
  assert.equal(agents, 2);
  const [j] = result.journeys;
  assert.equal(j.result, 'fail');
  assert.equal(j.steps[2].verdict, 'unverified');
  assert.ok(result.unverified.some((m) => /j1 step 3: external effect not run/.test(m)), result.unverified.join('\n'));
  assert.deepEqual(result.findings.map((f) => f.id), ['j1#2']);
  assert.equal(result.verified, false);
  assert.equal(result.pushed, false);
});

test('DCT-ORIGWF/17b: tier 1 checks one batch of ten in at most 2 agents and lists the rest as unchecked for this tier (A2)', async () => {
  const respond = (p, o) => {
    if (o.label === 'list') return { entries: memories(12) };
    if (o.label === 'check:1') return { dispositions: dispositionsFor(memoryIds(1, 10)), contradictions: [] };
    return undefined;
  };
  const { agents, result } = await dryRun('memory-prune', { memoryDir: 'F:/memory', tier: 1 }, { agents: 0 }, { respond });
  assert.equal(agents, 2, 'the list and one check');
  assert.deepEqual(result.unchecked.map((u) => u.id), ['m11', 'm12']);
  assert.match(result.unchecked[0].reason, /not run at tier 1/);
  assert.equal(result.verified, false);
});

test('DCT-ORIGWF/17b: a contradiction is kept only when every id it names is an entry of this run', async () => {
  const respond = (p, o) => {
    if (o.label === 'list') return { entries: memories(2) };
    if (o.label === 'check:1') return {
      dispositions: dispositionsFor(['m1', 'm2']),
      contradictions: [{ ids: ['m1', 'm2'], evidence: 'both claim the same path' }, { ids: ['m1', 'zz9'], evidence: 'names an unknown entry' }],
    };
    return undefined;
  };
  const { result } = await dryRun('memory-prune', { memoryDir: 'F:/memory' }, { agents: 0 }, { respond });
  assert.deepEqual(result.contradictions, [{ ids: ['m1', 'm2'], evidence: 'both claim the same path' }]);
  assert.equal(result.verified, true);
});

test('DCT-ORIGWF/17b: every stage is read-only (no write, commit or push instruction; no root-only skill) and sets model and effort (B1, A6)', async () => {
  const calls = [];
  const opts = [];
  await dryRun('memory-prune', { memoryDir: 'F:/memory', tier: 3, ceiling: 'light' }, { agents: 0, opts }, { calls });
  assert.ok(calls.length > 0);
  for (const c of calls) {
    assert.doesNotMatch(c.prompt, /\b(write|commit|push)\b/i);
    assert.doesNotMatch(c.prompt, /\b(recovery|dispatch|implementation-planning|review-gates|git-publication)\b/i);
    assert.ok(c.opts.model && c.opts.effort, c.opts.label);
  }
  assert.equal(calls[0].opts.model, 'haiku');
});

test('DCT-ORIGWF/17b: with no memoryDir the script returns a problem and starts no agent', async () => {
  const { agents, result } = await dryRun('memory-prune', { memoryDir: '' }, { agents: 0 });
  assert.equal(agents, 0);
  assert.equal(result.problem, 'memoryDir is required');
  assert.equal(result.verified, false);
  assert.equal(result.pushed, false);
});

test('migrate partitions writers by worktree and never certifies a partial run', async () => {
  const counts = [];
  for (const tier of [1, 2, 3]) {
    const calls = [];
    const { result, agents } = await dryRun('migrate', { transform: 'Rename f to g', tier, ceiling: 'light' }, { agents: 0, calls });
    counts.push(agents);
    assert.equal(result.remaining.length, tier === 1 ? 1 : 0);
    assert.equal(result.verified, tier > 1);
    assert.equal(result.pushed, false);
    assert.ok(calls.every(({ opts }) => opts.model === 'haiku' && opts.effort === 'low'));
    assert.equal(calls.filter(({ opts }) => opts.isolation === 'worktree').length, tier === 1 ? 1 : 2);
    assert.equal(calls.at(-1).opts.agentType, 'doctrine:critic');
  }
  assert.deepEqual(counts, [3, 6, 7]);
});

test('migrate refuses unsafe or overlapping sets before writing', async () => {
  for (const path of ['../x', 'src/../x', 'C:/x', '/tmp/x', 'SRC/X']) {
    const { result, agents } = await dryRun('migrate', { transform: 'Rename' }, { agents: 0 },
      { respond: () => ({ sets: [['src/x'], [path]], report: 'inventory' }) });
    assert.equal(agents, 1);
    assert.equal(result.verified, false);
  }
});

test('upgrade-deps delegates once, limits tier 1 to one bump and clamps all stages', async () => {
  const bumps = ['alpha 1 to 2', 'beta 2 to 3'];
  for (const tier of [1, 2, 3]) {
    const calls = [];
    const children = [];
    const { result, agents } = await dryRun('upgrade-deps', { bumps, tier, ceiling: 'light' }, { agents: 0, calls, children });
    assert.equal(children.length, 1);
    assert.equal(children[0].transform.includes(bumps[1]), tier !== 1);
    assert.equal(agents, [0, 3, 8, 9][tier]);
    assert.equal(calls[0].opts.agentType, 'doctrine:researcher');
    assert.equal(calls.at(-1).opts.agentType, 'doctrine:validator');
    assert.ok(calls.every(({ opts }) => opts.model === 'haiku' && opts.effort === 'low'));
    assert.deepEqual(result.remaining, tier === 1 ? bumps.slice(1) : []);
    assert.equal(result.verified, tier !== 1);
    assert.equal(result.pushed, false);
  }
});

test('upgrade-deps blocks failed migration without another writer or a validation pass', async () => {
  const calls = [];
  const counter = { agents: 0, calls, agent: (_, opts) => opts.label === 'write:1' ? null : fake(opts.schema) };
  const { result } = await dryRun('upgrade-deps', { tier: 1, bumps: ['alpha 1 to 2'] }, counter);
  assert.deepEqual(calls.map(({ opts }) => opts.label), ['notes', 'write:1']);
  assert.equal(result.verified, false);
});
const PLAN_TABLE = `| ID | Status | Depends on | Owner | Paths | PR |
| -- | -- | -- | -- | -- | -- |
| N1 | pending | none | | | |
| N2 | pending | none | | | |
| N3 | pending | N1 | | | |`;
const PLAN_ACCEPT = [{ id: 'N1', checks: ['ok'] }, { id: 'N2', checks: ['ok'] }, { id: 'N3', checks: ['ok'] }];

test('plan-check pickup: the ready set equals swarm-roadmap on the same nodes, and the table parser agrees (B1, B5)', async () => {
  const swarm = { agents: 0, children: [] };
  await dryRun('swarm-roadmap', { nodes: NODES, tier: 2 }, swarm);
  const dispatched = swarm.children.map((c) => c.id).sort();
  const fromNodes = (await dryRun('plan-check', { mode: 'pickup', nodes: NODES, tier: 2 })).result;
  assert.deepEqual([...fromNodes.ready].sort(), dispatched);
  assert.deepEqual(fromNodes.ready, ['N1', 'N2']);
  assert.deepEqual(fromNodes.waiting, [{ id: 'N3', by: ['N1'] }]);
  const fromTable = (await dryRun('plan-check', { mode: 'pickup', table: PLAN_TABLE, acceptance: PLAN_ACCEPT, tier: 2 })).result;
  assert.deepEqual(fromTable.ready, fromNodes.ready);
  assert.deepEqual(fromTable.waiting, fromNodes.waiting);
});

test('plan-check pickup: a node without acceptance, an unknown dependency or an owner-deferred row is blocked with its reason', async () => {
  const table = `| ID | Status | Depends on | Owner | Paths | PR |
| -- | -- | -- | -- | -- | -- |
| B1 | pending | none | | | |
| B2 | pending | none | | | |
| B3 | pending | PR #64 | | | |
| B4 | owner-deferred | none | | | |`;
  const acceptance = [{ id: 'B2', checks: ['ok'] }, { id: 'B3', checks: ['ok'] }, { id: 'B4', checks: ['ok'] }];
  const run = (await dryRun('plan-check', { mode: 'pickup', table, acceptance, tier: 1 })).result;
  assert.deepEqual(run.ready, ['B2']);
  const reason = Object.fromEntries(run.blocked.map((b) => [b.id, b.reason]));
  assert.equal(reason.B1, 'no acceptance checks written');
  assert.equal(reason.B4, 'owner-deferred');
  assert.match(reason.B3 ?? '', /unknown deps/);
  assert.ok(run.graphProblems.some((p) => p.kind === 'dangling' && p.id === 'B3'));
});

test('plan-check pickup: tier 1 checks no in-progress row, tier 2 checks it once and reports a merged one as stale', async () => {
  const nodes = [
    { id: 'P1', status: 'done', deps: [], gated: false, acceptance: [] },
    { id: 'P2', status: 'in-progress', deps: ['P1'], gated: false, acceptance: ['ok'] },
  ];
  const t1 = await dryRun('plan-check', { mode: 'pickup', nodes, tier: 1 }, { agents: 0 });
  assert.equal(t1.result.unverified.length, 1);
  assert.equal(t1.result.verified, false);
  const counter = { agents: 0 };
  const t2 = await dryRun('plan-check', { mode: 'pickup', nodes, repos: { R: 'F:/r' }, tier: 2 }, counter);
  assert.equal(counter.agents, 1);
  assert.equal(t2.result.stale.length, 1, 'the fake explorer reports the first enum value, merged');
  assert.equal(t2.result.stale[0].id, 'P2');
});

test('plan-check gate: a cycle, a dangling edge and a node without acceptance are graph problems with no agent call (B2)', async () => {
  const bad = [
    { id: 'C1', status: 'pending', deps: ['C2'], gated: false, acceptance: ['ok'] },
    { id: 'C2', status: 'pending', deps: ['C1'], gated: false, acceptance: ['ok'] },
    { id: 'D1', status: 'pending', deps: ['NOPE'], gated: false, acceptance: ['ok'] },
    { id: 'A1', status: 'pending', deps: [], gated: false, acceptance: [] },
  ];
  const counter = { agents: 0 };
  const run = await dryRun('plan-check', { mode: 'gate', nodes: bad, tier: 2 }, counter);
  assert.equal(counter.agents, 0);
  assert.equal(run.result.status, 'graph-problems');
  assert.deepEqual([...new Set(run.result.graphProblems.map((p) => p.kind))].sort(), ['cycle', 'dangling', 'no-acceptance']);
});

test('plan-check gate: a clean graph always goes through the critic, never self-checks, and every agent sets model and effort (B6)', async () => {
  const counter = { agents: 0, calls: [] };
  const run = await dryRun('plan-check', { mode: 'gate', nodes: NODES, tier: 2 }, counter);
  assert.ok(counter.calls.some((c) => c.opts.label === 'critic:gate'), 'the critic ran');
  assert.ok(['pass', 'findings'].includes(run.result.status), run.result.status);
  for (const c of counter.calls) assert.ok(c.opts.model && c.opts.effort, JSON.stringify(c.opts));
});

test('plan-check gate: at tier 1 a critic finding is unverified, because the refuting pass is tier 2 and up', async () => {
  const run = await dryRun('plan-check', { mode: 'gate', nodes: NODES, tier: 1 });
  if (run.result.findings.length) {
    assert.equal(run.result.verified, false);
    assert.ok(run.result.remaining.some((r) => /tier 2/.test(r)));
  } else {
    assert.equal(run.result.verified, true);
  }
});

test('plan-check consolidate: returns a draft, writes and pushes nothing, and the script has no write or push call (B3)', async () => {
  const run = await dryRun('plan-check', { mode: 'consolidate', scope: 'x', repo: 'F:/a', tier: 1 });
  assert.equal(run.result.wrote, false);
  assert.equal(run.result.pushed, false);
  assert.equal(typeof run.result.draft, 'string');
  const src = readFileSync(join(root, 'workflows', 'plan-check.js'), 'utf8');
  assert.doesNotMatch(src, /writeFile|appendFile|git push|gh pr (create|merge|ready)|\bpublish\b/);
});

test('roadmap-sync: the shared node-table fixture gives the expected ready, blocked, dangling and flip sets', async () => {
  const fixture = JSON.parse(readFileSync(join(root, 'tests/check-docs/node-table-fixture.json'), 'utf8'));
  const agent = (prompt, opts) => {
    if (opts.label.startsWith('facts:')) return fixture.facts;
    if (opts.label === 'edit') return { changed: [], changelogLine: '', skipped: [] };
    return { head: 'abc1234', files: [], verdict: 'pass', violations: [], reason: 'ok' };
  };
  const { result } = await dryRun('roadmap-sync', { plan: 'roadmap.md', worktree: 'F:/w', repo: 'roadmap' }, { agents: 0, agent });
  assert.equal(result.status, 'synced');
  assert.deepEqual(result.ready, fixture.expected.ready);
  assert.deepEqual(result.blocked, fixture.expected.blocked);
  assert.deepEqual(result.dangling, fixture.expected.dangling);
  assert.deepEqual(result.flips.map(({ id, to }) => ({ id, to })), fixture.expected.flips);
});

test('roadmap-sync: a table with no flip, drift or count change makes no edit and no critic call', async () => {
  const calls = [];
  const agent = (prompt, opts) => {
    calls.push(opts.label);
    return { table: { columns: ['ID', 'Status', 'Depends on', 'Owner', 'Paths', 'PR'], rows: [{ id: 'N1', status: 'done', deps: [], pr: '', prRepo: 'roadmap' }], crlf: false, revisionLine: '', countsLine: '', declaredCounts: [], snapshotReady: [] }, prs: [] };
  };
  const { result } = await dryRun('roadmap-sync', { plan: 'roadmap.md', worktree: 'F:/w', repo: 'roadmap' }, { agents: 0, agent });
  assert.equal(result.status, 'no-change');
  assert.equal(result.verified, true);
  assert.deepEqual(calls, ['facts:roadmap']);
});

test('roadmap-sync: the edit prompt keeps CRLF line endings and carries the computed revision line', async () => {
  const fixture = JSON.parse(readFileSync(join(root, 'tests/check-docs/node-table-fixture.json'), 'utf8'));
  const prompts = {};
  const agent = (prompt, opts) => {
    if (opts.label.startsWith('facts:')) return fixture.facts;
    if (opts.label === 'edit') { prompts.edit = prompt; return { changed: [], changelogLine: '', skipped: [] }; }
    prompts.verify = prompt;
    return { head: 'abc1234', files: [], verdict: 'pass', violations: [], reason: 'ok' };
  };
  await dryRun('roadmap-sync', { plan: 'roadmap.md', worktree: 'F:/w', repo: 'roadmap' }, { agents: 0, agent });
  assert.ok(fixture.facts.table.crlf, 'the shared fixture is a CRLF file');
  assert.match(prompts.edit, /uses CRLF line endings; every line you write keeps CRLF line endings/);
  assert.match(prompts.edit, /replace the revision line "Revision r1" with exactly this text: "Revision r1; sync from PR facts: N2 to done, N3 to in progress; 6 rows, 2 done"/);
  assert.match(prompts.verify, /revision line equals the expected revisionLine/);
});

test('roadmap-sync: an LF plan keeps LF and an added row plus the changelog are named in the edit prompt', async () => {
  const fixture = JSON.parse(readFileSync(join(root, 'tests/check-docs/node-table-fixture.json'), 'utf8'));
  const facts = structuredClone(fixture.facts);
  facts.table.crlf = false;
  facts.table.revisionLine = '';
  const prompts = {};
  const agent = (prompt, opts) => {
    if (opts.label.startsWith('facts:')) return facts;
    if (opts.label === 'edit') { prompts.edit = prompt; return { changed: [], changelogLine: 'N7 added', skipped: [] }; }
    return { head: 'abc1234', files: [], verdict: 'pass', violations: [], reason: 'ok' };
  };
  const addRows = [{ id: 'N7', status: 'pending', deps: ['N1'], owner: '', paths: '', pr: '' }];
  const { result } = await dryRun('roadmap-sync', { plan: 'roadmap.md', worktree: 'F:/w', repo: 'roadmap', addRows, changelog: 'changelog.d/x.md' }, { agents: 0, agent });
  assert.equal(result.status, 'synced');
  assert.match(prompts.edit, /uses LF line endings; keep LF/);
  assert.doesNotMatch(prompts.edit, /CRLF/);
  assert.match(prompts.edit, /"id":"N7"/);
  assert.match(prompts.edit, /changelog\.d\/x\.md/);
  for (const id of ['N2', 'N3', 'N7']) assert.ok(prompts.edit.includes(`"id":"${id}"`), `edit prompt names ${id}`);
  assert.match(prompts.edit, /the plan has no revision line to update; change none/);
});

test('walk-journeys: tier 3 runs a refuting critic, and a disagreement is disputed (not verified)', async () => {
  const agent = (prompt, opts) => {
    if (opts.label === 'walk:j1') return WJ_WALK([WJ_STEP(1, 'friction', { heuristic: '6', severity: 'minor' })]);
    if (opts.label === 'verify:j1:a') return { steps: [{ n: 1, verdict: 'friction', reason: 'a' }] };
    if (opts.label === 'verify:j1:b') return { steps: [{ n: 1, verdict: 'pass', reason: 'b' }] };
    return null;
  };
  const { result, agents } = await dryRun('walk-journeys', { target: 't', revision: 'r', journeys: ['j1'], tier: 3 }, { agents: 0, agent });
  assert.equal(agents, 3);
  assert.equal(result.journeys[0].steps[0].verdict, 'disputed');
  assert.equal(result.journeys[0].result, 'unverified');
  assert.equal(result.findings[0].id, 'j1#1');
  assert.equal(result.verified, false);
});

test('walk-journeys: tier 1 runs one navigator for every journey, verifies nothing and is never verified', async () => {
  const labels = [];
  const agent = (prompt, opts) => {
    labels.push(opts.label);
    return { journeys: [{ id: 'j1', steps: [WJ_STEP(1, 'fail', { heuristic: '1', severity: 'blocker' })], variantsCovered: [], variantsNotCovered: ['dark'] }, { id: 'j2', steps: [WJ_STEP(1, 'pass')], variantsCovered: ['dark'], variantsNotCovered: [] }] };
  };
  const { result, agents } = await dryRun('walk-journeys', { target: 't', revision: 'r', journeys: ['j1', 'j2'], tier: 1 }, { agents: 0, agent });
  assert.deepEqual(labels, ['walk:all']);
  assert.equal(agents, 1);
  assert.deepEqual(result.journeys.map((j) => j.result), ['fail', 'pass']);
  assert.equal(result.verified, false);
  assert.ok(result.unverified.some((m) => /tier 1: the fail and friction steps of j1/.test(m)));
});

// --- release-gates

const RG = (name, over = {}) => ({ name, repo: `F:/${name}`, version: '1.2.0', tag: 'v1.2.0', changelog: 'CHANGELOG.md', pins: ['package.json'], dryRun: 'npm publish --dry-run', intended: ['package.json', 'index.js'], ...over });
const HEAD = 'abc123';
/** Canned validator facts by label; `over` replaces the reply of one label. */
const rgReply = (over = {}) => (prompt, opts) => {
  const label = opts.label;
  const gate = /^gate(\d):/.exec(label)?.[1] ?? (label.startsWith('gates:') ? 'all' : null);
  const facts = {
    1: { branch: 'main', defaultBranch: 'main', clean: true, upToDate: true, head: HEAD },
    2: { sha: HEAD, checks: [{ name: 'unit', conclusion: 'success' }] },
    3: { manifestVersion: '1.2.0', changelogVersion: '1.2.0', tagExists: false, tagCommit: '', pins: [{ file: 'package.json', version: '1.2.0' }] },
    4: { leaseGranted: true, exit: 0, files: ['package.json', 'index.js'] },
  };
  if (over[label] !== undefined) return over[label];
  if (gate === 'all') return { g1: facts[1], g2: facts[2], g3: facts[3], g4: facts[4] };
  if (gate) return facts[gate];
  if (label === 'critic') return { advice: [{ package: 'app', gate: 4, missing: 'm', check: 'c' }, { package: 'zz', gate: 9, missing: 'x', check: 'y' }] };
  if (label.startsWith('install:')) return { leaseGranted: true, installExit: 0, smokeExit: 0, installedVersion: '1.2.0', withdraw: 'deprecate', irreversible: ['the number is spent'] };
  return null;
};

test('release-gates: pre returns one row per gate 1 to 4 per package in dependency order, all pass, nothing published (B1, B2)', async () => {
  const { result, agents } = await dryRun('release-gates', { packages: [RG('app', { dependsOn: ['lib'] }), RG('lib')] }, { agents: 0, agent: rgReply() });
  assert.deepEqual(result.order, ['lib', 'app']);
  assert.deepEqual(result.rows.map((r) => `${r.package}${r.gate}`), ['lib1', 'lib2', 'lib3', 'lib4', 'app1', 'app2', 'app3', 'app4']);
  assert.ok(result.rows.every((r) => r.status === 'pass'));
  assert.equal(result.verified, true);
  assert.equal(agents, 8);
  assert.equal(result.published, false);
  assert.equal(result.pushed, false);
  assert.equal(result.authorizes, 'root');
  const src = readFileSync(join(root, 'workflows', 'release-gates.js'), 'utf8');
  assert.doesNotMatch(src, /\b(npm|cargo|twine|pnpm|yarn)\s+(publish|upload)\b(?![^\n]*--dry-run)/, 'no non-dry publish string');
  assert.doesNotMatch(src, /git\s+push|git\s+tag\b|gh\s+release/, 'no tag push or release command');
});

test('release-gates: code decides the rows, a validator verdict is never copied, a SHA mismatch fails gate 2', async () => {
  const bad = rgReply({
    'gate2:app': { sha: 'other', checks: [{ name: 'unit', conclusion: 'success' }] },
    'gate3:app': { manifestVersion: '1.1.0', changelogVersion: '1.2.0', tagExists: false, tagCommit: '', pins: [{ file: 'package.json', version: '1.2.0' }] },
    'gate4:app': { leaseGranted: true, exit: 0, files: ['package.json', 'extra.js'] },
  });
  const { result } = await dryRun('release-gates', { packages: [RG('app')] }, { agents: 0, agent: bad });
  assert.deepEqual(result.rows.map((r) => r.status), ['pass', 'fail', 'fail', 'fail']);
  assert.match(result.rows[1].evidence, /other/);
  assert.equal(result.packages[0].ready, false);
  assert.equal(result.verified, false);
});

test('release-gates: a refused lease leaves a gate unverified, and only then the critic runs, never changing a status', async () => {
  const refused = rgReply({ 'gate4:app': { leaseGranted: false, exit: 0, files: [] } });
  const { result, agents } = await dryRun('release-gates', { packages: [RG('app')] }, { agents: 0, agent: refused });
  assert.deepEqual(result.rows.map((r) => r.status), ['pass', 'pass', 'pass', 'unverified']);
  assert.equal(agents, 5);
  assert.equal(result.verified, false);
  assert.deepEqual(result.advice.map((x) => [x.package, x.gate]), [['app', 4]], 'advice for a row that is not unverified is dropped');
  const clean = await dryRun('release-gates', { packages: [RG('app')] }, { agents: 0, agent: rgReply() });
  assert.equal(clean.agents, 4, 'no critic when nothing is unverified');
});

test('release-gates: a command that is not a dry run is refused and never reaches an agent (B1)', async () => {
  const calls = [];
  const { result } = await dryRun('release-gates', { packages: [RG('app', { dryRun: 'npm publish' })] }, { agents: 0, agent: rgReply() }, { calls });
  assert.equal(result.rows[3].status, 'unverified');
  assert.match(result.rows[3].evidence, /refused/);
  assert.ok(!calls.some((c) => c.opts.label === 'gate4:app'));
  assert.ok(calls.every((c) => !/npm publish(?! --dry-run)/.test(c.prompt)));
});

test('release-gates: a dry-run flag with a value, a chained command or a redirect is still refused (B1)', async () => {
  const bad = ['npm publish --dry-run=false', 'npm publish --dry-run && npm publish', 'twine check dist/* ; twine upload dist/*', 'npm publish --dry-run\nnpm publish', 'npm publish --dry-run | tee x', 'npm publish --dry-run $(id)', 'npm publish --dry-run `id`', 'npm publish --dry-run > out'];
  for (const cmd of bad) {
    const calls = [];
    const { result } = await dryRun('release-gates', { packages: [RG('app', { dryRun: cmd })] }, { agents: 0, agent: rgReply() }, { calls });
    assert.equal(result.rows[3].status, 'unverified', cmd);
    assert.match(result.rows[3].evidence, /refused/, cmd);
    assert.ok(!calls.some((c) => c.opts.label === 'gate4:app'), cmd);
  }
  const post = await dryRun('release-gates', { mode: 'post', packages: [RG('app', { install: 'npm install app@1.2.0 && npm publish', smoke: 'app --version' })] }, { agents: 0, agent: rgReply() });
  assert.equal(post.result.rows[0].status, 'unverified');
});

test('release-gates: tier 1 is one validator for the first package and returns verified false', async () => {
  const { result, agents } = await dryRun('release-gates', { tier: 1, packages: [RG('lib'), RG('app', { dependsOn: ['lib'] })] }, { agents: 0, agent: rgReply() });
  assert.equal(agents, 1);
  assert.equal(result.rows.length, 4);
  assert.deepEqual(result.remaining, ['app']);
  assert.equal(result.verified, false);
});

test('release-gates: post checks install, smoke and rollback, and stops at the first failed install', async () => {
  const pkgs = ['lib', 'app'].map((n) => RG(n, { install: `npm install ${n}@1.2.0`, smoke: `${n} --version` }));
  const ok = await dryRun('release-gates', { mode: 'post', packages: pkgs }, { agents: 0, agent: rgReply() });
  assert.deepEqual(ok.result.rows.map((r) => [r.gate, r.status]), [[6, 'pass'], [7, 'pass'], [6, 'pass'], [7, 'pass']]);
  assert.equal(ok.result.verified, true);
  const failed = rgReply({ 'install:lib': { leaseGranted: true, installExit: 1, smokeExit: -1, installedVersion: '', withdraw: 'w', irreversible: ['i'] } });
  const stopped = await dryRun('release-gates', { mode: 'post', packages: pkgs }, { agents: 0, agent: failed });
  assert.equal(stopped.result.rows[0].status, 'fail');
  assert.deepEqual(stopped.result.remaining, ['app']);
  assert.equal(stopped.result.verified, false);
});

test('release-gates: the ceiling clamps every stage; the release skill keeps gate 5 and the tag push with root (B3)', async () => {
  const counter = { agents: 0, opts: [], agent: rgReply({ 'gate4:app': { leaseGranted: false, exit: 0, files: [] } }) };
  await dryRun('release-gates', { ceiling: 'haiku', packages: [RG('app')] }, counter);
  assert.ok(counter.opts.length === 5 && counter.opts.every((o) => o.model === 'haiku' && o.effort));
  const release = readFileSync(join(root, 'skills', 'operations', 'release.md'), 'utf8');
  assert.match(release, /run `workflow release-gates`/);
  assert.match(release, /Gate 5[^.]*and the tag push stay with root/);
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

// --- salvage-leaf
const SALVAGE = { worktree: 'F:/w', task: 'node/x', preserveDir: 'F:/p', goals: ['g1'], acceptance: ['a1'], expectedHead: 'h1', leafStopped: true };
const inspectReply = (over = {}) => (prompt, opts) => (opts.label === 'inspect' ? {
  preserved: { ok: true, patchPath: 'F:/p/node-x.patch', head: 'h1' },
  snapshot: { head: 'h1', dirty: ['a.js'], untracked: [] },
  lastReport: 'stuck',
  failedAttempts: ['test x exit 1'],
  classification: { cause: 'limit', evidence: 'turn limit' },
  ...over,
} : undefined);

test('salvage-leaf: preserved is returned first and the brief is withheld unless the work is preserved (B1)', async () => {
  const ok = await dryRun('salvage-leaf', SALVAGE, { agents: 0, agent: inspectReply() });
  assert.equal(Object.keys(ok.result)[0], 'preserved');
  assert.equal(ok.result.preserved.ok, true);
  assert.match(ok.result.replacementBrief, /node-x\.patch/);
  assert.match(ok.result.replacementBrief, /test x exit 1/);
  const failed = await dryRun('salvage-leaf', SALVAGE, { agents: 0, agent: inspectReply({ preserved: { ok: false, patchPath: '', head: 'h1' } }) });
  assert.equal(failed.result.replacementBrief, null);
  assert.equal(failed.result.safeToTransfer, false);
  const none = await dryRun('salvage-leaf', SALVAGE, { agents: 0, agent: () => null });
  assert.equal(none.result.preserved.ok, false);
  assert.equal(none.result.replacementBrief, null);
});

test('salvage-leaf: writerStopped needs root attestation and a matching head before safeToTransfer', async () => {
  const noAttest = await dryRun('salvage-leaf', { ...SALVAGE, leafStopped: false }, { agents: 0, agent: inspectReply() });
  assert.equal(noAttest.result.writerStopped, false);
  assert.equal(noAttest.result.safeToTransfer, false);
  assert.ok(noAttest.result.replacementBrief);
  const wrongHead = await dryRun('salvage-leaf', { ...SALVAGE, expectedHead: 'other' }, { agents: 0, agent: inspectReply() });
  assert.equal(wrongHead.result.writerStopped, false);
  const good = await dryRun('salvage-leaf', SALVAGE, { agents: 0, agent: inspectReply() });
  assert.equal(good.result.writerStopped, true);
  assert.equal(good.result.safeToTransfer, true);
});

test('salvage-leaf: a known cause runs one agent; an unknown cause adds one debugger at tier 2 and none at tier 1 (B2)', async () => {
  const unk = inspectReply({ classification: { cause: 'unknown', evidence: 'thin' } });
  const debugReply = (prompt, opts) => (opts.label === 'debug' ? { cause: 'repeated-failure', evidence: ['e'], findings: ['f'] } : unk(prompt, opts));
  const known = await dryRun('salvage-leaf', SALVAGE, { agents: 0, agent: inspectReply() });
  assert.equal(known.agents, 1);
  const t2 = await dryRun('salvage-leaf', SALVAGE, { agents: 0, agent: debugReply });
  assert.equal(t2.agents, 2);
  assert.equal(t2.result.causeBy, 'debugger');
  assert.equal(t2.result.cause, 'repeated-failure');
  const t1 = await dryRun('salvage-leaf', { ...SALVAGE, tier: 1 }, { agents: 0, agent: debugReply });
  assert.equal(t1.agents, 1);
  assert.equal(t1.result.cause, 'unknown');
  assert.deepEqual(t1.result.unresolved, ['cause unknown; tier 1 runs no debugger']);
});

test('salvage-leaf: every agent sets model and effort, the ceiling clamps, and missing args run nothing', async () => {
  const seen = [];
  const agent = (p, o) => { seen.push(o); return inspectReply()(p, o); };
  await dryRun('salvage-leaf', { ...SALVAGE, ceiling: 'light' }, { agents: 0, agent });
  assert.ok(seen.length >= 1 && seen.every((o) => o.model && o.effort), JSON.stringify(seen));
  assert.equal(seen[0].model, 'haiku');
  const bad = await dryRun('salvage-leaf', { task: 't' }, { agents: 0 });
  assert.equal(bad.agents, 0);
  assert.equal(bad.result.safeToTransfer, false);
  assert.equal(bad.result.preserved.ok, false);
});
