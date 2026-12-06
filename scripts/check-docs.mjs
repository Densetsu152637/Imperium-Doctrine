#!/usr/bin/env node
// Docs checker for Imperium Doctrine. No dependencies. See --help.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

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
};

// ---- Helpers ----------------------------------------------------------
const toPosix = (p) => p.split(sep).join('/');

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

function parseFrontmatter(text) {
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

// ---- Main -------------------------------------------------------------
export function check({ root, paths = [] }) {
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
      for (const m of line.matchAll(/!?\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) refs.push([i + 1, m[1].replace(/^<|>$/g, '')]);
      const d = /^ {0,3}\[[^\]]+\]:\s*(\S+)/.exec(line);
      if (d) refs.push([i + 1, d[1].replace(/^<|>$/g, '')]);
    });
    for (const [ln, raw] of refs) {
      if (!raw) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) continue; // http(s), mailto, D:/ etc.
      let target = raw;
      if (target.startsWith('${CLAUDE_PLUGIN_ROOT}/')) target = target.slice('${CLAUDE_PLUGIN_ROOT}/'.length);
      else if (target.startsWith('/')) continue;
      const hashAt = target.indexOf('#');
      let pathPart = hashAt >= 0 ? target.slice(0, hashAt) : target;
      const anchor = hashAt >= 0 ? target.slice(hashAt + 1) : '';
      pathPart = pathPart.split('?')[0];
      try { pathPart = decodeURIComponent(pathPart); } catch { /* keep */ }
      const rel = pathPart === '' ? f : toPosix(raw.startsWith('${CLAUDE_PLUGIN_ROOT}/') ? relative(root, resolve(root, pathPart)) : relative(root, resolve(root, dirname(f), pathPart)));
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
  return problems;
}

function main() {
  const argv = process.argv.slice(2);
  const here = dirname(fileURLToPath(import.meta.url));
  let root = resolve(here, '..');
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/check-docs.mjs [--root <dir>] [--paths <glob|dir|file>...]');
      return 0;
    }
    if (a === '--root') root = resolve(argv[++i]);
    else if (a === '--paths') { while (argv[i + 1] && !argv[i + 1].startsWith('--')) paths.push(argv[++i]); }
    else { console.error(`unknown argument: ${a}`); return 2; }
  }
  const problems = check({ root, paths });
  for (const p of problems) console.log(`${p.file}:${p.line}: ${p.level === 'warning' ? 'warning: ' : ''}${p.msg}`);
  const errors = problems.filter((p) => p.level === 'error').length;
  console.log(`check-docs: ${errors} error(s), ${problems.length - errors} warning(s)`);
  return errors ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
