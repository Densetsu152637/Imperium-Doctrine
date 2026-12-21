// Host-token scan of the core prose (DCT-XHOST/XH3): profiles, skills, guides, templates, learning notes and
// workflows, minus files that declare a host lane. Tokens come from the host registry.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostTokens, loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

export const SCAN_DIRS = ['guides', 'learning', 'profiles', 'skills', 'templates', 'workflows'];
export const ROOT_TOKEN = '${CLAUDE_PLUGIN_ROOT}';
const LANE_RE = /^Role: (?:root|leaf|shared)\. Lane: (claude|imperium|codex|antigravity)\./m;

function* walk(root, dir) {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) yield* walk(root, rel);
    else if (e.name.endsWith('.md')) yield rel;
  }
}

/** Every core Markdown file path (repo-relative), sorted. */
export function coreFiles(root) {
  const out = [];
  for (const d of SCAN_DIRS) out.push(...walk(root, d));
  return out.sort().filter((f) => !LANE_RE.test(readFileSync(join(root, f), 'utf8').split('\n').slice(0, 30).join('\n')));
}

/** Map of "file\0token" to hit count for the registry tokens other than the plugin root token. */
export function tokenHits(root) {
  const tokens = hostTokens(loadRegistry(root).hosts).filter((t) => t.text !== ROOT_TOKEN);
  const hits = new Map();
  for (const f of coreFiles(root)) {
    const text = readFileSync(join(root, f), 'utf8');
    for (const t of tokens) {
      const hay = t.ignoreCase ? text.toLowerCase() : text;
      const needle = t.ignoreCase ? t.text.toLowerCase() : t.text;
      const n = hay.split(needle).length - 1;
      if (n) hits.set(`${f}\0${t.text}`, n);
    }
  }
  return hits;
}

/** Uses of the plugin root token that are not `${CLAUDE_PLUGIN_ROOT}/<relative path>` and so cannot be rewritten. */
export function unrewritableRoots(root) {
  const bad = [];
  for (const f of coreFiles(root)) {
    const text = readFileSync(join(root, f), 'utf8');
    for (const [i, line] of text.split('\n').entries()) {
      let from = 0;
      for (let at = line.indexOf(ROOT_TOKEN, from); at >= 0; at = line.indexOf(ROOT_TOKEN, from)) {
        from = at + ROOT_TOKEN.length;
        if (!/^\/[\w.-]/.test(line.slice(from))) bad.push(`${f}:${i + 1}`);
      }
    }
  }
  return bad;
}
