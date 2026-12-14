// Startup routes: every owner the always-loaded files route to (link targets with their anchors, and doctrine
// skills with the sections named after them). A trigger may be reworded or moved between startup files, but no
// route may disappear silently: the set must equal tests/startup-routes.json. After a deliberate route change,
// regenerate with `UPDATE_ROUTES=1 node --test tests/check-docs/routes.mjs` and commit the diff with the change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripCode } from '../../scripts/check-docs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SNAPSHOT = join(ROOT, 'tests/startup-routes.json');
// Always-loaded text per role. Links between these files are not owner routes.
export const GROUPS = {
  leaf: ['CLAUDE.md', 'AGENTS.md', 'workflows/AGENTS.leaf.md'],
  root: ['CLAUDE.md', 'AGENTS.md', 'workflows/AGENTS.root.md'],
};
const STARTUP = new Set(Object.values(GROUPS).flat());
const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
const SKILL = /doctrine:([a-z0-9]+(?:-[a-z0-9]+)*)`?(?: \(([^)]*)\))?/g;

/** Routes of one file's text: `path#anchor` for links (`${CLAUDE_PLUGIN_ROOT}` is the repository root) and
 *  `doctrine:<skill>#<section>` (or bare `doctrine:<skill>`) for skill mentions. */
export function routesOf(file, text) {
  const out = new Set();
  const plain = stripCode(text).join('\n');
  for (const m of plain.matchAll(LINK)) {
    const [p, anchor] = m[1].replace('${CLAUDE_PLUGIN_ROOT}/', '/').split('#');
    if (/^[a-z]+:/i.test(p)) continue;
    const rel = p === '' ? file : p.startsWith('/') ? p.slice(1) : posix.normalize(posix.join(posix.dirname(file), p));
    if (STARTUP.has(rel)) continue;
    out.add(anchor ? `${rel}#${anchor}` : rel);
  }
  for (const m of text.matchAll(SKILL)) {
    const sections = (m[2] ?? '').split(/[;,]/).map((s) => s.trim()).filter((s) => s && !s.includes('['));
    if (!sections.length) out.add(`doctrine:${m[1]}`);
    for (const s of sections) out.add(`doctrine:${m[1]}#${s.toLowerCase()}`);
  }
  return out;
}

export function startupRoutes(read = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n')) {
  const res = {};
  for (const [role, files] of Object.entries(GROUPS)) {
    const all = new Set();
    for (const f of files) for (const r of routesOf(f, read(f))) all.add(r);
    res[role] = [...all].sort();
  }
  return res;
}

test('startup routes: no owner route of the always-loaded files is dropped or added silently', () => {
  const now = startupRoutes();
  if (process.env.UPDATE_ROUTES) writeFileSync(SNAPSHOT, `${JSON.stringify(now, null, 2)}\n`);
  const want = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  for (const role of Object.keys(GROUPS)) {
    const missing = want[role].filter((r) => !now[role].includes(r));
    const added = now[role].filter((r) => !want[role].includes(r));
    assert.deepEqual({ missing, added }, { missing: [], added: [] }, `${role} startup routes changed; see tests/check-docs/routes.mjs`);
  }
});

test('startup routes: links resolve and skill sections are collected', () => {
  const r = routesOf('workflows/AGENTS.leaf.md', 'See [a](../guides/x.md#y), [self](#z), [root](AGENTS.root.md) and skill `doctrine:coding` (Apply these rules; writing) or `doctrine:git-usage`.');
  assert.deepEqual([...r].sort(), ['doctrine:coding#apply these rules', 'doctrine:coding#writing', 'doctrine:git-usage', 'guides/x.md#y']);
});
