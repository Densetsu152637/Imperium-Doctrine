#!/usr/bin/env node
// Keeps the Claude `model:` line of each agents/*.md in step with its canonical `tier:` (the host-neutral default).
// The Claude tier map is the one in guides/host-adapters.md (Economy `x`, Specialist `y`, Frontier `z`); Claude Code
// reads only `model:`, so it stays in each file. A default tier is economy or specialist, never frontier.
//   node scripts/agent-models.mjs --check   report drift, missing tier or frontier default; exit 1 on any (default)
//   node scripts/agent-models.mjs --write   rewrite each `model:` line from its `tier:`; exit 1 only on unfixable problems
//   --root <dir>  repository root (defaults to this checkout), used by the tests
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_TIERS = ['economy', 'specialist'];

/** The Claude tier map from guides/host-adapters.md: { economy, specialist, frontier } to model aliases. */
export function readTierMap(root) {
  const text = readFileSync(join(root, 'guides/host-adapters.md'), 'utf8');
  const m = text.match(/Economy `([\w.-]+)`, Specialist `([\w.-]+)`, Frontier `([\w.-]+)`/);
  if (!m) throw new Error('guides/host-adapters.md has no Claude tier map (Economy `x`, Specialist `y`, Frontier `z`)');
  return { economy: m[1], specialist: m[2], frontier: m[3] };
}

/** Index of the closing frontmatter fence, or -1 when the file has no frontmatter. */
function fenceEnd(lines) {
  if (lines[0] !== '---') return -1;
  return lines.indexOf('---', 1);
}

/** Index of the first frontmatter line starting with `key:`, or -1. */
function keyLine(lines, end, key) {
  for (let i = 1; i < end; i++) if (lines[i].startsWith(`${key}:`)) return i;
  return -1;
}

/**
 * Checks (and with `write`, fixes) every agents/*.md. Returns the problems that remain and the files it changed.
 * Problems: a missing frontmatter, a missing or non-default tier (frontier included), or a `model:` that disagrees.
 */
export function syncAgentModels(root, { write = false } = {}) {
  const map = readTierMap(root);
  const dir = join(root, 'agents');
  const problems = [];
  const changed = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
    const rel = `agents/${f}`;
    const lines = readFileSync(join(dir, f), 'utf8').split('\n');
    const end = fenceEnd(lines);
    if (end < 0) { problems.push(`${rel}: missing YAML frontmatter`); continue; }
    const ti = keyLine(lines, end, 'tier');
    const tier = ti < 0 ? '' : lines[ti].slice('tier:'.length).trim();
    if (!tier) { problems.push(`${rel}: \`tier\` missing (must be economy or specialist)`); continue; }
    if (tier === 'frontier') { problems.push(`${rel}: \`tier: frontier\` is not allowed as a default (economy or specialist)`); continue; }
    if (!DEFAULT_TIERS.includes(tier)) { problems.push(`${rel}: \`tier: ${tier}\` is not economy or specialist`); continue; }
    const expected = map[tier];
    const mi = keyLine(lines, end, 'model');
    const current = mi < 0 ? '' : lines[mi].slice('model:'.length).trim();
    if (current === expected) continue;
    if (!write) {
      problems.push(mi < 0
        ? `${rel}: \`model:\` missing; tier ${tier} maps to ${expected} (run --write)`
        : `${rel}: \`model: ${current}\` disagrees with tier ${tier}, which maps to ${expected} (run --write)`);
      continue;
    }
    const next = [...lines];
    if (mi < 0) next.splice(ti + 1, 0, `model: ${expected}`);
    else next[mi] = `model: ${expected}`;
    writeFileSync(join(dir, f), next.join('\n'));
    changed.push(rel);
  }
  return { problems, changed };
}

const USAGE = 'usage: node scripts/agent-models.mjs [--check | --write] [--root <dir>]';

/** Parses the CLI flags; returns { write, root } or { error } for usage errors (exit 2). */
export function parseArgs(args, defaultRoot = DEFAULT_ROOT) {
  let check = false;
  let write = false;
  let root = defaultRoot;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--check') check = true;
    else if (a === '--write') write = true;
    else if (a === '--root') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) return { error: '--root needs a directory' };
      root = resolve(args[++i]);
    } else return { error: `unknown argument "${a}"` };
  }
  if (check && write) return { error: '--check and --write cannot be combined' };
  return { write, root };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(`${parsed.error}\n${USAGE}`);
    process.exit(2);
  }
  let result;
  try {
    result = syncAgentModels(parsed.root, { write: parsed.write });
  } catch (e) {
    console.error(`agent-models: cannot read ${parsed.root}: ${e.message}\n${USAGE}`);
    process.exit(2);
  }
  for (const c of result.changed) console.log(`updated ${c}`);
  for (const p of result.problems) console.error(p);
  if (result.problems.length) process.exit(1);
  console.log(parsed.write ? `agent models in step (${result.changed.length} updated)` : 'agent models in step with tiers');
}
