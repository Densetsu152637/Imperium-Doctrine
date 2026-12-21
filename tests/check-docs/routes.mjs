// Startup routes: what each trigger of the always-loaded files routes to. Every index row is keyed by its file and
// normalised trigger text and records the routes of its Load cells (link targets with anchors, doctrine skills with
// the sections named after them); every other paragraph or bullet is keyed by its file and first words. The snapshot
// in tests/startup-routes.json must match exactly, so dropping a row, retargeting it, or narrowing or rewording its
// trigger fails until the snapshot is regenerated and the diff reviewed:
//   UPDATE_ROUTES=1 node --test tests/check-docs/routes.mjs
// Commit the regenerated snapshot with the change, and record reworded triggers in tests/startup-routes-mapping.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripCode } from '../../scripts/check-docs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SNAPSHOT = join(ROOT, 'tests/startup-routes.json');
// The always-loaded files.
export const FILES = ['CLAUDE.md', 'IMPERIUM.md', 'AGENTS.md', 'workflows/AGENTS.leaf.md', 'workflows/AGENTS.root.md'];
const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
const SKILL = /doctrine:([a-z0-9]+(?:-[a-z0-9]+)*)`?(?: \(([^)]*)\))?/g;
const readRepo = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

/** Routes of a text: `path#anchor` for links (`${CLAUDE_PLUGIN_ROOT}` is the repository root) and
 *  `doctrine:<skill>#<section>` (or bare `doctrine:<skill>`) for skill mentions. */
export function routesOf(file, text) {
  const out = new Set();
  const plain = stripCode(text).join('\n');
  for (const m of plain.matchAll(LINK)) {
    const [p, anchor] = m[1].replace('${CLAUDE_PLUGIN_ROOT}/', '/').split('#');
    if (/^[a-z]+:/i.test(p)) continue;
    const rel = p === '' ? file : p.startsWith('/') ? p.slice(1) : posix.normalize(posix.join(posix.dirname(file), p));
    out.add(anchor ? `${rel}#${anchor}` : rel);
  }
  for (const m of text.matchAll(SKILL)) {
    const sections = (m[2] ?? '').split(/[;,]/).map((s) => s.trim()).filter((s) => s && !s.includes('['));
    if (!sections.length) out.add(`doctrine:${m[1]}`);
    for (const s of sections) out.add(`doctrine:${m[1]}#${s.toLowerCase()}`);
  }
  return [...out].sort();
}

/** Trigger or prose key: link and code markup removed, lowercased, whitespace collapsed. */
export const normalise = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** One entry per index row (`row`) and per other paragraph or bullet with routes (`prose`), in file order. */
export function startupRoutes(read = readRepo) {
  const entries = [];
  for (const file of FILES) {
    const units = [];
    let cur = null;
    const flush = () => { if (cur) units.push(cur); cur = null; };
    for (const line of read(file).split('\n')) {
      if (/^\s*\|/.test(line)) {
        flush();
        if (/^\s*\|[\s:|-]+\|?\s*$/.test(line)) continue;
        const cells = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
        if (cells[0] === 'Trigger') continue;
        units.push({ kind: 'row', key: normalise(cells[0]), text: cells.slice(1).join(' | ') });
      } else if (!line.trim() || /^#/.test(line)) flush();
      else if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line) || !cur) { flush(); cur = { kind: 'prose', key: null, text: line }; }
      else cur.text += ` ${line}`;
    }
    flush();
    const seen = new Map();
    for (const u of units) {
      const routes = routesOf(file, u.text);
      if (u.kind === 'prose') {
        if (!routes.length) continue;
        u.key = normalise(u.text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/<a [^>]*><\/a>/g, '')).split(' ').slice(0, 6).join(' ');
      }
      const id = `${file} ${u.kind}: ${u.key}`;
      const n = (seen.get(id) ?? 0) + 1;
      seen.set(id, n);
      entries.push({ file, kind: u.kind, key: n > 1 ? `${u.key} (#${n})` : u.key, routes });
    }
  }
  return entries;
}

