#!/usr/bin/env node
// Docs checker for Imperium Doctrine. No dependencies. See --help.
//
// Per-file rules (scoped by --paths): links and anchors, Role lines, byte budgets, SKILL.md frontmatter.
// Repository rules (whole tree, skipped when --paths is given). In a plugin checkout (.claude-plugin/plugin.json)
// the doc-map, the rules baseline and the SessionStart script must exist; elsewhere a rule without its input is
// vacuous.
//   mapping       scripts/doc-map.json names every file under guides/, workflows/ and profiles/; `done` entries are
//                 validated; --release also fails on `planned` entries
//   descriptions  skill descriptions: a `Role: root` skill starts "Root only." and no other does; a new or edited
//                 description is at most 250 characters and a shared one starts "Use when"
//   roles         the leaf entrance (which must have its Leaf index section) and agent bodies name no `Role: root`
//                 skill outside a "Never" row and link no `Role: root` file; a skill with a `planned` doc-map entry
//                 on its SKILL.md is skipped by these checks and by the "Root only." pairing until it is done; every
//                 leaf-facing file (Role shared or leaf, or a file of a skill that is not Role root) links no
//                 `Role: root` file outside a "Never" row
//   agents        agents/*.md: name equals the file stem, kebab-case; one-line description of at most 200
//                 characters starting "Doctrine leaf:"; keys name, description, skills; body `Role: leaf.`
//   budgets       root and leaf startup Doctrine text, skill and agent description totals
//   rules         each normative sentence in tests/rules-baseline.json occurs, as a whole normalised sentence, as
//                 many times as the baseline lists it in the rule files reachable from CLAUDE.md and AGENTS.md
//                 (links, `@` imports, skill and agent names); rule files are the entrances, skill and agent
//                 bodies and any file with a Role line
//   evals         every skills/<name> has an evals/<name>-skill case or a row, with a reason, in the exemption table of
//                 evals/README.md; an exemption for an unknown or covered skill fails
//   privacy       learning/failure-catalog.md holds no email address, token-like secret or real home path; placeholder
//                 users (<user>, $USER, %USERNAME%, user), example domains and git@host: remotes pass; a line marked
//                 <!-- example-path --> is skipped
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---- Configuration ----------------------------------------------------
export const CONFIG = {
  entryFiles: ['AGENTS.md', 'CLAUDE.md', 'workflows/AGENTS.root.md', 'workflows/AGENTS.leaf.md'],
  entryBudgetBytes: 10000,
  // The root workflow is injected whole by the SessionStart loader (9,500-char cap minus its directive).
  fileBudgets: { 'workflows/AGENTS.root.md': 8800 },
  otherBudgetBytes: 16000,
  // Plan documents are transient (deleted at completion), so they have no byte budget.
  budgetExemptDirs: ['docs/plans'],
  skillMaxLines: 500,
  descriptionMax: 1536,
  descriptionWarn: 400,
  // Skill folders are exempt: SKILL.md uses frontmatter and supporting files load through it.
  roleDirs: ['workflows', 'guides', 'templates', 'profiles'],
  roleLine: /^Role: (root|leaf|shared)\. Load when: .+/,
  forbiddenSkillKeys: ['context', 'disable-model-invocation', 'allowed-tools'],
  excludeDirs: ['tests', 'node_modules', '.git'],
  optionalMissingPrefixes: ['local-paths/'],

  // Mapping of every guide, workflow and profile to its skill, agent, merge, stub or reference.
  docMap: 'scripts/doc-map.json',
  mappedDirs: ['guides', 'workflows', 'profiles'],
  mapKinds: ['skill', 'merge', 'agent', 'stub', 'reference', 'split', 'role-line'],
  mapStatuses: ['planned', 'done'],

  // Skill descriptions. New and edited descriptions: at most 250 characters, "Use when" (shared) or "Root only."
  // (Role: root). Descriptions unchanged since the rule was introduced are listed by hash and keep the older limits;
  // editing one ends its exemption.
  skillDescriptionMaxNew: 250,
  legacyDescriptions: {
    'ci-and-hardware': '77160aef951bcc75',
    'containers': 'af10cb43c53393f3',
    'git-publication': '7df79ba895c9ca40',
    'github-actions': '6e708881d676238b',
    'implementation-planning': '04f1c7ce6b1fa099',
    'media-analysis': 'eb827c34b15c41dc',
    'recovery': '6a5f5fcfd948cb05',
    'research': 'b3ac648f60a40c31',
    'review-gates': '23b4b9e70936e1a4',
    'worktrees': '682155af7f1f1914',
  },

  // Plugin agents (agents/*.md).
  agentsDir: 'agents',
  agentKeys: ['name', 'description', 'skills'],
  agentDescriptionMax: 200,
  agentDescriptionPrefix: 'Doctrine leaf:',

  // The leaf index, whose rows may name a root-only skill only in a "Never" Load cell.
  leafEntrance: 'workflows/AGENTS.leaf.md',
  leafIndexHeading: 'Leaf index',

  // Startup and listing budgets, in characters. Guards against growth, set just above the planned after-state.
  budgets: { rootStartup: 23700, leafStartup: 16500, skillDescriptionsTotal: 3600, agentDescriptionsTotal: 2000 },
  sessionStartHook: 'scripts/hooks/session-start.mjs',
  personalitiesDir: 'personalities',
  // Plugin data directory used for the measurement (the persona part names a path in it); a typical install path.
  budgetDataDir: 'C:/Users/user/.claude/plugins/data/doctrine-imperium-doctrine',
  // Plugin root as the hook output names it, so the measurement does not depend on the checkout path; a typical
  // plugin-cache install path (72 characters).
  budgetRootDir: 'C:/Users/username/.claude/plugins/cache/imperium-doctrine/doctrine/0.5.3',
  resultTemplate: 'templates/subagent-result.md',
  resultCompactHeading: 'Compact schema',

  // Rules reachability.
  rulesBaseline: 'tests/rules-baseline.json',
  ruleEntrances: ['CLAUDE.md', 'AGENTS.md'],
  normative: /\b(never|must|only|always|do not)\b/i,

  // Eval coverage: a skill is covered by evals/<name>-skill/prompt.md or exempted in this README section.
  evalsReadme: 'evals/README.md',
  evalsExemptHeading: 'Skill coverage exemptions',
  // Privacy scan of committed learning.
  privacyFiles: ['learning/failure-catalog.md', 'learning/failure-catalog-ci.md'],
  privacyMarker: '<!-- example-path -->',
};

