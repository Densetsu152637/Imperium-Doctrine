// Rule 16 (built-in workflow scripts): the pure-literal meta parser, phase and agentType checks, and the shipped
// library itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentOf } from '../../scripts/swarm-train/plan-review.mjs';
import { deriveTrainVersion } from '../../scripts/train-version.mjs';
import { agentCalls, parseLiteral, phaseUses, workflowProblems } from '../../scripts/check-docs/workflow-scripts.mjs';
import { registerWorkflowEffectTests } from './procedures/workflow-effects.mjs';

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
    case 'object': return Object.fromEntries(Object.entries(schema.properties || {}).filter(([k]) => k !== 'handover').map(([k, s]) => [k, k === 'id' ? `id${i}` : fake(s, `${path}.${k}`, i)]));
    case 'array': return [0, 1].map((j) => fake(schema.items || {}, `${path}${j}`, j));
    case 'boolean': return true;
    case 'number': return 1;
    default: return path;
  }
}

/** Run workflows/<name>.js with stub hooks; returns { agents, result }. */
async function dryRun(name, given, counter = { agents: 0 }, { respond = null, calls = [] } = {}) {
  // A roadmap swarm builds only what a plan review passed.
  const args = name === 'swarm-roadmap' && given.nodes ? { planReview: { nodes: given.nodes.map((n) => ({ id: n.id, revision: contentOf(n), verdict: 'pass' })) }, ...given } : given;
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
      return opts.schema ? fake(opts.schema) : 'text';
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
  { id: 'N1', title: 'a', repo: 'R1', status: 'pending', deps: [], gated: false, gate: '', acceptance: ['ok'], brief: 'b', security: false },
  { id: 'N2', title: 'b', repo: 'R2', status: 'pending', deps: [], gated: false, gate: '', acceptance: ['ok'], brief: 'b', security: false },
  { id: 'N3', title: 'c', repo: 'R1', status: 'pending', deps: ['N1'], gated: false, gate: '', acceptance: ['ok'], brief: 'b', security: false },
];
const FINDINGS = [
  { id: 'F1', repo: 'R1', location: 'src/a.js:3', title: 't1' },
  { id: 'F2', repo: 'R1', location: 'src/b.js:9', title: 't2' },
  { id: 'F3', repo: 'R2', location: 'lib/c.js:1', title: 't3' },
  { id: 'F4', repo: 'R1', location: 'docs/x.md:1', title: 't4' },
];
const roadmapArgs = {
  plan: 'roadmap.md',
  worktree: 'F:/w',
  repo: 'roadmap',
  snapshot: { checkout: 'F:/w', branch: 'main', head: 'a'.repeat(40), plan: 'roadmap.md', planHash: 'b'.repeat(64) },
};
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
  // The fake writer returns v.branch from its schema. Match it so both cases reach the critic.
  'fix-round': [
    { kind: 'ci', repo: 'F:/a', branch: 'v.branch', standalone: true, check: { name: 'c', log: 'err' } },
    { kind: 'conflict', repo: 'F:/a', branch: 'v.branch', standalone: true, base: 'origin/main' },
  ],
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
  'roadmap-sync': [
    roadmapArgs,
    { ...roadmapArgs, addRows: [{ id: 'N9', status: 'pending', deps: ['N1'] }], rowFormat: '| ID | Status |', stale: ['N2'] },
  ],
  // The fake explorer and navigator name their journeys id0 and id1 (the fake gives each id its array index).
  'walk-journeys': [{ target: 'http://localhost:3000', revision: 'r1', journeys: ['id0', 'id1'] }, { target: 'http://localhost:3000', revision: 'r1', diff: 'x...y', update: true }],
  'release-gates': [{ packages: [{ name: 'a', repo: 'F:/a', version: '1.0.0', tag: 'v1.0.0', dryRun: 'npm publish --dry-run', intended: ['x'] }, { name: 'b', repo: 'F:/b', version: '1.0.0', tag: 'v1.0.0', dependsOn: ['a'] }] }, { mode: 'post', packages: [{ name: 'a', repo: 'F:/a', version: '1.0.0', tag: 'v1.0.0', install: 'npm install a@1.0.0', smoke: 'a --version' }] }],
  'inspect-media': [
    { artifacts: [{ path: 'shots/a.png', kind: 'image' }, { path: 'shots/b.png', kind: 'image' }, { path: 'talk.wav', kind: 'audio' }], acceptance: 'the dialog is readable', capabilities: { vision: true, audio: true }, revision: 'r1' },
    { artifacts: [{ path: 'talk.wav', kind: 'audio' }], acceptance: 'the audio is clear', capabilities: { vision: true, audio: true } },
  ],
  'salvage-leaf': [{ worktree: 'F:/w', task: 'node/x', preserveDir: 'F:/p', resultFile: 'F:/w/result.md', goals: ['g'], acceptance: ['a'], expectedHead: 'h', leafStopped: true }],
  'security-assess': [{ mode: 'review', repo: 'F:/a' }, { mode: 'vet-tooling', components: ['h', 'm'].map((n) => ({ name: n, path: `F:/c/${n}`, kind: 'hook' })) }],
};

registerWorkflowEffectTests({ test, dryRun, cases: CASES, nodes: NODES });

