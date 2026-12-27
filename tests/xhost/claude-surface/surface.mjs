// What Claude Code loads from this plugin, reduced to a comparable snapshot: the plugin manifest keys and workflow
// paths, every hooks.json entry, agent frontmatter, skill names and descriptions, and the SHA-256 of AGENTS.md.
// The cross-host work (DCT-XHOST) must leave this surface unchanged; tests/xhost/claude-surface compares it to
// surface.golden.json. Regenerate the golden on purpose with `node tests/xhost/claude-surface/surface.mjs --write`.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter } from '../../../scripts/hosts/lib/frontmatter.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, '../../..');
export const GOLDEN = join(HERE, 'surface.golden.json');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const sorted = (names) => [...names].sort();

/** The plugin manifest surface: top-level keys, name, workflow paths and the userConfig options. */
function pluginSurface(root) {
  const plugin = JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8'));
  const userConfig = Object.fromEntries(Object.entries(plugin.userConfig ?? {}).map(([key, opt]) => [
    key, { type: opt.type, title: opt.title, default: opt.default, ...(opt.min === undefined ? {} : { min: opt.min }) },
  ]));
  return { name: plugin.name, keys: Object.keys(plugin).sort(), workflows: plugin.workflows ?? [], userConfig };
}

/** Every hooks.json entry in file order: event, matcher, and each command with its args, timeout and, when set, onFailure. */
function hooksSurface(root) {
  const { hooks } = JSON.parse(readFileSync(join(root, 'hooks/hooks.json'), 'utf8'));
  const entries = [];
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of groups) {
      entries.push({
        event,
        matcher: group.matcher ?? null,
        commands: group.hooks.map((h) => ({
          type: h.type, command: h.command, args: h.args ?? [], timeout: h.timeout ?? null,
          ...(h.onFailure === undefined ? {} : { onFailure: h.onFailure }),
        })),
      });
    }
  }
  return entries;
}

/** Agent frontmatter: the key list in file order plus the values that Claude reads. */
function agentsSurface(root) {
  const out = {};
  for (const file of sorted(readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md')))) {
    const pairs = parseFrontmatter(readFileSync(join(root, 'agents', file), 'utf8'));
    const values = Object.fromEntries(pairs);
    out[file.replace(/\.md$/, '')] = { keys: pairs.map(([k]) => k), name: values.name, description: values.description, tier: values.tier, model: values.model };
  }
  return out;
}

/** Skill name to description, from each skills/<dir>/SKILL.md frontmatter. */
function skillsSurface(root) {
  const out = {};
  for (const dir of sorted(readdirSync(join(root, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name))) {
    const values = Object.fromEntries(parseFrontmatter(readFileSync(join(root, 'skills', dir, 'SKILL.md'), 'utf8')));
    out[dir] = { name: values.name, description: values.description };
  }
  return out;
}

/** The whole Claude-visible surface of a checkout rooted at `root`. */
export function computeSurface(root = DEFAULT_ROOT) {
  return {
    plugin: pluginSurface(root),
    hooks: hooksSurface(root),
    agents: agentsSurface(root),
    skills: skillsSurface(root),
    agentsMdSha256: sha256(readFileSync(join(root, 'AGENTS.md'))),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes('--write')) {
  writeFileSync(GOLDEN, `${JSON.stringify(computeSurface(), null, 2)}\n`);
  process.stdout.write(`wrote ${GOLDEN}\n`);
}