// ---- Helpers ----------------------------------------------------------
const toPosix = (p) => p.split(sep).join('/');
const PLUGIN_ROOT_PREFIX = '${CLAUDE_PLUGIN_ROOT}/';
const LINK_RE = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

function listFiles(root) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
    if (resolve(top) === resolve(root)) {
      return execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 1 << 28 })
        .toString().split('\0').filter(Boolean).filter((f) => existsSync(join(root, f)));
    }
  } catch { /* not a git checkout: walk */ }
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else out.push(toPosix(relative(root, full)));
    }
  };
  walk(root);
  return out;
}

function globToRegex(g) {
  let s = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') { s += '.*'; i++; if (g[i + 1] === '/') i++; } else s += '[^/]*';
    } else if (c === '?') s += '[^/]';
    else s += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${s}$`);
}

function makeScope(patterns, root) {
  if (!patterns.length) return () => true;
  const matchers = patterns.map((raw) => {
    let p = toPosix(raw).replace(/^\.\//, '').replace(/\/+$/, '');
    try { if (statSync(join(root, p)).isDirectory()) p += '/**'; } catch { /* glob or file */ }
    return globToRegex(p);
  });
  return (f) => matchers.some((m) => m.test(f));
}

/** Blank fenced code blocks and inline code, preserving line structure. */
export function stripCode(text) {
  const lines = text.split('\n');
  let fence = null;
  const out = lines.map((line) => {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && /^\s*$/.test(line.slice(m[0].length))) fence = null;
      return '';
    }
    if (m) { fence = m[1]; return ''; }
    return line.replace(/(`+)[^`\n]*?\1/g, (s) => ' '.repeat(s.length));
  });
  return out;
}

export function slugify(heading) {
  let t = heading
    .replace(/<[^>]+>/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*~]/g, '')
    .replace(/(^|[^\w])_+|_+($|[^\w])/g, '$1$2')
    .trim().toLowerCase();
  t = t.replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '').replace(/ /g, '-');
  return t;
}

export function collectAnchors(text) {
  const anchors = new Set();
  const counts = new Map();
  const lines = stripCode(text);
  for (const line of lines) {
    const h = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+\s*)?$/.exec(line);
    if (h) {
      const base = slugify(h[1]);
      const n = counts.get(base) ?? 0;
      counts.set(base, n + 1);
      anchors.add(n === 0 ? base : `${base}-${n}`);
    }
    for (const a of line.matchAll(/<a\s+[^>]*?(?:id|name)\s*=\s*["']([^"']+)["']/gi)) anchors.add(a[1]);
  }
  return anchors;
}

export function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end < 0) return null;
  const data = {};
  let key = null;
  for (let i = 1; i < end; i++) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
    if (m && !/^\s/.test(lines[i])) {
      key = m[1];
      let v = m[2].trim();
      if (/^[>|][+-]?$/.test(v)) v = '';
      data[key] = v;
    } else if (key && /^\s+\S/.test(lines[i])) {
      data[key] = `${data[key]} ${lines[i].trim()}`.trim();
    }
  }
  for (const k of Object.keys(data)) {
    const v = data[k];
    if (/^"(.*)"$/s.test(v) || /^'(.*)'$/s.test(v)) data[k] = v.slice(1, -1);
  }
  return data;
}

/** Text after the frontmatter (the whole text when there is none). */
function body(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return text;
  const end = lines.indexOf('---', 1);
  return end < 0 ? text : lines.slice(end + 1).join('\n');
}

/** The first `Role:` line's role among the first lines of the body, or null. */
export function roleOf(text) {
  const lines = body(text).split('\n').slice(0, 30);
  for (const l of lines) {
    const m = /^Role: (root|leaf|shared)\b/.exec(l);
    if (m) return m[1];
  }
  return null;
}

/** Short stable hash of a skill description, for the legacy-description list. */
export function descriptionHash(d) {
  return createHash('sha256').update(String(d)).digest('hex').slice(0, 16);
}

/** The text of a `## heading` section (to the next heading of the same or higher level), or null. */
function section(text, heading) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^(#{1,6})\\s+${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`).test(l));
  if (start < 0) return null;
  const level = /^#+/.exec(lines[start])[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const h = /^(#{1,6})\s/.exec(lines[i]);
    if (h && h[1].length <= level) { end = i; break; }
  }
  return { start, lines: lines.slice(start, end) };
}

/** Repository-relative path a link in file f points to (anchor dropped), or null for external or escaping links. */
function linkRel(root, f, raw) {
  const r = String(raw).replace(/^<|>$/g, '');
  if (!r || /^[a-z][a-z0-9+.-]*:/i.test(r) || r.startsWith('//')) return null;
  let t = r;
  let fromRoot = false;
  if (t.startsWith(PLUGIN_ROOT_PREFIX)) { t = t.slice(PLUGIN_ROOT_PREFIX.length); fromRoot = true; } else if (t.startsWith('/')) return null;
  let p = t.split('#')[0].split('?')[0];
  try { p = decodeURIComponent(p); } catch { /* keep */ }
  if (p === '') return f;
  const rel = toPosix(relative(root, resolve(root, fromRoot ? '.' : dirname(f), p)));
  return rel.startsWith('..') ? null : rel;
}

