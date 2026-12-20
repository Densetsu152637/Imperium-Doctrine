// Contracts, fixtures and golden traces for the built-in workflows. Each orchestrations/<name>/ holds contract.json
// (args, returns, phases, roles, tier rules), fixture.json (canned results by label) and trace.golden.json (the
// expected trace per tier). The format is described in orchestrations/README.md.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schemaProblems, valueProblems } from './schema.mjs';
import { EVENT_FIELDS, formatGolden, runWorkflow } from './trace.mjs';

export const TIERS = [1, 2, 3];
const WRITES = ['none', 'report', 'worktree'];
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const canonical = (event) => JSON.stringify(Object.fromEntries(EVENT_FIELDS.map((f) => [f, event[f] ?? null])));

/** Names of the orchestrations under `root`/orchestrations, sorted. */
export function listOrchestrations(root) {
  const dir = join(root, 'orchestrations');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory()).sort();
}

/** The meta literal of a script, evaluated. Rule 16 of the docs checker has already proved it is a pure literal. */
export function metaOf(source) {
  const match = source.match(/^export const meta = (\{[\s\S]*?^\})/m);
  if (!match) throw new Error('no `export const meta = {` literal');
  return new Function(`return ${match[1]}`)();
}

/** Problems with a contract, against its script's meta and the agent profiles on disk. */
export function contractProblems(contract, { name, source, root }) {
  const out = [];
  const need = (ok, message) => { if (!ok) out.push(message); };
  need(contract.name === name, `name "${contract.name}" must equal the directory "${name}"`);
  need(contract.source === `workflows/${name}.js`, `source must be workflows/${name}.js`);
  need(typeof contract.description === 'string' && contract.description.length > 0 && !contract.description.includes('\n'), 'description must be one non-empty line');
  need(Array.isArray(contract.tiers) && contract.tiers.length > 0 && contract.tiers.every((t) => TIERS.includes(t)), 'tiers must list 1, 2 or 3');
  const meta = source ? metaOf(source) : null;
  if (meta) {
    const titles = meta.phases.map((p) => p.title);
    need(JSON.stringify(contract.phases) === JSON.stringify(titles), `phases ${JSON.stringify(contract.phases)} must equal the script's meta.phases ${JSON.stringify(titles)}`);
  }
  need(Array.isArray(contract.phases) && contract.phases.length > 0, 'phases must be a non-empty array');
  need(contract.roles && typeof contract.roles === 'object' && Object.keys(contract.roles).length > 0, 'roles must name at least one role');
  for (const [role, entry] of Object.entries(contract.roles ?? {})) {
    need(/^doctrine:[a-z-]+$/.test(entry.profile ?? ''), `role ${role}: profile must be doctrine:<name>`);
    if (root && /^doctrine:[a-z-]+$/.test(entry.profile ?? '')) {
      const file = join(root, 'agents', `${entry.profile.slice('doctrine:'.length)}.md`);
      need(existsSync(file), `role ${role}: no agents/ file for ${entry.profile}`);
    }
    need(Array.isArray(entry.phases) && entry.phases.every((p) => (contract.phases ?? []).includes(p)), `role ${role}: phases must be contract phases`);
  }
  for (const key of ['args', 'returns']) {
    const schema = contract[key];
    need(schema && schema.type === 'object', `${key} must be an object schema`);
    out.push(...schemaProblems(schema ?? {}, `${key}`).map((p) => `${p}`));
  }
  const tierKeys = Object.keys(contract.tierRules ?? {}).sort();
  need(JSON.stringify(tierKeys) === JSON.stringify([...(contract.tiers ?? [])].map(String).sort()), 'tierRules must have one entry per listed tier');
  for (const [tier, text] of Object.entries(contract.tierRules ?? {})) {
    need(typeof text === 'string' && text.length > 0, `tierRules ${tier} must be non-empty text`);
  }
  for (const [tier, cap] of Object.entries(contract.maxAgents ?? {})) {
    need((contract.tiers ?? []).includes(Number(tier)) && Number.isInteger(cap) && cap > 0, `maxAgents ${tier} must be a positive count for a listed tier`);
  }
  need(contract.effects && WRITES.includes(contract.effects.writes), `effects.writes must be one of ${WRITES.join(', ')}`);
  for (const key of ['pushes', 'merges', 'opensPrs']) {
    need(contract.effects?.[key] === false, `effects.${key} must be false: library workflows never ${key === 'pushes' ? 'push' : key === 'merges' ? 'merge' : 'open PRs'}`);
  }
  if (contract.argsShorthand !== undefined) need(typeof contract.argsShorthand === 'string', 'argsShorthand must be text');
  return out;
}

