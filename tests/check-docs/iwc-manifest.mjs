// Run with node --test tests/check-docs.
// Lint of imperium-workflow.toml: what this pack declares for IWC 1.2, and that an IWC 1.1 Imperium build still loads
// it. The 1.1 rules below are a fixture of that build's loader, so no build runs here:
//   1. the manifest must be valid TOML;
//   2. it reads `name`, `entry` and `skills_prefix` (strings) and `roles` (a table of string lists), and ignores every
//      other key and table, `iwc` and `[hosts]` among them;
//   3. the entry file (default AGENTS.md) must exist.
// It then serves the entry, the pack's CLAUDE.md and the role files.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../../scripts/check-docs/config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const manifestText = readFileSync(join(root, 'imperium-workflow.toml'), 'utf8');

const HEADER = /^\[([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)\]$/;
const PAIR = /^([A-Za-z0-9_-]+|"[^"\\]*")\s*=\s*(.+)$/;
const STRING = /^"[^"\\]*"$/;
const LIST = /^\[\s*(?:"[^"\\]*"(?:\s*,\s*"[^"\\]*")*\s*,?)?\s*\]$/;

/**
 * Parses the TOML subset the manifest uses: tables, and keys holding a plain string or a one-line list of them.
 * Anything else, a repeated key or a repeated table is an error.
 * @returns {{ ok: true, tables: Map<string, Map<string, string | string[]>> } | { ok: false, error: string }}
 */
function parseManifest(text) {
  const tables = new Map([['', new Map()]]);
  let table = tables.get('');
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    const fail = (why) => ({ ok: false, error: `line ${i + 1}: ${why}` });
    if (!line || line.startsWith('#')) continue;
    const header = HEADER.exec(line);
    if (header) {
      if (tables.has(header[1]) || tables.get('').has(header[1])) return fail(`repeated table [${header[1]}]`);
      table = new Map();
      tables.set(header[1], table);
      continue;
    }
    const pair = PAIR.exec(line);
    if (!pair) return fail('not a table header or a key');
    const key = pair[1].replace(/^"|"$/g, '');
    if (table.has(key)) return fail(`repeated key ${key}`);
    if (STRING.test(pair[2])) table.set(key, pair[2].slice(1, -1));
    else if (LIST.test(pair[2])) table.set(key, [...pair[2].matchAll(/"([^"\\]*)"/g)].map((m) => m[1]));
    else return fail(`value of ${key} is not a string or a list of strings`);
  }
  return { ok: true, tables };
}

/**
 * The IWC 1.1 load of a manifest text.
 * @returns {{ ok: true, serves: string[] } | { ok: false, error: string }}
 */
function loadAsIwc11(text, isFile) {
  const parsed = parseManifest(text);
  if (!parsed.ok) return parsed;
  const top = parsed.tables.get('');
  for (const key of ['name', 'entry', 'skills_prefix']) {
    if ((top.has(key) && typeof top.get(key) !== 'string') || parsed.tables.has(key)) return { ok: false, error: `${key} is not a string` };
  }
  const roles = parsed.tables.get('roles') ?? new Map();
  if (top.has('roles') || [...roles.values()].some((files) => !Array.isArray(files))) return { ok: false, error: 'roles is not a table of lists' };
  const entry = top.get('entry') ?? 'AGENTS.md';
  if (!isFile(entry)) return { ok: false, error: `no ${entry}` };
  const companion = entry !== 'CLAUDE.md' && isFile('CLAUDE.md') ? ['CLAUDE.md'] : [];
  return { ok: true, serves: [entry, ...companion, ...[...roles.values()].flat()] };
}

const inPack = (path) => existsSync(join(root, path));

test('an IWC 1.1 build loads this pack, and every file it serves exists', () => {
  const loaded = loadAsIwc11(manifestText, inPack);
  assert.equal(loaded.ok, true, loaded.error);
  assert.deepEqual(loaded.serves, ['AGENTS.md', 'CLAUDE.md', 'workflows/AGENTS.root.md', 'workflows/AGENTS.leaf.md']);
  assert.deepEqual(loaded.serves.filter((path) => !inPack(path)), []);
});

test('the 1.1 fixture ignores later keys and refuses what that loader refuses', () => {
  const load = (text) => loadAsIwc11(text, (path) => path === 'AGENTS.md');
  assert.equal(load('iwc = "9.9"\n[hosts]\nimperium = "MISSING.md"\n[later]\nkey = "x"\n').ok, true);
  for (const bad of ['name = ["a"]', 'entry = "MISSING.md"', 'roles = "leaf"', '[roles]\nleaf = "a.md"', '[entry]', 'iwc = 1.2', 'iwc = "1.1"\niwc = "1.2"', '[hosts]\n[hosts]', 'name = "a']) {
    assert.equal(load(`${bad}\n`).ok, false, bad);
  }
});

test('the manifest declares IWC 1.2, and its Imperium entry is the one rule 15 checks', () => {
  const { tables } = parseManifest(manifestText);
  assert.equal(tables.get('').get('iwc'), '1.2');
  assert.equal(tables.get('hosts')?.get('imperium'), CONFIG.lanes.floorEntry);
  assert.equal(CONFIG.lanes.floorMarkersActive, true);
  assert.ok(inPack(CONFIG.lanes.floorEntry));
  assert.match(readFileSync(join(root, CONFIG.lanes.floorEntry), 'utf8'), /<!-- floor: \S+#\S+ [0-9a-f]{8} -->/);
});