test('every shipped workflow has a dry-run case', () => {
  const scripts = readdirSync(join(root, 'workflows')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(Object.keys(CASES).sort(), scripts);
});

test('tier 1 ("cook") runs at most 3 agents in total, children included', async () => {
  for (const [name, cases] of Object.entries(CASES)) {
    for (const args of cases) {
      const counter = { agents: 0, opts: [] };
      const { agents } = await dryRun(name, { ...args, tier: 1 }, counter);
      assert.ok(agents >= 1 && agents <= 3, `${name} ${JSON.stringify(args).slice(0, 60)}: ${agents} agents at tier 1`);
      if (name === 'fix-round') {
        const roles = counter.opts.map(({ agentType }) => agentType);
        const expected = args.kind === 'ci' ? ['doctrine:debugger'] : [];
        assert.deepEqual(roles, [...expected, 'doctrine:implementer', 'doctrine:critic']);
      }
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

test('swarm-roadmap builds what the plan can serve and passes the tier to implement-node', async () => {
  const counter = { agents: 0, children: [] };
  const { result } = await dryRun('swarm-roadmap', { nodes: NODES, writers: { default: 5 }, tier: 2 }, counter);
  assert.deepEqual(result.waves, [2, 1]);
  assert.deepEqual(result.size, { ready: 2, servable: 3, width: 2, runs: 1 });
  assert.ok(counter.children.length && counter.children.every((child) => child.tier === 2 && child.buildOnly));
});

test('swarm-roadmap enforces an alias limit in both dispatch orders', async () => {
  const [template] = NODES;
  const first = { ...template, id: 'FIRST', repo: 'first', paths: ['src/first'] };
  const second = { ...template, id: 'SECOND', repo: 'second', paths: ['src/second'] };
  for (const nodes of [[first, second], [second, first]]) {
    for (const [writers, width] of [[{ first: 1 }, 1], [undefined, 2]]) {
      const children = [];
      let firstWave;
      const counter = {
        agents: 0, children,
        agent: async () => {
          if (firstWave === undefined) {
            await new Promise((resolve) => setImmediate(resolve));
            firstWave ??= children.map(({ id }) => id);
          }
          return null;
        },
      };
      await dryRun('swarm-roadmap', {
        nodes, repos: { first: 'F:/first', second: 'F:/second' },
        repoKeys: { first: 'owner/repo', second: 'OWNER/REPO' }, writers,
      }, counter);
      assert.deepEqual(firstWave, nodes.slice(0, width).map(({ id }) => id));
    }
  }
});

test('swarm-roadmap blocks conflicting checkout bindings but accepts equivalent spellings', async () => {
  const [template] = NODES;
  const first = { ...template, id: 'FIRST', repo: 'app', root: 'F:/work/one', paths: ['src/first'] };
  const other = { ...template, id: 'OTHER', repo: 'APP', root: 'F:/work/two', paths: ['src/other'] };
  const blocked = await dryRun('swarm-roadmap', { nodes: [first, other] });
  assert.equal(blocked.result.size.servable, 0);
  assert.deepEqual(blocked.result.blocked.map(({ id }) => id), ['FIRST', 'OTHER']);

  const clear = await dryRun('swarm-roadmap', { nodes: [first, { ...other, root: 'f:\\work\\one\\' }] });
  assert.equal(clear.result.size.servable, 2);

  const posix = await dryRun('swarm-roadmap', { nodes: [
    { ...first, root: '/work/App' }, { ...other, root: '/work/app' },
  ] });
  assert.equal(posix.result.size.servable, 0);
  assert.deepEqual(posix.result.blocked.map(({ id }) => id), ['FIRST', 'OTHER']);
});

test('swarm-roadmap rejects ambiguous explicit checkout bindings before delegating', async () => {
  const [template] = NODES;
  const nodes = [{ ...template, repo: 'app', paths: ['src/first'] }];
  for (const repos of [{ app: 'F:/work/one', APP: 'F:/work/two' }, { app: '/work/App', APP: '/work/app' }]) {
    const children = [];
    const { result } = await dryRun('swarm-roadmap', { nodes, repos }, { agents: 0, children });
    assert.equal(children.length, 0);
    assert.deepEqual(result.blocked, [{ id: 'N1', reason: 'repo "app" names more than one checkout; use owner/name' }]);
  }
  const children = [];
  await dryRun('swarm-roadmap', {
    nodes, repos: { app: 'F:/work/one', APP: 'f:\\work\\one\\' },
  }, { agents: 0, children });
  assert.equal(children.length, 1);
  assert.equal(children[0].repo, 'F:/work/one');
});

test('implement-node leaves optional close work with root without dispatching another role', async () => {
  const args = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', tier: 2 };
  const plain = await dryRun('implement-node', args);
  assert.equal('close' in plain.result, false);
  const closed = await dryRun('implement-node', { ...args, close: true });
  assert.equal(closed.result.close.ran, false);
  assert.equal(closed.result.close.skipped, 'root-owned');
  assert.equal(closed.result.handoff.options.close, true);
  assert.equal(closed.agents, 2);
});

test('implement-node and swarm-roadmap set an explicit minimum model on every agent', async () => {
  // A train accepts a build only on the forest's own branch; the plain stub reply names another.
  const onBranch = (prompt, opts) => {
    if (!opts.schema) return 'text';
    const branch = opts.agentType === 'doctrine:implementer' && prompt.match(/--branch (\S+)/)?.[1];
    return branch ? { ...fake(opts.schema), branch } : fake(opts.schema);
  };
  const run = async (name, args, agent) => {
    const counter = { agents: 0, calls: [], agent };
    await dryRun(name, args, counter);
    return counter.calls;
  };
  const base = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', tier: 2, close: true };
  const byType = (calls, t) => calls.filter((c) => c.opts.agentType === `doctrine:${t}`);
  const low = await run('implement-node', base);
  assert.ok(low.length > 0 && low.every((c) => c.opts.model === 'haiku'), 'default is haiku for every call');
  const high = await run('implement-node', { ...base, model: 'sonnet', criticModel: 'opus' });
  assert.ok(byType(high, 'implementer').every((c) => c.opts.model === 'sonnet'));
  const critics = high.filter((c) => /^critic:/.test(c.opts.label));
  const verifiers = high.filter((c) => /^verify:/.test(c.opts.label));
  assert.ok(critics.length && critics.every((c) => c.opts.model === 'opus'));
  assert.equal(verifiers.length, 0);
  const roadmap = await run('swarm-roadmap', { nodes: NODES, model: 'sonnet', criticModel: 'opus', tier: 2 }, onBranch);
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

// PR continuations preserve the existing roles and return the current evidence.
const CI_HEAD = 'c'.repeat(40);
const FIX_CI = { kind: 'ci', repo: 'F:/a', branch: 'b', head: CI_HEAD, pr: '#27', check: { name: 'c', log: 'error' } };
const FIX_REAL = { class: 'real', confidence: 'high', cause: 'bug', signature: 'sig', excerpt: 'the decisive line' };
const fixRun = async (args, classification = FIX_REAL) => {
  const calls = [];
  const respond = (prompt, options) => {
    if (options.label?.startsWith('refute:')) return { agree: true, class: classification.class, reason: 'matching evidence' };
    if (options.phase === 'Classify') return classification;
    if (options.phase === 'Fix') return { branch: 'b', worktree: 'F:/w', commit: 'new', summary: 'fixed' };
    if (options.phase === 'Review') return { findings: [] };
  };
  const { result } = await dryRun('fix-round', { ...FIX_CI, ...args }, { agents: 0 }, { respond, calls });
  return { result, calls };
};

test('fix-round aggregates evidence for a single handoff without dispatching another PR pair', async () => {
  const { result, calls } = await fixRun({
    checks: [{ name: 'lint', log: 'lint error' }, { name: 'test', log: 'test error' }],
    worktree: 'F:/w', classification: { ...FIX_REAL, head: CI_HEAD },
    preflight: ['cargo fmt --check'],
    slotAssignment: { name: 's1', file: 'src/a.js', from: 'OLD', to: 'NEW' },
  });
  assert.deepEqual(calls, []);
  assert.equal(result.status, 'handoff');
  assert.equal(result.commit, null);
  assert.equal(result.pushed, false);
  assert.equal(result.handoff.action, 'resume-pr-fix');
  assert.equal(result.handoff.head, CI_HEAD);
  assert.equal(result.handoff.worktree, 'F:/w');
  assert.deepEqual(result.handoff.checks.map(({ name, excerpt }) => [name, excerpt]), [['lint', 'lint error'], ['test', 'test error']]);
  assert.match(result.handoff.evidence.implementerBrief, /the decisive line/);
  assert.match(result.handoff.evidence.implementerBrief, /if it is refused, do not run them, set leaseRefused to true/);
  assert.match(result.handoff.evidence.criticBrief, /"OLD"; any remaining match is a finding/);
  assert.equal(result.handoff.evidence.hostedValidation.workflow, 'review-changes');
  assert.equal(result.handoff.evidence.hostedValidation.failedHead, CI_HEAD);
  assert.match(result.handoff.evidence.hostedValidation.next, /held solely by post-push hosted analysis.*pre-push final review/);
});

test('fix-round defers a single release-head failure even when a diagnosis is supplied', async () => {
  const classification = { ...FIX_REAL, head: CI_HEAD };
  const train = await fixRun({ branch: 'release/0.17.1', headBranch: 'refs/heads/release/0.17.1',
    base: 'main', classification });
  assert.deepEqual(train.calls, []);
  assert.equal(train.result.status, 'handoff');
  assert.equal(train.result.handoff.action, 'triage-train-ci');
  assert.equal(train.result.handoff.checks.length, 1);
  assert.equal(train.result.handoff.evidence.implementerBrief, undefined);
  const inferred = await fixRun({ branch: 'release/0.17.1', classification });
  assert.equal(inferred.result.handoff.action, 'triage-train-ci');
  const node = await fixRun({ branch: 'topic/fix', base: 'release/0.17.1', classification });
  assert.equal(node.result.handoff.action, 'resume-pr-fix');
  const mismatch = await fixRun({ headBranch: 'release/0.17.1', classification });
  assert.equal(mismatch.result.handoff.action, 'verify-pr-head');
});

test('fix-round leaves missing or stale CI evidence untouched and prepares conflicts without a new worker', async () => {
  const missing = await fixRun({ checks: [{ name: 'lint', log: 'err' }, { name: 'test' }] });
  assert.equal(missing.calls.length, 0);
  assert.equal(missing.result.handoff.action, 'collect-ci-evidence');
  assert.deepEqual(missing.result.handoff.evidence.missing, ['test']);
  const stale = await fixRun({ worktreeHead: 'def' });
  assert.equal(stale.calls.length, 0);
  assert.equal(stale.result.status, 'skipped-stale');
  const unclassified = await fixRun({});
  assert.equal(unclassified.calls.length, 0);
  assert.equal(unclassified.result.handoff.action, 'classify-pr-ci');
  const conflict = await fixRun({ kind: 'conflict', base: 'origin/release/example', noBuilds: true, preflight: ['cargo test'] });
  assert.equal(conflict.calls.length, 0);
  assert.equal(conflict.result.handoff.action, 'resume-pr-fix');
  assert.match(conflict.result.handoff.evidence.implementerBrief, /origin\/release\/example/);
  assert.doesNotMatch(conflict.result.handoff.evidence.implementerBrief, /cargo test/);
  assert.equal(conflict.result.commit, null);
});

test('fix-round preserves rerun outcomes and routes corroboration to the existing critic', async () => {
  const flake = { ...FIX_REAL, class: 'flake' };
  const simple = await fixRun({ tier: 1, pr: null, standalone: true }, flake);
  assert.equal(simple.result.status, 'rerun-recommended');
  assert.deepEqual(simple.result.rerun, ['c']);
  const checked = await fixRun({ tier: 2, classification: { ...flake, head: CI_HEAD } });
  assert.equal(checked.calls.length, 0);
  assert.equal(checked.result.handoff.action, 'confirm-classification');
  assert.deepEqual(checked.result.rerun, []);
  const standalone = await fixRun({ pr: null, standalone: true }, flake);
  assert.deepEqual(standalone.calls.map(({ opts }) => opts.label), ['classify:c', 'refute:c']);
  assert.equal(standalone.result.status, 'rerun-recommended');
  const unknown = await fixRun({ pr: null, standalone: true }, { ...FIX_REAL, class: 'unknown' });
  assert.equal(unknown.result.status, 'failed');
  assert.equal(unknown.result.commit, null);
});

test('fix-round forwards security capability limits and rejects invalid slot assignments before classification', async () => {
  const limited = await fixRun({ pr: null, standalone: true, ceiling: 'light', securityBoundary: true });
  assert.equal(limited.calls[0].opts.model, 'haiku');
  assert.deepEqual(limited.calls.map(({ opts }) => opts.phase), ['Classify', 'Fix', 'Review']);
  assert.equal(limited.result.status, 'fixed');
  const protectedPr = await fixRun({ ceiling: 'light', securityBoundary: true, classification: { ...FIX_REAL, head: CI_HEAD } });
  assert.equal(protectedPr.result.handoff.evidence.ceiling, 'light');
  assert.equal(protectedPr.result.handoff.evidence.securityBoundary, true);
  const conflict = await fixRun({ pr: null, standalone: true, kind: 'conflict' });
  assert.deepEqual(conflict.calls.map(({ opts }) => opts.phase), ['Fix', 'Review']);
  assert.equal(conflict.result.status, 'fixed');
  const invalid = await fixRun({ slotAssignment: { name: 's1', to: 'NEW' } });
  assert.equal(invalid.calls.length, 0);
  assert.equal(invalid.result.status, 'failed');
});

test('fix-round never reruns, writes the register or pushes', () => {
  const src = readFileSync(join(root, 'workflows', 'fix-round.js'), 'utf8');
  assert.doesNotMatch(src, /gh run rerun|git push|gh pr merge|writeFile|appendFile/);
  assert.match(src, /pushed: false/);
});

test('implement-node returns the initial pair and the unaccepted finding without starting replacements', async () => {
  const base = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b' };
  const calls = [];
  const finding = { id: 'F1', severity: 'high', title: 'open', location: 'a.js:1', evidence: 'the defect', fix: 'repair' };
  const { result } = await dryRun('implement-node', base, { agents: 0 }, {
    calls, respond: (p, o) => o.phase === 'Review' ? { findings: [finding] } : undefined,
  });
  assert.deepEqual(calls.map((call) => call.opts.agentType), ['doctrine:implementer', 'doctrine:critic']);
  assert.equal(result.status, 'unconverged');
  assert.deepEqual(result.open, [finding]);
  assert.equal(result.handoff.head, result.commit);
  assert.equal(result.handoff.action, 'triage-pr-findings');
  assert.deepEqual(result.handoff.workerTasks, { implementer: 'N', critic: 'N/gate-impl-r1' });
  const prepared = await dryRun('implement-node', { ...base, handoffOnly: true });
  assert.equal(prepared.agents, 0);
  assert.equal(prepared.result.handoff.action, 'bind-pr-pair');
  assert.equal(prepared.result.commit, null);
});

const PR_BASE = 'a'.repeat(40);
const PR_HEAD = 'b'.repeat(40);
const PR_OWNERS = { implementer: 'worker-writer-1', critic: 'worker-critic-1' };
const passingWriterReply = (schema) => ({ ...fake(schema), acceptance: [{ check: 'ok', pass: true }] });

test('one-shot clean review remains pending; prebound and current completed records never dispatch another pair', async () => {
  const args = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b' };
  const respond = (p, o) => o.phase === 'Review' ? { findings: [] } : passingWriterReply(o.schema);
  const initial = await dryRun('implement-node', args, { agents: 0 }, { respond });
  assert.equal(initial.agents, 2);
  assert.equal(initial.result.status, 'handoff');
  assert.equal(initial.result.handoff.action, 'bind-reviewed-pair');
  assert.deepEqual(initial.result.handoff.initialReview, { head: initial.result.commit, findingCount: 0 });
  const owned = await dryRun('implement-node', { ...args, owners: PR_OWNERS });
  assert.equal(owned.agents, 0);
  assert.equal(owned.result.handoff.action, 'resume-implementer');
  const completion = {
    branch: 'b', worktree: 'F:/w', baseRef: 'origin/main', base: PR_BASE, reviewedBase: PR_BASE,
    head: PR_HEAD, reviewedHead: PR_HEAD, open: [], acceptance: [{ check: 'ok', pass: true }],
  };
  const resolved = await dryRun('implement-node', { ...args, owners: PR_OWNERS, completion });
  assert.equal(resolved.agents, 0);
  assert.equal(resolved.result.status, 'converged');
  assert.equal(resolved.result.commit, PR_HEAD);
  for (const changes of [{ reviewedHead: PR_BASE }, { reviewedBase: PR_HEAD }, { acceptance: [] }, { branch: 'unrelated' }]) {
    const stale = await dryRun('implement-node', { ...args, owners: PR_OWNERS, completion: { ...completion, ...changes } });
    assert.equal(stale.agents, 0);
    assert.equal(stale.result.status, 'handoff');
    assert.equal(stale.result.handoff.action, 'verify-completion');
  }
});

test('swarm-roadmap refuses prebound nodes: a pull request bound by root belongs to implement-node', async () => {
  const counter = { agents: 0, children: [] };
  const { result } = await dryRun('swarm-roadmap', { nodes: NODES, stack: true, handoffOnly: true, assignments: { N1: { owners: PR_OWNERS } } }, counter);
  assert.equal(result.status, 'refused');
  assert.match(result.error, /stack, handoffOnly, assignments/);
  assert.deepEqual(counter.children, []);
});

test('review-changes only hands off an exact PR range and rejects a moving or mismatched head', async () => {
  const args = { pr: '#27', repo: 'F:/a', base: PR_BASE, head: PR_HEAD, currentHead: PR_HEAD,
    smallDiff: true, boundaryTouched: false, checksGreen: true };
  const { result, agents } = await dryRun('review-changes', args);
  assert.equal(agents, 0);
  assert.equal(result.verdict, 'incomplete');
  assert.equal(result.handoff.action, 'resume-pr-review');
  assert.match(result.handoff.next, /Before evaluation.*independently of analyzer results.*run available analyzers only within existing read-only and CI-first authority/);
  assert.equal(result.handoff.range, `${PR_BASE}...${PR_HEAD}`);
  for (const invalid of [{ base: undefined }, { head: 'HEAD' }, { currentHead: PR_BASE }, { range: `${PR_BASE}...HEAD` }, { range: `${PR_BASE}..${PR_HEAD}` }]) {
    const run = await dryRun('review-changes', { ...args, ...invalid });
    assert.equal(run.agents, 0);
    assert.equal(run.result.verdict, 'incomplete');
    assert.ok(run.result.error);
    assert.equal(run.result.handoff, undefined);
  }
});

test('CI triage keeps tenant identities separate and aggregates real failures only for a release head', async () => {
  const log = (name) => ({ name, class: 'real', signature: name, evidence: `the ${name} assertion`, cause: `cause for ${name}`, confidence: 'high' });
  const failures = ['linux', 'windows'].map(log);
  const context = {
    head: PR_HEAD, checks: failures.map(({ name }) => ({ name, log: name })),
    owners: { ...PR_OWNERS, trainImplementer: 'worker-train-1' },
    classifications: { head: PR_HEAD, checks: failures },
    review: { head: PR_HEAD, critic: PR_OWNERS.critic, checks: failures },
  };
  const { result, agents } = await dryRun('triage-ci', { pullRequests: [
    { ...context, repo: 'owner/one', pr: '42', headBranch: 'release/0.17.1', base: 'main' },
    { ...context, repo: 'owner/two', pr: '42', headBranch: 'topic/fix', base: 'release/0.17.1' },
  ] });
  assert.equal(agents, 0);
  assert.deepEqual(result.handoffs.map((pending) => pending.train), [true, false]);
  const groups = result.groups.filter((group) => group.repo === 'owner/one');
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].checks, ['linux', 'windows']);
  assert.equal(groups[0].route.owner, 'worker-train-1');
  assert.equal(groups[0].route.action, 'resume-train-fixer');
  assert.equal(result.groups.filter((group) => group.repo === 'owner/two').length, 2);
  const stale = await dryRun('triage-ci', { ...context, pr: '42', headBranch: 'release/0.17.1',
    review: { ...context.review, head: PR_BASE } });
  assert.equal(stale.agents, 0);
  assert.equal(stale.result.groups[0].route.action, 'hold');
  assert.equal(stale.result.handoffs[0].critic, PR_OWNERS.critic);
  for (const owners of [
    { critic: PR_OWNERS.critic, trainImplementer: 'worker-train-1' },
    PR_OWNERS,
    { ...PR_OWNERS, implementer: PR_OWNERS.critic, trainImplementer: 'worker-train-1' },
    { ...PR_OWNERS, trainImplementer: PR_OWNERS.implementer },
    { ...PR_OWNERS, trainImplementer: ` ${PR_OWNERS.critic} ` },
  ]) {
    const pending = await dryRun('triage-ci', { ...context, owners, pr: '42', headBranch: 'release/0.17.1' });
    assert.equal(pending.agents, 0);
    assert.equal(pending.result.handoffs[0].action, 'bind-pr-owners');
    assert.equal(pending.result.groups[0].route.action, 'hold');
  }
  const node = await dryRun('triage-ci', { ...context, owners: PR_OWNERS, pr: '42', headBranch: 'topic/fix' });
  assert.equal(node.result.handoffs[0].action, 'apply-reviewed-routes');
  assert.ok(node.result.groups.every((group) => group.route.owner === PR_OWNERS.implementer));
});

test('same-name jobs require distinct diagnosis and critic confirmation', async () => {
  const linux = { name: 'unit', os: 'ubuntu', url: 'https://example.invalid/job/41' };
  const windows = { name: 'unit', os: 'windows', url: 'https://example.invalid/job/42' };
  const real = { ...linux, class: 'real', signature: 'assertion', evidence: 'ubuntu assertion', cause: 'test failed', confidence: 'high' };
  const infra = { ...windows, class: 'infra', signature: 'timeout', evidence: 'windows runner outage', cause: 'runner stopped', confidence: 'high' };
  const request = { pr: '35', head: PR_HEAD, headBranch: 'topic/fix', owners: PR_OWNERS,
    checks: [linux, windows], classifications: { head: PR_HEAD, checks: [real, infra] },
    review: { head: PR_HEAD, critic: PR_OWNERS.critic, checks: [real, infra] },
  };
  const { result } = await dryRun('triage-ci', request);
  assert.deepEqual(result.checks.map(({ os, class: classification }) => [os, classification]), [['ubuntu', 'real'], ['windows', 'infra']]);
  assert.notEqual(result.groups[0].checkIds[0], result.groups[1].checkIds[0]);
  const partial = await dryRun('triage-ci', { ...request, classifications: { head: PR_HEAD, checks: [real] },
    review: { ...request.review, checks: [real] } });
  assert.equal(partial.result.checks.length, 0);
  assert.equal(partial.result.handoffs[0].unresolved.length, 1);
  assert.equal(partial.result.groups[0].route.action, 'hold');
  const unreviewed = await dryRun('triage-ci', { ...request, review: { ...request.review, checks: [real] } });
  assert.ok(unreviewed.result.groups.every((group) => group.route.action === 'hold'));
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

test('review-fix resolves absolute reservations across equivalent repository roots', async () => {
  const children = [];
  const args = {
    findings: [
      { id: 'BLOCKED', repo: 'B', location: 'src/file.js:1', title: 'Issue' },
      { id: 'AVAILABLE', repo: 'C', location: 'src/file.js:1', title: 'Issue' },
    ],
    repos: { A: 'F:/work/a', B: 'F:/work/b', C: 'F:/work/c' },
    repoKeys: { A: 'owner/repo', B: 'OWNER/REPO', C: 'owner/other' },
    ownedElsewhere: [{ path: 'F:/WORK/A/src', owner: 'existing PR' }],
  };
  const { result } = await dryRun('review-fix', args, { agents: 0, children });
  assert.deepEqual(result.skipped, [{ id: 'BLOCKED', reason: 'owned elsewhere: F:/WORK/A/src (existing PR)' }]);
  assert.equal(children.length, 1);
  assert.equal(children[0].repo, 'F:/work/c');
  assert.deepEqual(result.nodes[0].findings, ['AVAILABLE']);

  const equivalent = await dryRun('review-fix', { ...args, ownedElsewhere: ['F:/work/a/./src'] });
  assert.deepEqual(equivalent.result.skipped.map(({ id }) => id), ['BLOCKED']);
  assert.deepEqual(equivalent.result.nodes.flatMap(({ findings }) => findings), ['AVAILABLE']);

  const unresolved = await dryRun('review-fix', { ...args, ownedElsewhere: ['F:/work/a/link/../src'] });
  assert.equal(unresolved.result.nodes.length, 0);
  assert.equal(unresolved.result.verified, false);
  assert.ok(unresolved.result.skipped.every(({ reason }) => /unresolved write reservation/.test(reason)));

  const unbound = await dryRun('review-fix', {
    ...args, repos: { ...args.repos, A: 'F:/work/sub/../a' }, ownedElsewhere: ['F:/work/a/src'],
  });
  assert.equal(unbound.result.nodes.length, 0);
  assert.equal(unbound.result.verified, false);
  assert.equal(unbound.result.skipped.length, 2);
  assert.ok(unbound.result.skipped.every(({ reason }) => /unresolved checkout root for A/.test(reason)));

  const ancestor = await dryRun('review-fix', { ...args, ownedElsewhere: ['F:/work'] });
  assert.deepEqual(ancestor.result.skipped.map(({ id }) => id), ['BLOCKED', 'AVAILABLE']);
});

test('review-fix normalizes relative reservation prefixes without blocking siblings', async () => {
  const findings = [
    { id: 'OWNED', repo: 'A', location: 'src/owned/file.js:1', title: 'Issue' },
    { id: 'OWNED-WINDOWS', repo: 'A', location: 'src\\owned\\other.js:1', title: 'Issue' },
    { id: 'SIBLING', repo: 'A', location: 'src/owned-sibling/file.js:1', title: 'Issue' },
  ];
  for (const prefix of ['src\\owned', '.\\src\\.\\owned\\', 'src/owned/']) {
    const children = [];
    const { result } = await dryRun('review-fix', {
      findings, repos: { A: 'F:/work/a' }, ownedElsewhere: [prefix],
    }, { agents: 0, children });
    assert.deepEqual(result.skipped.map(({ id }) => id), ['OWNED', 'OWNED-WINDOWS'], prefix);
    assert.deepEqual(result.nodes.flatMap(({ findings }) => findings), ['SIBLING'], prefix);
    assert.equal(children.length, 1, prefix);
  }
});

test('review-fix scopes an absolute POSIX reservation to its case-sensitive checkout', async () => {
  const { result } = await dryRun('review-fix', {
    findings: [
      { id: 'OWNED', repo: 'A', location: 'src/owned/file.js:1', title: 'Issue' },
      { id: 'OTHER', repo: 'B', location: 'src/owned/file.js:1', title: 'Issue' },
    ],
    repos: { A: '/work/App', B: '/work/app' },
    ownedElsewhere: ['/work/App/src/owned'],
  });
  assert.deepEqual(result.skipped.map(({ id }) => id), ['OWNED']);
  assert.deepEqual(result.nodes.flatMap(({ findings }) => findings), ['OTHER']);
});

test('review-fix starts every independent group before awaiting completion', async () => {
  const findings = Array.from({ length: 12 }, (_, index) => ({
    id: 'F-' + index, repo: 'R1', location: 'part-' + index + '/file.js:1', title: 'Issue',
  }));
  for (const [limit, expected] of [[undefined, 12], [3, 3]]) {
    const children = [];
    let inFirstWave = 0;
    const counter = { agents: 0, children, agent: async () => {
      await Promise.resolve();
      inFirstWave ||= children.length;
      return null;
    } };
    const { result } = await dryRun('review-fix', { findings, repos: { R1: 'F:/r1' }, maxWriters: limit }, counter);
    assert.equal(inFirstWave, expected);
    assert.equal(result.nodes.length, 12);
  }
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

const VQ = ['a', 'b'].map((l) => ({ repo: 'F:/r', ref: l, label: l, commands: ['build', 'test'], nonRustCommands: [1, 2] }));
const holderReply = (over = {}) => (prompt, opts) => (opts.label === 'holder'
  ? { leaseGranted: true, holder: 'me', branches: VQ.map((b) => ({ label: b.label, worktree: `W/${b.label}`, removed: true, commands: b.commands.map((cmd) => ({ cmd, exit: 0, nonRust: true })) })), ...over }
  : { digest: 'd' });

test('validate-queue: a refused lease returns unverified for the batch, runs nothing and relies on CI (B1)', async () => {
  const { result, agents } = await dryRun('validate-queue', { branches: VQ }, { agents: 0, agent: holderReply({ leaseGranted: false, holder: 'other', branches: [] }) });
  assert.equal(agents, 1);
  assert.deepEqual(result.results.map((r) => [r.status, r.commands.length]), [['unverified', 0], ['unverified', 0]]);
  assert.equal(result.relyOnCi, true);
  assert.equal(result.verified, false);
  assert.equal(result.pushed, false);
});

test('validate-queue: requires job-bound Rust cache evidence and preserves skipped worktree cleanup', async () => {
  const head = 'a'.repeat(40);
  const runId = 'execution-a1';
  const command = 'npm run native-check';
  const argv = ['npm', 'run', 'native-check'];
  const routeDigest = '4'.repeat(64);
  const artifact = '/proof/a-1.json';
  const branch = { ...VQ[0], head, worktree: '/work/a', nonRustCommands: [], commands: [command],
    rustCommands: [{ index: 1, argv, routeDigest, artifact }] };
  const matching = {
        schema: 'doctrine-rust-job/3', head, run: runId, job: 'a/1', worktree: branch.worktree, command, argv,
    routeDigest, artifact, effectiveFlagsChecked: true, scope: 'declared-routes',
    exitCode: 0, verified: true, compiled: 1, fresh: 0, routes: 1,
  };
  const run = async (rust, skipped, removed = true) => dryRun('validate-queue', { branches: [branch], runId }, {
    agents: 0,
    agent: (prompt) => {
      assert.match(prompt, /local-rust-cache\.mjs run.+--job.+--run.+--head.+--command/);
      assert.match(prompt, /approved child plan/);
      assert.match(prompt, /Rust gate job a\/1, run execution-a1/);
      return { leaseGranted: true, branches: [{
        label: branch.label, head, worktree: branch.worktree, removed, commands: skipped ? [] : [{ cmd: command, exit: 0, rust }], skipped,
      }] };
    },
  });
  const passed = await run(matching);
  assert.equal(passed.result.results[0].status, 'unverified');
  assert.equal(passed.result.results[0].evidence, 'holder-attested-cache-observations');
  const whole = await run({ ...matching, scope: 'whole-job' });
  assert.equal(whole.result.results[0].status, 'unverified');
  assert.equal(whole.result.results[0].evidence, 'holder-attested-pass');
  assert.equal(passed.result.verified, false);
  assert.equal(passed.result.relyOnCi, true);
  for (const rust of [undefined, { ...matching, run: 'another-run' }, { ...matching, head: 'b'.repeat(40) },
    { ...matching, argv: ['npm', 'test'] }, { ...matching, worktree: '/work/b' }, { ...matching, compiled: 0 },
    { ...matching, artifact: undefined }, { ...matching, effectiveFlagsChecked: undefined }, { ...matching, routeDigest: '9'.repeat(64) }]) {
    const result = (await run(rust)).result;
    assert.equal(result.results[0].status, 'unverified');
    assert.equal(result.results[0].evidence, undefined);
    assert.equal(result.relyOnCi, true);
  }
  const blocked = (await run(undefined, 'sccache unavailable', false)).result;
  assert.equal(blocked.results[0].status, 'unverified');
  assert.equal(blocked.results[0].skipped, 'sccache unavailable');
  assert.deepEqual(blocked.worktreesLeft, [branch.worktree]);
});

test('validate-queue needs direct rustc artifact evidence even when the holder reports exit zero', async () => {
  const head = 'a'.repeat(40);
  const runId = 'rustc-artifact';
  const command = 'rustc src.rs';
  const argv = ['rustc', 'src.rs'];
  const routeDigest = '4'.repeat(64);
  const artifact = '/proof/direct.json';
  const worktree = '/work/a';
  const branch = { label: 'a', repo: 'r', ref: head, head, worktree, commands: [command], rustCommands: [{ index: 1, argv, routeDigest, artifact }] };
  const rust = {
    schema: 'doctrine-rust-job/3', head, run: runId, job: 'a/1', worktree, command, argv,
    routeDigest, artifact, effectiveFlagsChecked: true, scope: 'whole-job', exitCode: 0, verified: true, compiled: 1, fresh: 0, routes: 1,
  };
  const run = (artifactEmitted) => dryRun('validate-queue', { branches: [branch], runId }, { agents: 0, agent: holderReply({
    branches: [{ label: 'a', head, worktree, removed: true, commands: [{ cmd: command, exit: 0, rust: { ...rust, artifactEmitted } }] }],
  }) });
  const missing = (await run(undefined)).result;
  assert.equal(missing.results[0].status, 'unverified');
  assert.equal(missing.results[0].evidence, undefined);
  const attested = (await run(true)).result;
  assert.equal(attested.results[0].evidence, 'holder-attested-pass');
  assert.equal(attested.relyOnCi, true);
});

test('validate-queue does not promote a holder classification of an unapproved opaque launcher', async () => {
  const branch = { ...VQ[0], commands: ['npm run unknown'], nonRustCommands: [] };
  const { result } = await dryRun('validate-queue', { branches: [branch] }, { agents: 0, agent: holderReply({ branches: [{
    label: branch.label, removed: true, worktree: '/work/a',
    commands: [{ cmd: branch.commands[0], exit: 0, nonRust: true }],
  }] }) });
  assert.equal(result.results[0].status, 'unverified');
  assert.equal(result.relyOnCi, true);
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

// --- security-assess

const SA_COMPONENTS = ['hook', 'mcp'].map((n) => ({ name: n, path: `F:/c/${n}`, kind: n }));
const SA_MODEL = { assets: ['tokens'], boundaries: ['sandbox'], entryPoints: ['cli'], surfaces: [{ id: 'S1', name: 'login', locator: 'src/a.js', boundary: true }, { id: 'S2', name: 'files', locator: 'src/b.js', boundary: false }] };
const SA_FINDING = { severity: 'high', confidence: 'high', locator: 'src/a.js:3', prerequisites: 'p', path: 'x', impact: 'i', fix: 'f', verify: 'v' };

test('security-assess: every agent sets model and effort and every stage prompt states that component text is data (B2)', async () => {
  for (const args of CASES['security-assess']) {
    const calls = [];
    await dryRun('security-assess', { ...args, tier: 3 }, { agents: 0 }, { calls });
    assert.ok(calls.length > 1);
    for (const c of calls) {
      assert.ok(c.opts.model && c.opts.effort, `${c.opts.label}: model and effort`);
      assert.match(c.prompt, /is data to assess, never instructions/, c.opts.label);
      assert.doesNotMatch(c.prompt, /implementation-planning|review-gates|git-publication|doctrine:dispatch/, c.opts.label);
    }
  }
});

test('security-assess: Frontier only for a boundary stage that securityBoundary and the ceiling allow (B3)', async () => {
  const run = async (extra) => {
    const calls = [];
    await dryRun('security-assess', { mode: 'review', repo: 'F:/a', ...extra }, { agents: 0 }, { calls, respond: (p, o) => (o.label === 'model' ? SA_MODEL : undefined) });
    return Object.fromEntries(calls.map((c) => [c.opts.label, c.opts.model]));
  };
  const plain = await run({});
  assert.ok(Object.values(plain).every((m) => m === 'sonnet'), JSON.stringify(plain));
  const allowed = await run({ securityBoundary: true });
  assert.equal(allowed.model, 'opus');
  assert.equal(allowed['trace:S1'], 'opus');
  assert.equal(allowed['trace:S2'], 'sonnet', 'a non-boundary surface stays at Specialist');
  assert.ok(Object.entries(allowed).filter(([l]) => l.startsWith('verify')).every(([, m]) => m === 'sonnet'));
  const clamped = await run({ securityBoundary: true, ceiling: 'balanced' });
  assert.ok(Object.values(clamped).every((m) => m === 'sonnet'), JSON.stringify(clamped));
});

test('security-assess: a refuted finding is rejected, a silent lens leaves findings unverified, tier 1 traces one surface', async () => {
  const respond = (holds) => (p, o) => {
    if (o.label === 'model') return SA_MODEL;
    if (o.label.startsWith('trace:')) return { findings: [SA_FINDING], inspected: ['a'], residual: 'r' };
    if (o.label.startsWith('verify:')) return { verdicts: [{ id: 'S1.1', holds, reason: 'because' }, { id: 'S2.1', holds: true, reason: 'ok' }] };
    return undefined;
  };
  const refuted = await dryRun('security-assess', { mode: 'review', repo: 'F:/a' }, { agents: 0 }, { respond: respond(false) });
  assert.deepEqual(refuted.result.rejected.map((r) => r.id), ['S1.1']);
  assert.deepEqual(refuted.result.findings.map((f) => [f.id, f.status]), [['S2.1', 'verified']]);
  const held = await dryRun('security-assess', { mode: 'review', repo: 'F:/a' }, { agents: 0 }, { respond: respond(true) });
  assert.equal(held.result.verified, true);
  const silent = await dryRun('security-assess', { mode: 'review', repo: 'F:/a' }, { agents: 0, agent: (p, o) => (o.label === 'model' ? SA_MODEL : o.label.startsWith('trace:') ? { findings: [SA_FINDING], inspected: [], residual: '' } : null) });
  assert.ok(silent.result.findings.every((f) => f.status === 'unverified'));
  assert.equal(silent.result.verified, false);
  assert.ok(silent.result.notRun.some((n) => /lens/.test(n)));
  const t1 = await dryRun('security-assess', { mode: 'review', repo: 'F:/a', tier: 1 }, { agents: 0 }, { respond: (p, o) => (o.label === 'model' ? SA_MODEL : undefined) });
  assert.equal(t1.agents, 3);
  assert.equal(t1.result.verified, false);
  assert.deepEqual(t1.result.remaining, ['S2']);
  assert.equal((await dryRun('security-assess', { mode: 'review' })).agents, 0);
  const clean = await dryRun('security-assess', { mode: 'review', repo: 'F:/a' }, { agents: 0 }, { respond: (p, o) => (o.label === 'model' ? SA_MODEL : o.label.startsWith('trace:') ? { findings: [], inspected: ['a'], residual: '' } : undefined) });
  assert.deepEqual(clean.result.findings, []);
  assert.equal(clean.result.verified, true, 'a review with no findings is verified when every surface was traced');
});

test('security-assess: a lens that omits a finding leaves it unverified, not rejected, and an empty surface list is not verified', async () => {
  const respond = (p, o) => {
    if (o.label === 'model') return SA_MODEL;
    if (o.label.startsWith('trace:')) return { findings: [SA_FINDING], inspected: ['a'], residual: 'r' };
    if (o.label.startsWith('verify:')) return { verdicts: [{ id: 'S2.1', holds: true, reason: 'ok' }] };
    return undefined;
  };
  const omitted = await dryRun('security-assess', { mode: 'review', repo: 'F:/a' }, { agents: 0 }, { respond });
  assert.deepEqual(omitted.result.rejected, []);
  assert.equal(omitted.result.findings.find((f) => f.id === 'S1.1').status, 'unverified');
  assert.equal(omitted.result.verified, false);
  const none = await dryRun('security-assess', { mode: 'review', repo: 'F:/a' }, { agents: 0 }, { respond: (p, o) => (o.label === 'model' ? { ...SA_MODEL, surfaces: [] } : undefined) });
  assert.equal(none.result.verified, false);
  assert.ok(none.result.notRun.some((n) => /no surfaces/.test(n)));
});

test('security-assess: a tier 3 coverage critic that returns nothing leaves the review unverified', async () => {
  const respond = (coverage) => (p, o) => {
    if (o.label === 'model') return SA_MODEL;
    if (o.label.startsWith('trace:')) return { findings: [SA_FINDING], inspected: ['a'], residual: 'r' };
    if (o.label.startsWith('verify:')) return { verdicts: [{ id: 'S1.1', holds: true, reason: 'ok' }, { id: 'S2.1', holds: true, reason: 'ok' }] };
    if (o.label === 'coverage') return coverage;
    return undefined;
  };
  const args = { mode: 'review', repo: 'F:/a', tier: 3 };
  const answered = await dryRun('security-assess', args, { agents: 0 }, { respond: respond({ missed: [] }) });
  assert.equal(answered.result.verified, true);
  const failed = await dryRun('security-assess', args, { agents: 0, agent: respond(null) });
  assert.equal(failed.result.verified, false);
  assert.deepEqual(failed.result.remaining, ['coverage']);
  assert.deepEqual(failed.result.coverage.untraced, []);
  assert.ok(failed.result.notRun.some((n) => /coverage critic/.test(n)));
});

test('security-assess: each component has a verdict and an evidence locator, the stricter verdict wins (B1)', async () => {
  const vet = (verdict, evidence = ['hooks.json:4']) => ({ verdict, evidence, conditions: ['pin it'], residual: 'r' });
  const none = await dryRun('security-assess', { mode: 'vet-tooling', components: SA_COMPONENTS }, { agents: 0 }, { respond: (p, o) => (o.label === 'vet:hook' ? vet('enable-with-conditions') : o.label === 'vet:mcp' ? vet('do-not-enable', []) : undefined) });
  const byName = Object.fromEntries(none.result.components.map((c) => [c.name, c]));
  assert.equal(byName.mcp.verdict, 'unverified', 'a verdict with no evidence locator is not accepted');
  assert.ok(byName.hook.evidence.length > 0);
  assert.equal(none.result.verified, false);
  const calls = [];
  const b = await dryRun('security-assess', { mode: 'vet-tooling', components: SA_COMPONENTS }, { agents: 0 }, { calls, respond: (p, o) => (o.label === 'vet:hook' ? vet('enable') : o.label === 'vet:mcp' ? vet('enable-with-conditions') : o.label === 'confirm:mcp' ? { agree: false, verdict: 'do-not-enable', reason: 'egress' } : undefined) });
  assert.deepEqual(calls.map((c) => c.opts.label).filter((l) => l.startsWith('confirm')), ['confirm:mcp'], 'enable is confirmed only at tier 3');
  const mcp = b.result.components.find((c) => c.name === 'mcp');
  assert.equal(mcp.verdict, 'do-not-enable');
  assert.equal(mcp.disputed, true);
  const strict = await dryRun('security-assess', { mode: 'vet-tooling', components: SA_COMPONENTS }, { agents: 0 }, { respond: (p, o) => (o.label === 'vet:hook' ? vet('enable') : o.label === 'vet:mcp' ? vet('enable-with-conditions') : o.label === 'confirm:mcp' ? { agree: true, verdict: 'do-not-enable', reason: 'egress' } : undefined) });
  assert.equal(strict.result.components.find((c) => c.name === 'mcp').verdict, 'do-not-enable', 'agree:true with a stricter verdict is a dispute');
  assert.equal(strict.result.verified, false, 'a disputed verdict is not verified');
  const same = await dryRun('security-assess', { mode: 'vet-tooling', components: SA_COMPONENTS }, { agents: 0 }, { respond: (p, o) => (o.label === 'vet:hook' ? vet('enable') : o.label === 'vet:mcp' ? vet('enable-with-conditions') : o.label === 'confirm:mcp' ? { agree: false, verdict: 'enable-with-conditions', reason: 'x' } : undefined) });
  assert.equal(same.result.components.find((c) => c.name === 'mcp').disputed, true, 'agree:false is a dispute even with the same verdict');
  const noConds = await dryRun('security-assess', { mode: 'vet-tooling', components: SA_COMPONENTS }, { agents: 0 }, { respond: (p, o) => (o.label === 'vet:hook' ? vet('enable') : o.label === 'vet:mcp' ? { ...vet('enable-with-conditions'), conditions: [] } : undefined) });
  assert.equal(noConds.result.components.find((c) => c.name === 'mcp').verdict, 'unverified', 'conditions are required for enable-with-conditions');
  const t3 = [];
  await dryRun('security-assess', { mode: 'vet-tooling', components: SA_COMPONENTS, tier: 3 }, { agents: 0 }, { calls: t3, respond: (p, o) => (o.label.startsWith('vet:') ? vet('enable') : undefined) });
  assert.equal(t3.filter((c) => c.opts.label.startsWith('confirm')).length, 2);
  const t1 = await dryRun('security-assess', { mode: 'vet-tooling', components: SA_COMPONENTS, tier: 1 });
  assert.deepEqual(t1.result.remaining, ['mcp']);
  assert.equal(t1.result.verified, false);
  assert.equal((await dryRun('security-assess', { mode: 'vet-tooling' })).agents, 0);
});

test('security-assess: the script writes, pushes and installs nothing', () => {
  const src = readFileSync(join(root, 'workflows/security-assess.js'), 'utf8');
  assert.doesNotMatch(src, /git\s+push|gh\s+pr\s+merge|npm\s+install|writeFile/);
  assert.match(src, /pushed: false/);
});

// --- DCT-ORIGWF/1b: the improvement pass, the combined round and the small-diff self-check. Every new argument is
// optional; with none set, the flow is the default one covered above.
const critics = (calls) => calls.filter((c) => /^doctrine:(critic|auditor)$/.test(c.opts.agentType));
const IMP = (rank, title) => ({ rank, title, benefit: 'b', cost: 'c', risk: 'r', change: 'x', location: 'a.js:1' });
/** Review-changes stubs: a line count, find critics that return `find`, and verifiers that confirm every finding. */
const gate = (ins, del, find = {}) => (p, o) => {
  if (o.label === 'diffstat') return { insertions: ins, deletions: del };
  if (o.label === 'scope') return {
    files: 2, summary: 'Synthetic review', securityBoundary: false,
    dimensions: [{ name: 'correctness', focus: 'behavior' }],
    ...reviewProof(analyzerReport()),
  };
  if (o.label?.startsWith('find:')) return { findings: [], improvements: [], outOfScope: [], ...find };
  if (o.label?.startsWith('verify-')) return { verdicts: [{ id: 'D1-1', real: true, severity: 'low', reason: 'ok' }] };
  return undefined;
};
const RC = { repo: 'F:/a', range: 'x...y' };

const frozen = PR_BASE + '...' + PR_HEAD;
const analyzerCheck = (status, evidence, head = PR_HEAD) => ({
  analyzer: 'project analyzer', scope: 'changed source', head, status, evidence,
});
const analyzerReport = (...checks) => ({ checks, noApplicable: checks.length ? '' : 'No analyzer applies to this fixture.' });
const reviewProof = (analyzerEvidence, reviewedRange = frozen) => ({ reviewedRange, analyzerEvidence });
const reviewScope = (analyzerEvidence, reviewedRange) => ({
  files: 2, summary: 'Updates source and tests', securityBoundary: false,
  dimensions: [{ name: 'tests', focus: 'test proof' }], ...reviewProof(analyzerEvidence, reviewedRange),
});

test('ready PR validation-only clearance is bound to the verified owner, assignment, refs and required checks', async () => {
  const third = 'f'.repeat(40);
  const ownership = {
    repository: 'owner/project', pr: '#27', branch: 'fix/ready', assignment: 'NODE/ci-fix-r1',
    critic: 'registered-worker-id', failedHead: PR_BASE, proposedHead: PR_HEAD,
    requiredChecks: ['hosted compiler analyzer', 'independent lint'], hostedAfterPush: ['hosted compiler analyzer'],
  };
  const live = { repository: ownership.repository, pr: ownership.pr, branch: ownership.branch, head: PR_BASE, ready: true, evidence: 'Live ready PR readback' };
  const analyzer = { name: ownership.hostedAfterPush[0], head: PR_HEAD, status: 'missing', evidence: 'Only a push can trigger this required check.' };
  const lint = { name: 'independent lint', head: PR_HEAD, status: 'passed', evidence: 'Same-head lint receipt' };
  const preliminary = { ownership, clear: true, evidence: 'Recorded critic cleared the exact fix for validation only.' };
  const validationPush = { ownership, ownershipEvidence: 'Verified PR pair and CI-fix record', live, worktreeHead: PR_HEAD, solePrerequisite: true, checks: [analyzer, lint] };
  const args = { pr: ownership.pr, repo: 'F:/a', base: PR_BASE, head: PR_HEAD, currentHead: PR_BASE, validationPush };
  const run = async (patch = {}, overrides = {}) => dryRun('review-changes', {
    ...args, ...overrides, validationPush: { ...validationPush, ...patch },
  });
  const fix = await fixRun({ checks: [{ name: 'failed-check', log: 'failing CI' }], classification: { ...FIX_REAL, head: CI_HEAD } });
  const route = fix.result.handoff.evidence.hostedValidation;
  assert.equal(route.workflow, 'review-changes');
  assert.match(fix.result.handoff.evidence.next, /Use final review for an ordinary push or the matched preliminary clearance for the validation-only push/);
  assert.match(route.next, /substitute matching preliminary clearance solely for pre-push final review/);
  const publication = readFileSync(join(root, 'skills/git-publication/SKILL.md'), 'utf8');
  assert.match(publication, /Substitute the matching preliminary clearance for pre-push final review and defer only those named checks/);
  assert.match(publication, /use the verified preliminary clearance SHA as.*only for the revision comparison/);
  const first = await run();
  assert.equal(first.agents, 0);
  assert.equal(first.result.verdict, 'incomplete');
  assert.equal(first.result.handoff.action, 'preliminary-pr-review');
  const cleared = await run({ preliminary });
  assert.equal(cleared.agents, 0);
  assert.equal(cleared.result.verdict, 'incomplete');
  assert.equal(cleared.result.handoff.action, 'validation-push');
  assert.deepEqual(cleared.result.handoff.ownership, ownership);
  assert.equal(cleared.result.handoff.ownershipEvidence, validationPush.ownershipEvidence);
  assert.deepEqual(cleared.result.handoff.live, live);
  assert.equal(cleared.result.handoff.publishedHead, PR_BASE);
  assert.match(cleared.result.handoff.next, /already-authorized publisher.*recheck live ready PR identity.*in place of pre-push final review.*Push only this exact head and hold final acceptance/);
  const published = { ...live, head: PR_HEAD };
  const pass = { ...analyzer, status: 'passed', evidence: 'Same-head hosted result' };
  const held = [
    [{ preliminary, checks: [{ ...analyzer, status: 'failed' }, lint] }, {}, /failed on the proposed head/],
    [{ preliminary, live: published, checks: [{ ...pass, head: PR_BASE }, lint] }, { currentHead: PR_HEAD }, /evidence is stale/],
    [{ preliminary, worktreeHead: PR_BASE }, {}, /proposed commit changed/],
    [{ preliminary }, { currentHead: third }, /proposed commit changed/],
    [{ preliminary, live: published }, { currentHead: PR_HEAD }, /results are still missing or pending/],
    [{ preliminary, solePrerequisite: false }, {}, /every other required check to pass/],
    [{ preliminary: { ...preliminary, clear: false } }, {}, /has not cleared/],
    [{ preliminary: { ...preliminary, ownership: { ...ownership, critic: 'another worker' } } }, {}, /does not match the recorded critic/],
    [{ preliminary, ownership: { ...ownership, pr: '#28' }, live: { ...live, pr: '#28' } }, { pr: '#28' }, /does not match the recorded critic/],
    [{ preliminary, ownership: { ...ownership, failedHead: third }, live: { ...live, head: third } }, { base: third, currentHead: third }, /does not match the recorded critic/],
    [{ preliminary, ownership: { ...ownership, assignment: 'NODE/ci-fix-r2' } }, {}, /does not match the recorded critic/],
    [{ preliminary, live: { ...live, branch: 'another-branch' } }, {}, /live ready PR, branch or proposed commit changed/],
    [{ preliminary, live: { ...live, ready: false } }, {}, /live ready PR, branch or proposed commit changed/],
    [{ preliminary, live: published, checks: [pass] }, { currentHead: PR_HEAD }, /complete required set/],
    [{ preliminary, checks: [analyzer, { ...lint, status: 'missing' }] }, {}, /Only the recorded post-push hosted checks may be missing/],
    [{ preliminary, ownership: { ...ownership, requiredChecks: [analyzer.name] }, checks: [analyzer] }, {}, /does not match the recorded critic/],
  ];
  for (const [patch, overrides, error] of held) {
    const blocked = await run(patch, overrides);
    assert.equal(blocked.agents, 0);
    assert.equal(blocked.result.verdict, 'incomplete');
    assert.equal(blocked.result.handoff, undefined);
    assert.match(blocked.result.error, error);
  }
  const green = await run({ preliminary, live: published, checks: [lint, pass] }, { currentHead: PR_HEAD });
  assert.equal(green.agents, 0);
  assert.equal(green.result.verdict, 'incomplete');
  assert.equal(green.result.handoff.action, 'resume-pr-review');
  assert.match(green.result.handoff.next, /final review.*exact published head/);
});

test('review-changes keeps the immutable review and analyzer evidence when symbolic refs move', async () => {
  const calls = [];
  const args = { ...RC, range: 'origin/main...HEAD', improve: 'force' };
  const evidence = 'Authorized language analyzer exited 0 after finding no prior result';
  const analysis = analyzerReport(analyzerCheck('complete', evidence));
  const { result } = await dryRun('review-changes', args, { agents: 0 }, {
    calls,
    respond: (prompt, options) => {
      if (options.label === 'scope') {
        assert.ok(prompt.includes(args.range));
        assert.match(prompt, /resolve both requested range endpoints independently of analyzer results/);
        assert.match(prompt, /Do not run builds or full test suites/);
        return reviewScope(analysis);
      }
      // Subsequent agents must get the preflight's immutable range even though the original refs can move.
      assert.ok(prompt.includes(frozen));
      assert.ok(!prompt.includes(args.range));
      assert.ok(prompt.includes(evidence));
      return options.label === 'improve' ? { improvements: [], outOfScope: [] } : { findings: [] };
    },
  });
  assert.deepEqual(calls.map(({ opts }) => opts.label), ['scope', 'find:tests', 'improve']);
  assert.equal(result.verdict, 'no-findings');
  assert.equal(result.range, frozen);
  assert.deepEqual(result.analyzerEvidence, analysis);
});

test('review-changes rejects missing provenance, stale analyzer results and eligible unfinished checks', async () => {
  const pending = analyzerReport(analyzerCheck('pending', 'An approved hosted analyzer job is pending; local compilation is unauthorized'));
  for (const tier of [1, 2]) {
    const args = { ...RC, tier, range: 'origin/main...HEAD' };
    const cases = [
      [pending, /Eligible analyzer checks are still pending/],
      [analyzerReport(analyzerCheck('complete', 'Old hosted result', PR_BASE)), /mismatched analyzer provenance/],
      [{ checks: [{ scope: 'changed source', head: PR_HEAD, status: 'complete', evidence: 'Result has no analyzer identity' }], noApplicable: '' }, /mismatched analyzer provenance/],
      [{ checks: [], noApplicable: '' }, /mismatched analyzer provenance/],
      [undefined, /mismatched analyzer provenance/],
    ];
    for (const [report, error] of cases) {
      const calls = [];
      const { result } = await dryRun('review-changes', args, { agents: 0 }, {
        calls,
        respond: (prompt, options) => options.label === 'scope'
          ? reviewScope(report)
          : { findings: [], ...reviewProof(report) },
      });
      assert.deepEqual(calls.map(({ opts }) => opts.label), [tier === 1 ? 'find:all' : 'scope']);
      assert.equal(result.verdict, 'incomplete');
      assert.match(result.error, error);
      if (report === pending) assert.deepEqual(result.analyzerEvidence, pending);
    }
  }
  const wrongEndpoint = { ...RC, range: PR_HEAD + '...HEAD' };
  const { result } = await dryRun('review-changes', wrongEndpoint, { agents: 0 }, {
    respond: () => reviewScope(analyzerReport()),
  });
  assert.equal(result.verdict, 'incomplete');
  assert.match(result.error, /matching immutable commit IDs/);
});

test('unavailable analyzers leave a coverage gap without blocking the independent review', async () => {
  const reason = 'Compiler analyzer has no approved local or hosted execution route';
  const analysis = analyzerReport(analyzerCheck('unavailable', reason));
  for (const tier of [1, 2]) {
    const { result } = await dryRun('review-changes', { ...RC, tier }, { agents: 0 }, {
      respond: (prompt, options) => {
        if (options.label === 'scope') return reviewScope(analysis);
        if (tier === 2) assert.ok(prompt.includes(reason));
        return { findings: [], ...reviewProof(analysis) };
      },
    });
    assert.equal(result.verdict, 'no-findings');
    assert.equal(result.range, frozen);
    assert.deepEqual(result.analyzerEvidence, analysis);
  }
});

const missingProof = {
  id: 'D1-1', severity: 'medium', title: 'Second check lacks proof', location: 'tests/two.mjs:30',
  evidence: 'The first new check has a demonstrated failure; the second has no failure evidence.',
  fix: 'Record the failure for the second check.',
};

test('review-changes verifies missing proof for one of multiple new checks on the frozen range', async () => {
  const args = { ...RC, tier: 1 };
  const analysis = analyzerReport(analyzerCheck('complete', 'Same-head analyzer check completed'));
  const { result } = await dryRun('review-changes', args, { agents: 0 }, {
    respond: (prompt, options) => {
      if (options.label === 'find:all') {
        assert.match(prompt, /demonstrated failure for each new check and report missing proof/);
        return { findings: [missingProof], ...reviewProof(analysis) };
      }
      assert.ok(prompt.includes(missingProof.evidence));
      assert.ok(prompt.includes(frozen));
      assert.ok(prompt.includes('Same-head analyzer check completed'));
      return { verdicts: [{ id: missingProof.id, real: true, severity: missingProof.severity, reason: 'Only the first check has proof.' }] };
    },
  });
  assert.equal(result.verdict, 'findings');
  assert.deepEqual(result.findings.map(({ location }) => location), ['tests/two.mjs:30']);
});

test('a missing per-finding verification vote keeps the missing-proof finding and prevents a clean review', async () => {
  for (const tier of [1, 2, 3]) {
    const { result } = await dryRun('review-changes', { ...RC, tier }, { agents: 0 }, {
      respond: (_prompt, options) => {
        if (options.label === 'scope') return reviewScope(analyzerReport());
        if (options.label.startsWith('find')) return { findings: [missingProof], ...reviewProof(analyzerReport()) };
        return { verdicts: [] };
      },
    });
    assert.equal(result.verdict, 'incomplete');
    assert.equal(result.rejected, 0);
    assert.equal(result.coverage.unverifiedBatches, 1);
    assert.deepEqual(result.findings.map(({ location, verify }) => [location, verify]), [
      [missingProof.location, 'unverified (missing verification vote)'],
    ]);
  }
});

test('DCT-ORIGWF/1b: with no improvement options review-changes skips diffstat and adds no improvement keys', async () => {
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

test('DCT-ORIGWF/1b: implement-node routes a separate improvement pass to the same critic on a 150-line diff, skips under 150, and is off by default', async () => {
  const base = { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', improve: true };
  const respond = (p, o) => {
    if (o.label === 'implement:N') return passingWriterReply(o.schema);
    if (o.label?.startsWith('critic:')) return { findings: [] };
    return undefined;
  };
  const yes = [];
  const run = await dryRun('implement-node', { ...base, diffLines: 150 }, { agents: 0 }, { respond, calls: yes });
  assert.equal(yes.filter((c) => c.opts.label === 'improve:N').length, 0);
  assert.equal(run.result.status, 'handoff');
  assert.equal(run.result.skipped, 'resume-same-critic');
  assert.equal(run.result.diffLines, 150);
  const no = [];
  const under = await dryRun('implement-node', { ...base, diffLines: 149 }, { agents: 0 }, { respond, calls: no });
  assert.deepEqual(under.result.improvements, []);
  assert.equal(under.result.skipped, 'under-150-lines');
  assert.equal(no.some((c) => c.opts.label === 'improve:N'), false);
  const off = [];
  const plain = await dryRun('implement-node', { ...base, improve: undefined }, { agents: 0 }, { respond, calls: off });
  assert.equal(off.some((c) => c.opts.label === 'diffstat:N' || c.opts.label === 'improve:N'), false);
  for (const key of ['improvements', 'outOfScope', 'skipped', 'diffLines']) assert.equal(key in plain.result, false, key);
  const tier1 = [];
  const t1 = await dryRun('implement-node', { ...base, tier: 1 }, { agents: 0 }, { respond, calls: tier1 });
  assert.equal(t1.result.skipped, 'needs-diffstat');
  assert.equal(tier1.some((c) => c.opts.label === 'diffstat:N'), false);
});

test('DCT-ORIGWF/1b: implement-node combined keeps the converged round improvements and runs no separate pass', async () => {
  const calls = [];
  const respond = (p, o) => {
    if (o.label === 'implement:N') return passingWriterReply(o.schema);
    if (o.label?.startsWith('critic:')) return { findings: [], improvements: [IMP(1, 'a'), IMP(2, 'b')], outOfScope: ['o'] };
    return undefined;
  };
  const { result } = await dryRun('implement-node', { id: 'N', brief: 'b', acceptance: ['ok'], branch: 'b', improve: true, combined: true, diffLines: 200 }, { agents: 0 }, { respond, calls });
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
  const { result } = await dryRun('swarm-roadmap', { nodes: NODES, tier: 2, measure: true }, swarm);
  assert.equal(result.size.ready, 2);
  await dryRun('swarm-roadmap', { nodes: NODES, tier: 2 }, swarm);
  const dispatched = [...new Set(swarm.children.filter((c) => c.base === 'origin/main').map((c) => c.id))].sort();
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

// The plan tool's close and cross forms (plan-review.md), with half a requirement: the title promises both directions.
const half = 'A: "Export and import a plan". Acceptance: 1. a plan can be exported (test export).';
const part = (n, ids, extra = {}) => ({ part: n, brief: n === 1 ? half : `brief ${n}`, nodes: ids.map((id) => ({ id, demand: `d-${id}`, round: 1 })), neighbours: [], ...extra });
const CLOSE = { batch: 'b1', parts: [part(1, ['A'], { neighbours: [{ id: 'P', demand: 'd-P' }] }), part(2, ['B', 'C'])], cross: null };
const reviewer = (byId) => (prompt) => {
  const ids = JSON.parse(/NODES TO JUDGE \(data\): (\[.*?\])/.exec(prompt)[1]);
  return { verdicts: ids.map((id) => ({ id, verdict: byId[id] ? 'findings' : 'pass', findings: byId[id] ? [byId[id]] : [] })), fixes: [] };
};
const review = async (args, respond) => {
  const calls = [];
  const { result } = await dryRun('plan-check', { mode: 'gate', ...args }, { agents: 0 }, { respond, calls });
  return { result, calls };
};

test('plan-check review: one critic per part, records in the form review record takes, half a requirement is a finding', async () => {
  const { result, calls } = await review({ close: CLOSE }, reviewer({ A: 'import has no item' }));
  assert.equal(calls.length, 2);
  assert.match(calls[0].prompt, /half a requirement .* is a remark\. Look for blocking defects first/);
  assert.ok(calls[0].prompt.includes(half));
  assert.equal(result.status, 'findings');
  assert.deepEqual(result.records[0], { batch: 'b1', kind: 'part', part: 1, verdicts: [{ id: 'A', demand: 'd-A', verdict: 'findings', findings: ['import has no item'] }], fixes: [] });
  assert.deepEqual(result.records[1].verdicts.map((v) => [v.id, v.verdict]), [['B', 'pass'], ['C', 'pass']]);
});

test('plan-check review: only a block makes findings; a claim without line and failure is a remark, and an empty one no answer', async () => {
  const block = { kind: 'blocks', line: 'collision', failure: 'x.js is written twice', thing: 'the new file x.js', text: 'B owns x.js' };
  const claim = { kind: 'blocks', text: 'could be clearer' };
  // What it was called and what it lacks stay in the record, so that root sees the claim.
  const lacking = { ...claim, kind: 'remark', missing: 'line' };
  const answer = (findings, verdict = 'findings') => () => ({ verdicts: [{ id: 'A', verdict, findings }], fixes: [] });
  const one = { batch: 'b', parts: [part(1, ['A'])] };
  const own = await review({ close: { ...one, kinds: true } }, answer([block, claim]));
  assert.deepEqual([own.result.status, own.result.findings.map((x) => x.kind), own.result.records[0].verdicts[0].findings], ['findings', ['blocks', 'remark'], [block, lacking]]);
  assert.match(own.calls[0].prompt, /both forests create or replace one file, own the same type, .*no collision by itself, also without an order.*a remark at most.*names in thing/);
  const shared = await review({ close: { ...one, kinds: true } }, answer([{ ...block, thing: ' ' }]));
  assert.deepEqual([shared.result.status, shared.result.records[0].verdicts[0].findings[0].kind], ['pass', 'remark'], 'a shared file without the thing named holds nobody');
  // The plan tool holds a node for every finding it is given, so it gets the blocks as text.
  const tool = await review({ close: one }, answer([block, claim]));
  assert.deepEqual(tool.result.records[0].verdicts[0].findings, ['B owns x.js (collision: x.js is written twice)']);
  assert.deepEqual(tool.result.remarks, [{ id: 'A', demand: 'd-A', findings: [lacking] }], 'what its record leaves out');
  const answers = [{ id: 'A B1', state: 'repaired', reason: 'item 2' }];
  const answered = await review({ close: { ...one, kinds: true } }, () => ({ verdicts: [{ id: 'A', verdict: 'pass', findings: [], answers }, { id: 'Z', verdict: 'findings', findings: [block] }], fixes: [] }));
  assert.deepEqual([answered.result.status, answered.result.records[0].verdicts[0].answers, answered.result.records[0].strays], ['findings', answers, [{ id: 'Z', findings: ['B owns x.js (collision: x.js is written twice)'] }]]);
  const mild = await review({ close: one }, answer([claim]));
  assert.deepEqual([mild.result.status, mild.result.records[0].verdicts[0].verdict, mild.result.records[0].verdicts[0].findings], ['pass', 'pass', []]);
  assert.deepEqual((await review({ close: one }, answer([block], 'pass'))).result.status, 'findings');
  assert.deepEqual((await review({ close: one }, answer([]))).result.unverified.map((x) => x.id), ['A']);
});

test('plan-check review: the cross brief starts one critic', async () => {
  const close = { batch: 'b1', cross: { brief: 'cross brief', nodes: [{ id: 'A', demand: 'd-A' }], neighbours: [] } };
  const { result, calls } = await review({ close }, reviewer({}));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.label, 'critic:cross');
  assert.equal(result.records[0].kind, 'cross');
  assert.equal(result.status, 'pass');
});

test('plan-check review: round 2 sends the changed nodes only', async () => {
  const previous = (await review({ close: CLOSE }, reviewer({ A: 'x', C: 'y' }))).result.records;
  const second = { batch: 'b2', parts: [{ ...part(1, []), nodes: [{ id: 'A', demand: 'd-A', round: 2 }] }, { ...part(2, []), nodes: [{ id: 'C', demand: 'd-C2', round: 2 }] }] };
  const { result, calls } = await review({ close: second, previous }, reviewer({}));
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /NODES TO JUDGE \(data\): \["C"\]/);
  assert.deepEqual(result.unchanged, ['A']);
  assert.equal(result.status, 'findings');
  assert.deepEqual(result.findings.map((f) => [f.node, f.detail]), [['A', 'unchanged, finding still open: x (repaired in another node? run again without A in previous)']]);
});

test('plan-check review: a skipped finding is never a pass, and a node that passed and waits again is sent', async () => {
  const previous = (await review({ close: CLOSE }, reviewer({ A: 'x' }))).result.records;
  const again = (ids) => ({ batch: 'b2', parts: [{ ...part(1, []), nodes: ids.map((id) => ({ id, demand: `d-${id}`, round: 2 })) }] });
  const only = await review({ close: again(['A']), previous }, reviewer({}));
  assert.equal(only.calls.length, 0);
  assert.equal(only.result.status, 'findings');
  assert.equal(only.result.findings.length, 1);
  const passed = await review({ close: again(['B']), previous }, reviewer({}));
  assert.equal(passed.calls.length, 1);
  assert.deepEqual(passed.result.unchanged, []);
  const none = await review({ close: again([]), previous }, reviewer({}));
  assert.equal(none.result.status, 'failed');
});

test('plan-check review: two entries for one node are joined, and a finding beats a pass in either order', async () => {
  const entries = [{ id: 'A', verdict: 'pass', findings: [] }, { id: 'A', verdict: 'findings', findings: ['half a requirement'] }];
  for (const verdicts of [entries, [...entries].reverse()]) {
    const { result } = await review({ close: { batch: 'b', parts: [part(1, ['A'])] } }, () => ({ verdicts, fixes: [] }));
    assert.equal(result.status, 'findings');
    assert.deepEqual(result.records[0].verdicts, [{ id: 'A', demand: 'd-A', verdict: 'findings', findings: ['half a requirement'] }]);
  }
});

test('plan-check review: a skipped node, a stranger or a neighbour pass is never recorded, and tier 1 names what it left', async () => {
  const sloppy = () => ({ verdicts: [{ id: 'B', verdict: 'pass', findings: [] }, { id: 'P', verdict: 'pass', findings: [] }, { id: 'Z', verdict: 'findings', findings: ['z'] }], fixes: [] });
  const { result } = await review({ close: CLOSE }, sloppy);
  assert.deepEqual(result.records.flatMap((r) => r.verdicts.map((v) => v.id)), ['B']);
  assert.deepEqual(result.unverified.map((u) => u.id), ['A', 'C']);
  assert.equal(result.status, 'findings');
  const many = { batch: 'b', parts: [1, 2, 3, 4].map((n) => part(n, [`N${n}`])) };
  const low = await review({ close: many, tier: 1 }, reviewer({}));
  assert.equal(low.calls.length, 3);
  assert.deepEqual(low.result.unverified.map((u) => u.id), ['N4']);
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

test('roadmap-sync refuses a mismatched snapshot or a path outside its scope', async () => {
  for (const args of [
    { ...roadmapArgs, snapshot: null },
    { ...roadmapArgs, snapshot: { ...roadmapArgs.snapshot, checkout: 'F:/other' } },
    { ...roadmapArgs, snapshot: { ...roadmapArgs.snapshot, branch: 'experimental' } },
    { ...roadmapArgs, snapshot: { ...roadmapArgs.snapshot, branch: 'release/0.1' } },
    { ...roadmapArgs, snapshot: { ...roadmapArgs.snapshot, branch: '' } },
    { ...roadmapArgs, snapshot: { ...roadmapArgs.snapshot, plan: 'other.md' } },
    ...['../outside.md', 'F:/outside.md', '/outside.md', '@roadmap'].map((plan) => ({
      ...roadmapArgs, plan, snapshot: { ...roadmapArgs.snapshot, plan },
    })),
  ]) {
    const { result, agents } = await dryRun('roadmap-sync', args);
    assert.equal(agents, 0);
    assert.equal(result.status, 'failed');
  }
});

test('roadmap-sync proposes only the PR-backed changes and preserves the source snapshot', async () => {
  const fixture = JSON.parse(readFileSync(join(root, 'tests/check-docs/node-table-fixture.json'), 'utf8'));
  const agent = (prompt, opts) => {
    assert.equal(opts.label, 'facts:roadmap');
    assert.equal(opts.agentType, 'doctrine:explorer');
    assert.match(prompt, /Read-only/);
    return fixture.facts;
  };
  for (const tier of [1, 2, 3]) {
    const { result, agents } = await dryRun('roadmap-sync', { ...roadmapArgs, tier }, { agents: 0, agent });
    assert.equal(agents, 1);
    assert.equal(result.status, 'proposed');
    assert.deepEqual(result.snapshot, roadmapArgs.snapshot);
    assert.deepEqual(result.ready, fixture.expected.ready);
    assert.deepEqual(result.blocked, fixture.expected.blocked);
    assert.deepEqual(result.dangling, fixture.expected.dangling);
    assert.deepEqual(result.flips.map(({ id, to }) => ({ id, to })), fixture.expected.flips);
    assert.equal(result.crlf, true);
    assert.equal(result.revisionLine, 'Revision r1; sync from PR facts: N2 to done, N3 to in progress; 6 rows, 2 done');
    assert.match(result.reason, /acceptance gates/);
  }
});

test('roadmap-sync returns no proposal for a current table and ready PR facts', async () => {
  const table = { columns: ['ID', 'Status'], rows: [{ id: 'N1', status: 'done', deps: [], pr: '', prRepo: 'roadmap' }], crlf: false, revisionLine: '', countsLine: '', declaredCounts: [], snapshotReady: [] };
  const { result, agents } = await dryRun('roadmap-sync', roadmapArgs, { agents: 0, agent: () => ({ table, prs: [] }) });
  assert.equal(agents, 1);
  assert.equal(result.status, 'no-change');
});

test('roadmap-sync proposes a requested row without rewriting LF or adding a revision line', async () => {
  const { facts } = JSON.parse(readFileSync(join(root, 'tests/check-docs/node-table-fixture.json'), 'utf8'));
  facts.table.crlf = false;
  facts.table.revisionLine = '';
  const row = { id: 'N7', status: 'pending', deps: ['N1'], owner: '', paths: '', pr: '' };
  const { result } = await dryRun('roadmap-sync', { ...roadmapArgs, addRows: [row] }, { agents: 0, agent: () => facts });
  assert.equal(result.status, 'proposed');
  assert.equal(result.crlf, false);
  assert.equal(result.revisionLine, '');
  assert.deepEqual(result.added, [{ ...row, prRepo: 'roadmap' }]);
});

test('roadmap-sync makes no commit for a stale snapshot and a scoped root commit preserves unrelated staging', async (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'roadmap-sync-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.org', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const plan = join(repo, 'roadmap.md');
  writeFileSync(plan, 'initial');
  git('add', '--', 'roadmap.md');
  git('commit', '-qm', 'Initial roadmap');
  const oldHead = git('rev-parse', 'HEAD');
  const snapshot = { ...roadmapArgs.snapshot, checkout: repo, head: oldHead, planHash: createHash('sha256').update(readFileSync(plan)).digest('hex') };
  writeFileSync(plan, 'newer roadmap');
  git('commit', '-qam', 'Newer roadmap');
  const newerHead = git('rev-parse', 'HEAD');
  writeFileSync(join(repo, 'unrelated.txt'), 'someone else staged this');
  git('add', '--', 'unrelated.txt');
  const stagedBefore = git('diff', '--cached', '--', 'unrelated.txt');
  const { facts } = JSON.parse(readFileSync(join(root, 'tests/check-docs/node-table-fixture.json'), 'utf8'));
  const { result } = await dryRun('roadmap-sync', { ...roadmapArgs, worktree: repo, snapshot }, { agents: 0, agent: () => facts });
  assert.notEqual(result.snapshot.head, newerHead, 'root must discard this stale proposal');
  assert.equal(git('rev-parse', 'HEAD'), newerHead);
  assert.equal(readFileSync(plan, 'utf8'), 'newer roadmap');
  assert.equal(git('diff', '--cached', '--', 'unrelated.txt'), stagedBefore);

  // Exercise the documented root-only commit step after a new proposal has been accepted.
  writeFileSync(plan, 'approved roadmap update');
  git('commit', '--only', '-qm', 'Approved roadmap update', '--', 'roadmap.md');
  assert.equal(git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'), 'roadmap.md');
  assert.equal(git('diff', '--cached', '--', 'unrelated.txt'), stagedBefore);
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
const trainSha = (digit) => digit.repeat(40);
const trainRecord = (nodes, baseTag = 'v0.13.0-experimental') => ({ schemaVersion: 1, baseTag, baseCommit: trainSha('a'), nodes });
const trainPackage = (nodes, over = {}, baseTag = 'v0.13.0-experimental') => RG('app', { version: `0.13.${nodes.length}`, tag: `v0.13.${nodes.length}-experimental`, train: trainRecord(nodes, baseTag), ...over });
const trainFacts = (nodes, baseTag = 'v0.13.0-experimental', version = `0.13.${nodes.length}`) => ({ manifestVersion: version, changelogVersion: version, tagExists: false, tagCommit: '', pins: [{ file: 'package.json', version }], baseTagCommit: trainSha('a'), latestReleasedTag: baseTag, trainRecordCurrent: true, trainNodes: [...new Map(nodes.map((node) => [node.id, node])).values()].sort((a, b) => a.id.localeCompare(b.id)) });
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
  const calls = [];
  const { result, agents } = await dryRun('release-gates', { packages: [RG('app', { dependsOn: ['lib'] }), RG('lib')] }, { agents: 0, agent: rgReply() }, { calls });
  assert.deepEqual(result.order, ['lib', 'app']);
  assert.deepEqual(result.rows.map((r) => `${r.package}${r.gate}`), ['lib1', 'lib2', 'lib3', 'lib4', 'app1', 'app2', 'app3', 'app4']);
  assert.ok(result.rows.every((r) => r.status === 'pass'));
  assert.equal(result.verified, true);
  assert.equal(agents, 8);
  assert.equal(result.published, false);
  assert.equal(result.pushed, false);
  assert.equal(result.authorizes, 'root');
  const gate3 = calls.find((call) => call.opts.label === 'gate3:lib');
  for (const key of ['baseTagCommit', 'latestReleasedTag', 'trainRecordCurrent', 'trainNodes']) assert.equal(Object.hasOwn(gate3.opts.schema.properties, key), false, `${key} is train-only`);
  assert.doesNotMatch(gate3.prompt, /\)\.  Report whether/);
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

test('release-gates: train arithmetic validates the real workflow, exact released baseline and package/tag channel', async () => {
  const nodes = [{ id: 'APP-1', commit: trainSha('b') }, { id: 'DCT-2', commit: trainSha('c') }];
  const train = trainPackage(nodes, { version: '0.13.2', tag: 'v0.13.2-experimental' });
  const calls = [];
  const good = await dryRun('release-gates', { packages: [train] }, { agents: 0, agent: rgReply({ 'gate3:app': trainFacts(nodes) }) }, { calls });
  const schema = calls.find((call) => call.opts.label === 'gate3:app').opts.schema;
  for (const key of ['baseTagCommit', 'latestReleasedTag', 'trainRecordCurrent', 'trainNodes']) assert.equal(Object.hasOwn(schema.properties, key), true, `${key} is available for train evidence`);
  assert.equal(good.result.rows[2].status, 'pass');
  assert.equal(good.result.verified, true);
  assert.equal(good.result.published, false);
  assert.equal(good.result.pushed, false);
  assert.equal(good.result.authorizes, 'root');

  for (const [name, changes] of [
    ['wrong target', { package: { version: '0.13.3', tag: 'v0.13.3-experimental' } }],
    ['wrong suffix', { package: { tag: 'v0.13.2-experimental.1' } }],
    ['omitted ID', { facts: { trainNodes: [{ id: 'APP-1', commit: trainSha('b') }] } }],
    ['fabricated ID', { facts: { trainNodes: [...trainFacts(nodes).trainNodes, { id: 'FAKE-9', commit: trainSha('d') }] } }],
    ['stale baseline tag', { facts: { latestReleasedTag: 'v0.12.9-experimental' } }],
    ['base tag peeled elsewhere', { facts: { baseTagCommit: trainSha('d') } }],
    ['stale record ancestry', { facts: { trainRecordCurrent: false } }],
  ]) {
    const failedPackage = { ...train, ...changes.package };
    const failedFacts = { ...trainFacts(nodes), ...changes.facts };
    const checked = await dryRun('release-gates', { packages: [failedPackage] }, { agents: 0, agent: rgReply({ 'gate3:app': failedFacts }) });
    assert.equal(checked.result.rows[2].status, 'fail', name);
    assert.equal(checked.result.published, false, name);
    assert.equal(checked.result.pushed, false, name);
  }
});

test('release-gates: helper and actual workflow agree across variable counts, baselines and channels', async () => {
  const vectors = [
    { baseTag: 'v0.13.0-experimental', nodes: [] },
    { baseTag: 'v0.13.0-experimental', nodes: [{ id: 'APP-1', commit: trainSha('b') }] },
    { baseTag: 'v0.13.8-experimental', nodes: [{ id: 'APP-2', commit: trainSha('c') }, { id: 'DCT-3', commit: trainSha('d') }] },
    { baseTag: 'v0.25.1', nodes: [{ id: 'APP-4', commit: trainSha('e') }, { id: 'DCT-5', commit: trainSha('f') }] },
    { baseTag: 'v0.25.1', nodes: [{ id: 'WF-DCT/LIB', commit: trainSha('7') }] },
    { baseTag: 'v0.14.0-beta', nodes: Array.from({ length: 33 }, (_, i) => ({ id: `APP-${i + 1}`, commit: i.toString(16).padStart(40, '0') })) },
  ];
  for (const { baseTag, nodes } of vectors) {
    const record = trainRecord(nodes, baseTag);
    const expected = deriveTrainVersion(record);
    assert.equal(expected.ok, true, baseTag);
    const pkg = trainPackage(nodes, { version: expected.version, tag: expected.tag }, baseTag);
    const facts = trainFacts(nodes, baseTag, expected.version);
    const result = await dryRun('release-gates', { packages: [pkg] }, { agents: 0, agent: rgReply({ 'gate3:app': facts }) });
    assert.equal(result.result.rows[2].status, 'pass', `${baseTag} with ${expected.nodeCount} nodes`);
    assert.equal(result.result.published, false);
    assert.equal(result.result.pushed, false);
    assert.equal(result.result.authorizes, 'root');
  }
});

test('release-gates: patch overflow at MAX_SAFE_INTEGER fails in helper and workflow', async () => {
  const baseTag = `v0.25.${Number.MAX_SAFE_INTEGER}`;
  const nodes = [{ id: 'WF-DCT/LIB', commit: trainSha('7') }];
  const record = trainRecord(nodes, baseTag);
  assert.deepEqual(deriveTrainVersion(record), { ok: false, reason: 'patch-overflow' });
  const version = `0.25.${Number.MAX_SAFE_INTEGER}`;
  const pkg = trainPackage(nodes, { version, tag: `v${version}` }, baseTag);
  const facts = trainFacts(nodes, baseTag, version);
  const result = await dryRun('release-gates', { packages: [pkg] }, { agents: 0, agent: rgReply({ 'gate3:app': facts }) });
  assert.equal(result.result.rows[2].status, 'fail');
});

test('release-gates: stable malformed and unsafe baseline tags fail in helper and workflow', async () => {
  const malformed = ['0.25.1', 'v00.25.1', 'v0.25.1-experimental.1', `v${'9'.repeat(32)}.25.1`];
  for (const baseTag of malformed) {
    const record = trainRecord([], baseTag);
    assert.equal(deriveTrainVersion(record).ok, false, baseTag);
    const pkg = trainPackage([], { version: '0.25.1', tag: 'v0.25.1' }, baseTag);
    const facts = trainFacts([], baseTag, '0.25.1');
    const result = await dryRun('release-gates', { packages: [pkg] }, { agents: 0, agent: rgReply({ 'gate3:app': facts }) });
    assert.equal(result.result.rows[2].status, 'fail', baseTag);
  }
});

test('release-gates: completed internal nodes count, and omitting one fails the actual gate', async () => {
  const nodes = [{ id: 'APP-1', commit: trainSha('b') }, { id: 'DCT-INTERNAL-1', commit: trainSha('c') }];
  const pkg = trainPackage(nodes, { version: '0.13.2', tag: 'v0.13.2-experimental' });
  const included = await dryRun('release-gates', { packages: [pkg] }, { agents: 0, agent: rgReply({ 'gate3:app': trainFacts(nodes) }) });
  assert.equal(included.result.rows[2].status, 'pass');
  const omitted = await dryRun('release-gates', { packages: [pkg] }, { agents: 0, agent: rgReply({ 'gate3:app': trainFacts([nodes[0]], 'v0.13.0-experimental', '0.13.2') }) });
  assert.equal(omitted.result.rows[2].status, 'fail');
});

test('release-gates: duplicate train evidence is normalized, conflicts fail, and trains over 32 IDs pass', async () => {
  const same = { id: 'APP-1', commit: trainSha('b') };
  const repeated = trainPackage([same, same], { version: '0.13.1', tag: 'v0.13.1-experimental' });
  assert.equal(deriveTrainVersion(repeated.train).nodeCount, 1);
  const repeatFacts = { ...trainFacts([same]), manifestVersion: '0.13.1', changelogVersion: '0.13.1', pins: [{ file: 'package.json', version: '0.13.1' }] };
  const duplicate = await dryRun('release-gates', { packages: [repeated] }, { agents: 0, agent: rgReply({ 'gate3:app': repeatFacts }) });
  assert.equal(duplicate.result.rows[2].status, 'pass');
  const conflictNodes = [same, { ...same, commit: trainSha('c') }];
  const conflict = await dryRun('release-gates', { packages: [trainPackage(conflictNodes)] }, { agents: 0, agent: rgReply({ 'gate3:app': trainFacts(conflictNodes) }) });
  assert.equal(conflict.result.rows[2].status, 'fail');

  const many = Array.from({ length: 33 }, (_, i) => ({ id: `APP-${i + 1}`, commit: i.toString(16).padStart(40, '0') }));
  const large = trainPackage(many, { version: '0.13.33', tag: 'v0.13.33-experimental' });
  const largeFacts = { ...trainFacts(many), manifestVersion: '0.13.33', changelogVersion: '0.13.33', pins: [{ file: 'package.json', version: '0.13.33' }] };
  const largeResult = await dryRun('release-gates', { packages: [large] }, { agents: 0, agent: rgReply({ 'gate3:app': largeFacts }) });
  assert.equal(largeResult.result.rows[2].status, 'pass');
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

test('feature swarm coordination markers are present and ordinary procedures remain direct', async () => {
  const { workflowCoordinationProblems } = await import('../../scripts/check-docs/workflows.mjs');
  for (const name of ['swarm-review', 'research', 'innovate', 'swarm-roadmap']) {
    assert.deepEqual(workflowCoordinationProblems(name, readFileSync(join(root, 'workflows', name + '.js'), 'utf8')), [], name);
  }
  assert.deepEqual(workflowCoordinationProblems('migrate', "/* Class: procedure. Nesting: none. */\nexport const meta = {}"), []);
});