/** Markdown units a rule can live in: paragraphs, list items and table cells (headings and code dropped). */
export function ruleUnits(text) {
  const lines = body(text.replace(/\r\n/g, '\n')).split('\n');
  const units = [];
  let cur = null;
  let fence = null;
  const flush = () => { if (cur !== null && cur.trim()) units.push(cur); cur = null; };
  for (const line of lines) {
    const fm = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) { if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null; continue; }
    if (fm) { flush(); fence = fm[1]; continue; }
    if (!line.trim() || /^ {0,3}#{1,6}\s/.test(line)) { flush(); continue; }
    if (/^\s*\|/.test(line)) {
      flush();
      if (/^\s*\|[\s:|-]+\|?\s*$/.test(line)) continue;
      for (const c of line.trim().replace(/^\||\|$/g, '').split('|')) if (c.trim()) units.push(c);
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+/.exec(line);
    if (item) { flush(); cur = line.slice(item[0].length); continue; }
    cur = cur === null ? line : `${cur} ${line}`;
  }
  flush();
  return units.map(normalizeRule).filter(Boolean);
}

/** Whitespace, link targets, inline-code ticks, bold markers and HTML anchors do not change a rule. */
export function normalizeRule(s) {
  return String(s)
    .replace(/<a\s[^>]*>\s*<\/a>/gi, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`/g, '')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normative sentences of a file, every occurrence in order: sentences of its units containing never, must, only,
 *  always or do not. */
export function normativeSentences(text) {
  const out = [];
  for (const u of ruleUnits(text)) {
    for (const s of u.split(/(?<=[.!?])\s+(?=[A-Z(["'])/)) {
      const t = s.trim();
      if (t && CONFIG.normative.test(t)) out.push(t);
    }
  }
  return out;
}

/** Files that hold rules: reachable entrances, skill bodies, agent bodies and any reachable file with a Role line. */
function ruleFiles(reach, read) {
  return [...reach].filter((f) => f.endsWith('.md') && (CONFIG.ruleEntrances.includes(f)
    || /^skills\/[^/]+\/SKILL\.md$/.test(f)
    || new RegExp(`^${CONFIG.agentsDir}/[^/]+\\.md$`).test(f)
    || roleOf(read(f)) !== null)).sort();
}

/** Target of a mapping entry: `doctrine:<name>[/<supporting file>][#<section heading>]`. */
function parseTarget(t) {
  const m = /^doctrine:([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/([^#]+))?(?:#(.+))?$/.exec(String(t ?? ''));
  return m ? { name: m[1], file: m[2] ?? null, section: m[3] ?? null } : null;
}

// ---- Main -------------------------------------------------------------
export async function check({ root, paths = [], release = false }) {
  const problems = [];
  const add = (level, file, line, msg) => problems.push({ level, file, line, msg });
  const inScope = makeScope(paths, root);
  const files = listFiles(root).map(toPosix);
  const excluded = (f) => CONFIG.excludeDirs.some((d) => f === d || f.startsWith(`${d}/`));
  const mdFiles = files.filter((f) => f.endsWith('.md') && !excluded(f));
  const fileSet = new Set(files);
  const dirSet = new Set();
  for (const f of files) { let d = dirname(f); while (d !== '.' && !dirSet.has(d)) { dirSet.add(d); d = dirname(d); } }
  const anchorCache = new Map();
  const textCache = new Map();
  const read = (f) => { if (!textCache.has(f)) textCache.set(f, readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n')); return textCache.get(f); };
  const anchorsOf = (f) => { if (!anchorCache.has(f)) anchorCache.set(f, collectAnchors(read(f))); return anchorCache.get(f); };

  for (const f of mdFiles) {
    if (!inScope(f)) continue;
    const text = read(f);
    const bytes = statSync(join(root, f)).size;
    const isSkill = /^skills\/[^/]+\/SKILL\.md$/.test(f);
    const lineCount = text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;

    // 3. budgets
    if (isSkill) {
      if (lineCount > CONFIG.skillMaxLines) add('error', f, 1, `SKILL.md has ${lineCount} lines (max ${CONFIG.skillMaxLines})`);
    } else if (!CONFIG.budgetExemptDirs.some((d) => f.startsWith(`${d}/`))) {
      const max = CONFIG.fileBudgets[f] ?? (CONFIG.entryFiles.includes(f) ? CONFIG.entryBudgetBytes : CONFIG.otherBudgetBytes);
      if (bytes > max) add('error', f, 1, `file is ${bytes} bytes (budget ${max})`);
    }

    // 2. Role line
    const top = f.split('/')[0];
    if (!isSkill && CONFIG.roleDirs.includes(top) && f.includes('/')) {
      const ls = text.split('\n');
      if (!/^# \S/.test(ls[0] ?? '')) add('error', f, 1, 'line 1 must be an H1');
      if (!CONFIG.roleLine.test(ls[2] ?? '')) add('error', f, 3, 'line 3 must match "Role: (root|leaf|shared). Load when: <text>"');
    }

    // 4. SKILL.md frontmatter
    if (isSkill) {
      const folder = f.split('/')[1];
      const fm = parseFrontmatter(text);
      if (!fm) add('error', f, 1, 'missing YAML frontmatter');
      else {
        if (!fm.name) add('error', f, 1, 'frontmatter `name` missing');
        else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name)) add('error', f, 1, `skill name "${fm.name}" is not kebab-case`);
        else if (fm.name !== folder) add('error', f, 1, `skill name "${fm.name}" does not equal folder "${folder}"`);
        if (!fm.description) add('error', f, 1, 'frontmatter `description` missing or empty');
        else if (fm.description.length > CONFIG.descriptionMax) add('error', f, 1, `description is ${fm.description.length} chars (max ${CONFIG.descriptionMax})`);
        else if (fm.description.length > CONFIG.descriptionWarn) add('warning', f, 1, `description is ${fm.description.length} chars (above ${CONFIG.descriptionWarn})`);
        for (const k of CONFIG.forbiddenSkillKeys) if (k in fm) add('error', f, 1, `frontmatter key \`${k}\` is not allowed`);
        // Plain YAML scalars may not contain ': ' or ' #'; such values must be quoted.
        const raw = text.split(/\r?\n/);
        for (let i = 1; i < raw.length && raw[i] !== '---'; i++) {
          const m = /^([A-Za-z0-9_-]+):\s+(.*)$/.exec(raw[i]);
          if (m && !/^["'>|]/.test(m[2]) && /: | #/.test(m[2])) add('error', f, i + 1, `frontmatter \`${m[1]}\` contains ': ' or ' #'; quote the value`);
        }
      }
    }

    // 1. links
    const lines = stripCode(text);
    const refs = [];
    lines.forEach((line, i) => {
      for (const m of line.matchAll(LINK_RE)) refs.push([i + 1, m[1].replace(/^<|>$/g, '')]);
      const d = /^ {0,3}\[[^\]]+\]:\s*(\S+)/.exec(line);
      if (d) refs.push([i + 1, d[1].replace(/^<|>$/g, '')]);
    });
    for (const [ln, raw] of refs) {
      if (!raw) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) continue; // http(s), mailto, D:/ etc.
      let target = raw;
      if (target.startsWith(PLUGIN_ROOT_PREFIX)) target = target.slice(PLUGIN_ROOT_PREFIX.length);
      else if (target.startsWith('/')) continue;
      const hashAt = target.indexOf('#');
      let pathPart = hashAt >= 0 ? target.slice(0, hashAt) : target;
      const anchor = hashAt >= 0 ? target.slice(hashAt + 1) : '';
      pathPart = pathPart.split('?')[0];
      try { pathPart = decodeURIComponent(pathPart); } catch { /* keep */ }
      const rel = pathPart === '' ? f : toPosix(raw.startsWith(PLUGIN_ROOT_PREFIX) ? relative(root, resolve(root, pathPart)) : relative(root, resolve(root, dirname(f), pathPart)));
      if (rel.startsWith('..')) { add('error', f, ln, `link "${raw}" escapes the repository`); continue; }
      const relClean = rel.replace(/\/$/, '') || '.';
      const isFile = fileSet.has(relClean) || (existsSync(join(root, relClean)) && statSync(join(root, relClean)).isFile());
      const isDir = relClean === '.' || dirSet.has(relClean) || (existsSync(join(root, relClean)) && statSync(join(root, relClean)).isDirectory());
      if (!isFile && !isDir) {
        const optional = CONFIG.optionalMissingPrefixes.some((p) => relClean === p.replace(/\/$/, '') || relClean.startsWith(p));
        add(optional ? 'warning' : 'error', f, ln, `${optional ? 'optional ' : ''}link target not found: ${raw}`);
        continue;
      }
      if (anchor && isFile && relClean.endsWith('.md')) {
        let a = anchor;
        try { a = decodeURIComponent(a); } catch { /* keep */ }
        if (!anchorsOf(relClean).has(a) && !anchorsOf(relClean).has(a.toLowerCase())) add('error', f, ln, `anchor not found: ${raw}`);
      }
    }
  }

  // 5. plugin manifests
  for (const m of ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
    if (!existsSync(join(root, m))) continue;
    if (!inScope(m) && paths.length) continue;
    try {
      const j = JSON.parse(readFileSync(join(root, m), 'utf8'));
      if (typeof j.name !== 'string' || !j.name) add('error', m, 1, 'manifest has no `name`');
    } catch (e) { add('error', m, 1, `invalid JSON: ${e.message}`); }
  }

  // Repository rules run on the whole tree only.
  if (!paths.length) await checkRepository({ root, files, fileSet, read, anchorsOf, add, release });
  return problems;
}

async function checkRepository({ root, files, fileSet, read, anchorsOf, add, release }) {
  // Tracked files, plus files not yet added (a new doc-map or baseline is checked before its commit).
  const has = (f) => fileSet.has(f) || (existsSync(join(root, f)) && statSync(join(root, f)).isFile());

  // A plugin checkout must carry the inputs of the mapping, rules and root budget rules, so none turns off silently.
  if (has('.claude-plugin/plugin.json')) {
    for (const f of [CONFIG.docMap, CONFIG.rulesBaseline, CONFIG.sessionStartHook, CONFIG.evalsReadme]) {
      if (!has(f)) add('error', f, 1, 'missing: a plugin checkout needs this file for the docs checker\'s repository rules');
    }
  }

  // ---- Skills and roles ----
  const skills = new Map();
  for (const f of files) {
    const m = /^skills\/([^/]+)\/SKILL\.md$/.exec(f);
    if (!m) continue;
    const text = read(f);
    const fm = parseFrontmatter(text) ?? {};
    skills.set(fm.name || m[1], { name: fm.name || m[1], file: f, role: roleOf(text), description: fm.description || '' });
  }
  const roleCache = new Map();
  const fileRole = (f) => {
    if (!roleCache.has(f)) roleCache.set(f, has(f) && f.endsWith('.md') ? roleOf(read(f)) : null);
    return roleCache.get(f);
  };

  // ---- 6. Mapping ----
  let entries = [];
  if (has(CONFIG.docMap)) {
    const mf = CONFIG.docMap;
    let map = null;
    try { map = JSON.parse(read(mf)); } catch (e) { add('error', mf, 1, `invalid JSON: ${e.message}`); }
    if (map && !Array.isArray(map.entries)) add('error', mf, 1, '`entries` must be an array');
    else if (map) entries = map.entries;
    const seen = new Set();
    for (const [i, e] of entries.entries()) {
      const where = `entry ${i + 1}${e?.path ? ` (${e.path})` : ''}`;
      if (!e || typeof e.path !== 'string') { add('error', mf, 1, `${where}: \`path\` missing`); continue; }
      if (seen.has(e.path)) add('error', mf, 1, `${where}: duplicate path`);
      seen.add(e.path);
      if (!CONFIG.mapKinds.includes(e.kind)) add('error', mf, 1, `${where}: kind "${e.kind}" is not one of ${CONFIG.mapKinds.join(', ')}`);
      if (!CONFIG.mapStatuses.includes(e.status)) add('error', mf, 1, `${where}: status "${e.status}" is not planned or done`);
      if (!has(e.path)) add('error', mf, 1, `${where}: path does not exist`);
      if (e.kind === 'reference' ? e.target != null && e.target !== '' : !parseTarget(e.target)) {
        add('error', mf, 1, `${where}: target "${e.target}" ${e.kind === 'reference' ? 'must be empty for a reference' : 'must be doctrine:<name>[/<file>][#<section>]'}`);
      }
    }
    for (const f of files) {
      if (CONFIG.mappedDirs.some((d) => f.startsWith(`${d}/`)) && !seen.has(f)) add('error', f, 1, `no ${CONFIG.docMap} entry for this file`);
    }
    for (const e of entries) {
      if (!e || typeof e.path !== 'string' || !has(e.path)) continue;
      if (e.status === 'planned') {
        if (release) add('error', mf, 1, `planned entry (release mode): ${e.path} (${e.kind}${e.target ? ` -> ${e.target}` : ''})`);
        continue;
      }
      if (e.status === 'done') validateDone(e);
    }
  }

  function targetFile(e, t) {
    if (e.kind === 'agent') return `${CONFIG.agentsDir}/${t.name}.md`;
    return `skills/${t.name}/${t.file ?? 'SKILL.md'}`;
  }

  function validateDone(e) {
    const mf = CONFIG.docMap;
    const src = read(e.path);
    const moved = /Moved to\b/.test(src);
    if (e.kind === 'reference') {
      // Section stubs inside a reference are fine; a file with nothing but stubs is not a reference.
      const rest = src.split('\n').slice(3).filter((l) => l.trim() && !/^#{1,6}\s/.test(l) && !/Moved to\b/.test(l));
      if (moved && !rest.length) add('error', mf, 1, `done reference ${e.path} is a stub ("Moved to ..."); map it to its target`);
      return;
    }
    const t = parseTarget(e.target);
    if (!t) return;
    const tf = targetFile(e, t);
    if (!has(tf)) { add('error', mf, 1, `done entry ${e.path}: target file ${tf} does not exist`); return; }
    if (t.section && !anchorsOf(tf).has(slugify(t.section))) add('error', mf, 1, `done entry ${e.path}: section "${t.section}" not found in ${tf}`);
    const named = src.includes(`doctrine:${t.name}`);
    if (['stub', 'skill', 'agent'].includes(e.kind) && !(moved && named)) {
      add('error', e.path, 1, `done ${e.kind} entry: this file must be a stub saying "Moved to ... \`doctrine:${t.name}\`"`);
    }
    if (e.kind === 'merge' && !named) add('error', e.path, 1, `done merge entry: this file must name \`doctrine:${t.name}\``);
    if (e.kind === 'split' && fileRole(tf) !== 'shared') add('error', tf, 1, 'split-out file must say `Role: shared`');
    if (e.kind === 'role-line') {
      const s = skills.get(t.name);
      if (!s || s.role !== 'root' || !s.description.startsWith('Root only.')) add('error', e.path, 1, 'done role-line entry: SKILL.md must say `Role: root` and its description must start "Root only."');
    }
  }

  // Skills with a planned doc-map entry on their SKILL.md are mid-migration: the Role cross-checks and the
  // "Root only." pairing skip them; the description length and "Use when" rules still apply.
  const pending = new Set(entries.filter((e) => e?.status === 'planned' && /^skills\/[^/]+\/SKILL\.md$/.test(e.path ?? '')).map((e) => e.path.split('/')[1]));
  const rootSkill = (n) => { const s = skills.get(n); return !!s && s.role === 'root' && !pending.has(n); };

  // ---- 7. Skill descriptions ----
  let descTotal = 0;
  for (const s of skills.values()) {
    descTotal += s.description.length;
    if (!s.description) continue;
    const isRoot = s.role === 'root';
    // A pending skill's Role line may still change, so only the Role pairing waits for its entry.
    if (!pending.has(s.name) && isRoot !== s.description.startsWith('Root only.')) {
      add('error', s.file, 1, isRoot ? 'a `Role: root` skill\'s description must start "Root only."' : 'only a `Role: root` skill\'s description may start "Root only."');
    }
    if (CONFIG.legacyDescriptions[s.name] === descriptionHash(s.description)) continue;
    if (s.description.length > CONFIG.skillDescriptionMaxNew) add('error', s.file, 1, `description is ${s.description.length} chars (new or edited descriptions: max ${CONFIG.skillDescriptionMaxNew})`);
    if (!isRoot && !s.description.startsWith('Use when')) add('error', s.file, 1, 'a new or edited shared skill description must start "Use when"');
  }
  if (descTotal > CONFIG.budgets.skillDescriptionsTotal) add('error', 'skills', 1, `skill descriptions total ${descTotal} chars (budget ${CONFIG.budgets.skillDescriptionsTotal})`);

  // ---- 8. Role cross-checks ----
  function scanRoleRefs(f, lines, offset, { names = true } = {}) {
    const stripped = stripCode(lines.join('\n'));
    lines.forEach((line, i) => {
      const ln = offset + i + 1;
      const cells = /^\s*\|/.test(line) ? line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()) : null;
      const never = !!cells && cells.length > 1 && /^Never\b/.test(cells[1]);
      for (const m of line.matchAll(/doctrine:([a-z0-9]+(?:-[a-z0-9]+)*)/g)) {
        if (names && rootSkill(m[1]) && !never) add('error', f, ln, `names root-only skill \`doctrine:${m[1]}\` outside a "Never" row`);
      }
      for (const m of (stripped[i] ?? '').matchAll(LINK_RE)) {
        const rel = linkRel(root, f, m[1]);
        if (!rel || rel === f) continue;
        const sk = /^skills\/([^/]+)\//.exec(rel);
        if (sk && pending.has(sk[1])) continue;
        if (fileRole(rel) === 'root' && !never) add('error', f, ln, `links root-only file ${rel}`);
      }
    });
  }
  if (has(CONFIG.leafEntrance)) {
    // The whole entrance: its return steps name skills too, not only the index rows.
    const text = read(CONFIG.leafEntrance);
    if (!section(text, CONFIG.leafIndexHeading)) add('error', CONFIG.leafEntrance, 1, `"## ${CONFIG.leafIndexHeading}" section missing`);
    scanRoleRefs(CONFIG.leafEntrance, text.split('\n'), 0);
  }
  // Leaf-facing files: `Role: shared` or `Role: leaf` files (profiles included), and the files of a skill that is not
  // `Role: root` unless the file itself says `Role: root`. They may name a root-only skill (the host refuses it to a
  // leaf), but a link to a root-role file would send a leaf into root text.
  for (const f of files) {
    if (!f.endsWith('.md') || f === CONFIG.leafEntrance || f.startsWith(`${CONFIG.agentsDir}/`)) continue;
    if (CONFIG.excludeDirs.some((d) => f === d || f.startsWith(`${d}/`))) continue;
    const sk = /^skills\/([^/]+)\//.exec(f);
    if (sk && pending.has(sk[1])) continue;
    const role = fileRole(f);
    const skillFile = sk ? `skills/${sk[1]}/SKILL.md` : null;
    const leafFacing = role === 'shared' || role === 'leaf' || (role === null && !!skillFile && fileRole(skillFile) !== 'root');
    if (leafFacing) scanRoleRefs(f, read(f).split('\n'), 0, { names: false });
  }

  // ---- 9. Agents ----
  const agentFiles = files.filter((f) => new RegExp(`^${CONFIG.agentsDir}/[^/]+\\.md$`).test(f));
  let agentDescTotal = 0;
  let largestAgentBody = 0;
  for (const f of agentFiles) {
    const text = read(f);
    const stem = f.slice(CONFIG.agentsDir.length + 1, -3);
    const fm = parseFrontmatter(text);
    const b = body(text);
    largestAgentBody = Math.max(largestAgentBody, b.length);
    if (!fm) { add('error', f, 1, 'missing YAML frontmatter'); continue; }
    const raw = text.split('\n');
    const end = raw.indexOf('---', 1);
    for (const k of Object.keys(fm)) if (!CONFIG.agentKeys.includes(k)) add('error', f, 1, `agent frontmatter key \`${k}\` is not allowed (allowed: ${CONFIG.agentKeys.join(', ')})`);
    if (!fm.name) add('error', f, 1, 'agent `name` missing');
    else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name)) add('error', f, 1, `agent name "${fm.name}" is not kebab-case`);
    else if (fm.name !== stem) add('error', f, 1, `agent name "${fm.name}" does not equal file stem "${stem}"`);
    const di = raw.findIndex((l, i) => i > 0 && i < end && /^description:/.test(l));
    const d = fm.description ?? '';
    agentDescTotal += d.length;
    if (!d) add('error', f, 1, 'agent `description` missing or empty');
    else {
      const v = raw[di].replace(/^description:\s*/, '');
      if (/^[>|]/.test(v) || (di + 1 < end && /^\s+\S/.test(raw[di + 1]))) add('error', f, di + 1, 'agent description must be one line');
      if (d.length > CONFIG.agentDescriptionMax) add('error', f, di + 1, `agent description is ${d.length} chars (max ${CONFIG.agentDescriptionMax})`);
      if (!d.startsWith(CONFIG.agentDescriptionPrefix)) add('error', f, di + 1, `agent description must start "${CONFIG.agentDescriptionPrefix}"`);
    }
    const ki = raw.findIndex((l, i) => i > 0 && i < end && /^skills:/.test(l));
    if (ki > 0) {
      const v = raw[ki].replace(/^skills:\s*/, '').trim();
      let list = [];
      if (v.startsWith('[')) list = v.replace(/^\[|\]$/g, '').split(',');
      else if (v) list = [v];
      else for (let i = ki + 1; i < end && /^\s*-\s+/.test(raw[i]); i++) list.push(raw[i].replace(/^\s*-\s+/, ''));
      for (const s of list.map((x) => x.trim().replace(/^["']|["']$/g, '').replace(/^doctrine:/, '')).filter(Boolean)) {
        if (!skills.has(s)) add('error', f, ki + 1, `agent preloads unknown skill "${s}"`);
        else if (rootSkill(s)) add('error', f, ki + 1, `agent preloads root-only skill "${s}"`);
      }
    }
    const roles = [...b.matchAll(/^Role: ([A-Za-z]+)/gm)].map((m) => m[1]);
    if (!/^Role: leaf\./m.test(b) || roles.some((r) => r !== 'leaf')) add('error', f, 1, 'agent body must carry `Role: leaf.` and no other Role line');
    scanRoleRefs(f, raw, 0);
  }
  if (agentDescTotal > CONFIG.budgets.agentDescriptionsTotal) add('error', CONFIG.agentsDir, 1, `agent descriptions total ${agentDescTotal} chars (budget ${CONFIG.budgets.agentDescriptionsTotal})`);

  // ---- 10. Startup budgets ----
  const chars = (f) => (has(f) ? read(f).length : 0);
  if (has(CONFIG.leafEntrance)) {
    let largestBody = largestAgentBody;
    for (const f of files) if (/^profiles\/AGENTS\.[^/]+\.md$/.test(f)) largestBody = Math.max(largestBody, read(f).length);
    const compact = has(CONFIG.resultTemplate) ? section(read(CONFIG.resultTemplate), CONFIG.resultCompactHeading) : null;
    const leaf = chars('CLAUDE.md') + chars('AGENTS.md') + chars(CONFIG.leafEntrance) + largestBody + (compact ? compact.lines.join('\n').length : 0);
    if (leaf > CONFIG.budgets.leafStartup) add('error', CONFIG.leafEntrance, 1, `leaf startup Doctrine text is ${leaf} chars (budget ${CONFIG.budgets.leafStartup})`);
  }
  if (has(CONFIG.sessionStartHook)) {
    let measured = null;
    try { measured = await rootStartup(root, files, chars); } catch (e) { add('error', CONFIG.sessionStartHook, 1, `cannot measure root startup text: ${e.message}`); }
    if (measured && measured.total > CONFIG.budgets.rootStartup) {
      add('error', CONFIG.sessionStartHook, 1, `root startup Doctrine text is ${measured.total} chars with personality ${measured.personality ?? '(none)'} (budget ${CONFIG.budgets.rootStartup})`);
    }
  }

  // ---- 11. Rules reachability ----
  if (has(CONFIG.rulesBaseline)) {
    let baseline = null;
    try { baseline = JSON.parse(read(CONFIG.rulesBaseline)); } catch (e) { add('error', CONFIG.rulesBaseline, 1, `invalid JSON: ${e.message}`); }
    if (baseline && Array.isArray(baseline.rules)) {
      // Whole normalised sentences, counted: a sentence the baseline lists n times must occur n times in the
      // reachable rule files, so deleting one copy of a repeated rule fails and a short rule cannot match inside
      // a longer sentence.
      const have = new Map();
      const haveIn = new Map();
      for (const f of ruleFiles(reachable(root, files, has, read, skills), read)) {
        for (const t of normativeSentences(read(f))) {
          have.set(t, (have.get(t) ?? 0) + 1);
          haveIn.set(`${f}\u0000${t}`, (haveIn.get(`${f}\u0000${t}`) ?? 0) + 1);
        }
      }
      const groups = new Map();
      for (const r of baseline.rules) {
        const t = normalizeRule(r?.text ?? '');
        if (!t) continue;
        if (!groups.has(t)) groups.set(t, []);
        groups.get(t).push(String(r.file ?? CONFIG.rulesBaseline));
      }
      for (const [t, srcs] of groups) {
        const found = have.get(t) ?? 0;
        if (found >= srcs.length) continue;
        // Attribute the loss to a baseline file that now holds fewer copies than it did.
        const want = new Map();
        for (const s of srcs) want.set(s, (want.get(s) ?? 0) + 1);
        const file = [...want].find(([s, n]) => (haveIn.get(`${s}\u0000${t}`) ?? 0) < n)?.[0] ?? srcs[0];
        const shown = t.length > 140 ? `${t.slice(0, 137)}...` : t;
        add('error', file, 1, `rule reachable from ${CONFIG.ruleEntrances.join(' or ')} ${found} of ${srcs.length} time(s) (edit ${CONFIG.rulesBaseline} in the same commit if intended): "${shown}"`);
      }
    } else if (baseline) add('error', CONFIG.rulesBaseline, 1, '`rules` must be an array');
  }

  // ---- 12. Eval coverage ----
  if (has(CONFIG.evalsReadme)) {
    const sec = section(read(CONFIG.evalsReadme), CONFIG.evalsExemptHeading);
    const exempt = new Map();
    if (!sec) add('error', CONFIG.evalsReadme, 1, `"## ${CONFIG.evalsExemptHeading}" section missing`);
    else {
      sec.lines.forEach((l, i) => {
        const m = /^\|\s*`([a-z0-9-]+)`\s*\|\s*(.*?)\s*\|\s*$/.exec(l);
        if (!m) return;
        if (!m[2]) add('error', CONFIG.evalsReadme, sec.start + i + 1, `exemption for "${m[1]}" has no reason`);
        exempt.set(m[1], sec.start + i + 1);
      });
    }
    const covered = (n) => has(`evals/${n}-skill/prompt.md`);
    for (const s of skills.values()) {
      if (!covered(s.name) && !exempt.has(s.name)) add('error', s.file, 1, `skill "${s.name}" has no evals/${s.name}-skill case and no exemption in ${CONFIG.evalsReadme}`);
    }
    for (const [n, ln] of exempt) {
      if (!skills.has(n)) add('error', CONFIG.evalsReadme, ln, `exemption for unknown skill "${n}"`);
      else if (covered(n)) add('error', CONFIG.evalsReadme, ln, `exemption for "${n}", which has an evals/${n}-skill case: remove the exemption`);
    }
  }

  // ---- 13. Privacy of committed learning ----
  for (const f of CONFIG.privacyFiles) {
    if (!has(f)) continue;
    read(f).split('\n').forEach((line, i) => {
      if (line.includes(CONFIG.privacyMarker)) return;
      const hit = privacyFinding(line);
      if (hit) add('error', f, i + 1, `${hit} in committed learning: redact it (learning/README.md) or mark a documented example with ${CONFIG.privacyMarker}`);
    });
  }
}

// [label, regex]; a home-path match captures the user segment for the placeholder check.
const PRIVACY_PATTERNS = [
  ['email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g],
  ['home path', /(?:\b[A-Za-z]:[\\/]+Users|\/mnt\/[A-Za-z]\/Users|(?:^|[\s(`'"])\/(?:Users|home))[\\/]+([^\\/\s`'")]+)/gi],
  ['token-like secret', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,})/g],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];
const PLACEHOLDER_USERS = new Set(['user', 'username', 'you', 'me', 'example', 'public', 'default', 'runner']);

/** The kind of private data in one line of committed learning, or null. Placeholders and example domains pass. */
export function privacyFinding(line) {
  for (const [what, re] of PRIVACY_PATTERNS) {
    for (const m of String(line).matchAll(re)) {
      if (what === 'home path' && (/^[<$%{]/.test(m[1]) || PLACEHOLDER_USERS.has(m[1].toLowerCase()))) continue;
      // An SSH remote such as git@github.com:org/repo names a service account, not a person.
      if (what === 'email address' && /^git@/i.test(m[0]) && line[m.index + m[0].length] === ':') continue;
      if (what === 'email address' && /@(?:[A-Za-z0-9-]+\.)*(?:example\.(?:com|org|net)|example|invalid|test|localhost)$/i.test(m[0])) continue;
      return what;
    }
  }
  return null;
}

/** Root startup: the four SessionStart parts with the largest personality, plus CLAUDE.md and AGENTS.md. The
 *  instructions part is measured for a user CLAUDE.md that does not import the workflow (its longest form), and the
 *  checkout path in the hook output counts as CONFIG.budgetRootDir. */
async function rootStartup(root, files, chars) {
  const mod = await import(pathToFileURL(join(root, CONFIG.sessionStartHook)).href);
  const base = {
    CLAUDE_PLUGIN_ROOT: root,
    CLAUDE_PLUGIN_DATA: CONFIG.budgetDataDir,
    CLAUDE_CONFIG_DIR: join(root, '.check-docs-no-user-config'),
  };
  const input = { hook_event_name: 'SessionStart', source: 'startup' };
  // The hook names the checkout path; count it as the fixed install path instead.
  const here = toPosix(root).replace(/\/+$/, '');
  const part = (part, env) => (mod.handle(input, env, { part })?.hookSpecificOutput?.additionalContext ?? '')
    .split(here).join(CONFIG.budgetRootDir).length;
  const fixed = part('workflow', base) + part('instructions', base) + part('skills', base) + chars('CLAUDE.md') + chars('AGENTS.md');
  const names = files
    .filter((f) => f.startsWith(`${CONFIG.personalitiesDir}/`) && /^[a-z0-9_]+\.md$/.test(f.slice(CONFIG.personalitiesDir.length + 1)))
    .map((f) => f.slice(CONFIG.personalitiesDir.length + 1));
  let best = { total: fixed + part('persona', base), personality: null };
  for (const n of names) {
    const total = fixed + part('persona', { ...base, CLAUDE_PLUGIN_OPTION_PERSONALITY: n });
    if (total > best.total) best = { total, personality: n };
  }
  return best;
}

/** Files reachable from the entrances through Markdown links, `@` import lines, skill names and agent names. */
function reachable(root, files, has, read, skills) {
  const seen = new Set();
  const queue = CONFIG.ruleEntrances.filter(has);
  const visit = (f) => { if (f && has(f) && !seen.has(f)) { seen.add(f); queue.push(f); } };
  for (const f of queue) seen.add(f);
  while (queue.length) {
    const f = queue.shift();
    if (!f.endsWith('.md')) continue;
    const text = read(f);
    const stripped = stripCode(text);
    for (const line of stripped) for (const m of line.matchAll(LINK_RE)) visit(linkRel(root, f, m[1]));
    for (const m of text.matchAll(/^\s*@(\S.*)$/gm)) visit(toPosix(relative(root, resolve(root, dirname(f), m[1].trim().replace(/\\ /g, ' ')))));
    for (const m of text.matchAll(/doctrine:([a-z0-9]+(?:-[a-z0-9]+)*)/g)) {
      visit(skills.get(m[1])?.file);
      visit(`${CONFIG.agentsDir}/${m[1]}.md`);
    }
  }
  return seen;
}

/** The rules baseline for the current tree: normative sentences of every instruction file reachable from the entrances. */
export function buildRulesBaseline(root) {
  const all = listFiles(root).map(toPosix);
  const fileSet = new Set(all);
  const has = (f) => fileSet.has(f);
  const read = (f) => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');
  const skills = new Map();
  for (const f of all) {
    const m = /^skills\/([^/]+)\/SKILL\.md$/.exec(f);
    if (m) skills.set(parseFrontmatter(read(f))?.name || m[1], { file: f });
  }
  // Only files an agent can reach hold rules; a human-only overview does not. A sentence that occurs n times is
  // listed n times, each with the file it occurs in.
  const rules = [];
  for (const f of ruleFiles(reachable(root, all, has, read, skills), read)) {
    for (const text of normativeSentences(read(f))) rules.push({ file: f, text });
  }
  let source = null;
  try { source = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a checkout */ }
  return { description: 'Normative sentences (never, must, only, always, do not) of the instruction files; scripts/check-docs.mjs fails when one is no longer reachable from the entrances. Regenerate with --write-rules-baseline and commit the diff with the rule change it records.', source, rules };
}

async function main() {
  const argv = process.argv.slice(2);
  const here = dirname(fileURLToPath(import.meta.url));
  let root = resolve(here, '..');
  const paths = [];
  let release = false;
  let writeBaseline = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      console.log([
        'Usage: node scripts/check-docs.mjs [--root <dir>] [--paths <glob|dir|file>...] [--release] [--write-rules-baseline]',
        '  --paths                 check only these files (repository rules are skipped)',
        '  --release               also fail on doc-map entries still `planned`',
        '  --write-rules-baseline  regenerate tests/rules-baseline.json from the tree, then check',
      ].join('\n'));
      return 0;
    }
    if (a === '--root') root = resolve(argv[++i]);
    else if (a === '--paths') { while (argv[i + 1] && !argv[i + 1].startsWith('--')) paths.push(argv[++i]); }
    else if (a === '--release') release = true;
    else if (a === '--write-rules-baseline') writeBaseline = true;
    else { console.error(`unknown argument: ${a}`); return 2; }
  }
  if (writeBaseline) {
    const b = buildRulesBaseline(root);
    mkdirSync(dirname(join(root, CONFIG.rulesBaseline)), { recursive: true });
    writeFileSync(join(root, CONFIG.rulesBaseline),`${JSON.stringify(b, null, 2)}\n`);
    console.log(`check-docs: wrote ${b.rules.length} rules to ${CONFIG.rulesBaseline}`);
  }
  const problems = await check({ root, paths, release });
  for (const p of problems) console.log(`${p.file}:${p.line}: ${p.level === 'warning' ? 'warning: ' : ''}${p.msg}`);
  const errors = problems.filter((p) => p.level === 'error').length;
  console.log(`check-docs: ${errors} error(s), ${problems.length - errors} warning(s)`);
  return errors ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