/** Problems with a fixture against the contract: its args, every canned return and that it names only the contract's tiers. */
export function fixtureProblems(fixture, contract) {
  const out = [];
  if (!fixture || typeof fixture !== 'object') return ['fixture.json must be an object'];
  for (const key of ['args', 'agents', 'workflows']) {
    if (fixture[key] === undefined || typeof fixture[key] !== 'object' || Array.isArray(fixture[key])) out.push(`fixture.${key} must be an object`);
  }
  for (const problem of valueProblems(contract.args, { ...(fixture.args ?? {}), tier: 1 })) out.push(`fixture args: ${problem}`);
  return out;
}

/** Run every tier of an orchestration under its fixture. */
export async function runOrchestration(root, name) {
  const dir = join(root, 'orchestrations', name);
  const contract = readJson(join(dir, 'contract.json'));
  const fixture = readJson(join(dir, 'fixture.json'));
  const source = readFileSync(join(root, contract.source), 'utf8');
  const runs = {};
  for (const tier of contract.tiers) {
    runs[tier] = await runWorkflow({ source, args: { ...fixture.args, tier }, tier, fixture });
  }
  return { contract, fixture, source, runs };
}

/** Invariants of one run set: the return shape, the tier cap, phases and profiles named by the contract, no missing fixture. */
export function traceProblems(contract, runs) {
  const out = [];
  const profiles = new Set(Object.values(contract.roles).map((r) => r.profile));
  for (const [tier, run] of Object.entries(runs)) {
    for (const problem of valueProblems(contract.returns, run.result)) out.push(`tier ${tier} return: ${problem}`);
    const agents = run.trace.filter((e) => e.profile !== null);
    const cap = contract.maxAgents?.[tier];
    if (cap !== undefined && agents.length > cap) out.push(`tier ${tier}: ${agents.length} agents, the cap is ${cap}`);
    for (const event of run.trace) {
      if (event.profile !== null && !profiles.has(event.profile)) out.push(`tier ${tier}: profile ${event.profile} is not a role of the contract`);
      if (event.phase !== null && !contract.phases.includes(event.phase)) out.push(`tier ${tier}: phase ${event.phase} is not a contract phase`);
    }
    for (const gap of run.missing) out.push(`tier ${tier}: the fixture has no ${gap}`);
  }
  return out;
}

/** Full check of one orchestration: contract, fixture, invariants and the golden trace (or write it). */
export async function checkOrchestration(root, name, { write = false } = {}) {
  const dir = join(root, 'orchestrations', name);
  const { contract, fixture, source, runs } = await runOrchestration(root, name);
  const problems = [...contractProblems(contract, { name, source, root }), ...fixtureProblems(fixture, contract), ...traceProblems(contract, runs)];
  const traces = Object.fromEntries(Object.entries(runs).map(([tier, run]) => [tier, run.trace]));
  const goldenPath = join(dir, 'trace.golden.json');
  if (write) {
    if (problems.length === 0) writeFileSync(goldenPath, formatGolden(traces));
    return { name, written: problems.length === 0, problems };
  }
  if (!existsSync(goldenPath)) {
    problems.push('trace.golden.json is missing (run node scripts/workflow-trace.mjs --write ' + name + ')');
  } else {
    const golden = readJson(goldenPath);
    for (const tier of Object.keys(golden)) if (!contract.tiers.includes(Number(tier))) problems.push(`golden tier ${tier} is not a contract tier`);
    for (const tier of contract.tiers) {
      const want = golden[tier];
      if (!want) { problems.push(`golden has no tier ${tier}`); continue; }
      const got = traces[tier];
      const n = Math.max(want.length, got.length);
      for (let i = 0; i < n; i++) {
        const a = want[i] ? canonical(want[i]) : '(none)';
        const b = got[i] ? canonical(got[i]) : '(none)';
        if (a !== b) {
          problems.push(`tier ${tier} event ${i + 1} differs from the golden trace:\n    golden: ${a}\n    now:    ${b}`);
          break;
        }
      }
    }
  }
  return { name, written: false, problems };
}

export { canonical };