/** Differences between a snapshot and the current entries, as readable lines; empty when equal. */
export function compareRoutes(want, now) {
  const id = (e) => `${e.file} ${e.kind} "${e.key}"`;
  const a = new Map(want.map((e) => [id(e), e.routes.join(', ')]));
  const b = new Map(now.map((e) => [id(e), e.routes.join(', ')]));
  const out = [];
  for (const [k, v] of a) {
    if (!b.has(k)) out.push(`missing: ${k} -> ${v}`);
    else if (b.get(k) !== v) out.push(`retargeted: ${k}: ${v} -> ${b.get(k)}`);
  }
  for (const [k, v] of b) if (!a.has(k)) out.push(`new or reworded: ${k} -> ${v}`);
  return out;
}

test('startup routes: every trigger keeps its routes (regenerate with UPDATE_ROUTES=1 after a reviewed change)', () => {
  const now = startupRoutes();
  if (process.env.UPDATE_ROUTES) writeFileSync(SNAPSHOT, `${JSON.stringify(now, null, 2)}\n`);
  const diff = compareRoutes(JSON.parse(readFileSync(SNAPSHOT, 'utf8')), now);
  assert.deepEqual(diff, [], `startup routes changed:\n${diff.join('\n')}`);
});

test('startup routes: links resolve and skill sections are collected', () => {
  const r = routesOf('workflows/AGENTS.leaf.md', 'See [a](../guides/x.md#y), [self](#z), [root](AGENTS.root.md) and skill `doctrine:coding` (Apply these rules; writing) or `doctrine:git-usage`.');
  assert.deepEqual(r, ['doctrine:coding#apply these rules', 'doctrine:coding#writing', 'doctrine:git-usage', 'guides/x.md#y', 'workflows/AGENTS.leaf.md#z', 'workflows/AGENTS.root.md']);
});

// Each mutation must be detected, including drops of rows whose targets also appear elsewhere.
const MUTATIONS = {
  'drop root Feature PRs row': ['workflows/AGENTS.root.md', (t) => t.replace(/^\| Feature PRs.*\n/m, '')],
  'drop root Delegating row': ['workflows/AGENTS.root.md', (t) => t.replace(/^\| Delegating.*\n/m, '')],
  'drop leaf Running checks row': ['workflows/AGENTS.leaf.md', (t) => t.replace(/^\| Running checks.*\n/m, '')],
  'drop leaf Stalls row': ['workflows/AGENTS.leaf.md', (t) => t.replace(/^\| Stalls.*\n/m, '')],
  'swap leaf containers and configuration targets': ['workflows/AGENTS.leaf.md', (t) => t.replace('`doctrine:containers`', 'TMP').replace('`doctrine:environment-configuration`', '`doctrine:containers`').replace('TMP', '`doctrine:environment-configuration`')],
  'narrow leaf coding trigger': ['workflows/AGENTS.leaf.md', (t) => t.replace('Changing or reviewing code, new functions or modules', 'Renaming variables')],
  'drop leaf debugging row': ['workflows/AGENTS.leaf.md', (t) => t.replace(/^\| Incorrect behavior.*\n/m, '')],
  'unlink root process cleanup': ['workflows/AGENTS.root.md', (t) => t.replace(/\[process cleanup\]\([^)]*\)/, 'process cleanup')],
  'drop root Shared owners line': ['workflows/AGENTS.root.md', (t) => t.replace(/^Shared owners:.*\n/m, '')],
};
for (const [name, [file, mutate]] of Object.entries(MUTATIONS)) {
  test(`startup routes: detects mutation "${name}"`, () => {
    const before = readRepo(file);
    const after = mutate(before);
    assert.notEqual(after, before, 'mutation must apply to the current text');
    const diff = compareRoutes(startupRoutes(), startupRoutes((f) => (f === file ? after : readRepo(f))));
    assert.ok(diff.length > 0, `mutation "${name}" was not detected`);
  });
}
