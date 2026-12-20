// Rule 16 of the docs checker: the built-in workflow scripts (workflows/*.js). The host reads each script's `meta`
// without running it, so meta must be a pure literal; phase titles must match the phase() calls; every agentType must
// name a plugin agent; the script must compile as an async body and stay inside the script API (no import, require
// or clock and random calls, which break resume); plugin.json `workflows` must list exactly these scripts.
import { Script } from 'node:vm';
import { CONFIG } from './config.mjs';

const META_HEAD = /^export const meta = \{/;

/** A parse failure at a character offset. */
class LiteralError extends Error {
  constructor(msg, at) { super(msg); this.at = at; }
}

/**
 * Parse a JavaScript literal (object, array, string, number, true, false, null) starting at `src[i]`, accepting only
 * pure literal syntax: no identifiers as values, calls, spreads, computed keys or template interpolation.
 * @returns {{ value: unknown, end: number }} the value and the offset after it
 */
export function parseLiteral(src, i = 0) {
  const ws = (k) => {
    for (;;) {
      while (k < src.length && /\s/.test(src[k])) k++;
      if (src.startsWith('//', k)) { while (k < src.length && src[k] !== '\n') k++; continue; }
      if (src.startsWith('/*', k)) { const e = src.indexOf('*/', k + 2); if (e < 0) throw new LiteralError('unclosed comment', k); k = e + 2; continue; }
      return k;
    }
  };
  const str = (k) => {
    const q = src[k];
    let out = '';
    let j = k + 1;
    while (j < src.length && src[j] !== q) {
      if (q === '`' && src.startsWith('${', j)) throw new LiteralError('template interpolation is not a literal', j);
      if (src[j] === '\\') { out += JSON.parse(`"${src[j + 1] === "'" || src[j + 1] === '`' ? src[j + 1] : src.slice(j, j + 2)}"`); j += 2; continue; }
      if (src[j] === '\n' && q !== '`') throw new LiteralError('newline in string', j);
      out += src[j++];
    }
    if (j >= src.length) throw new LiteralError('unclosed string', k);
    return { value: out, end: j + 1 };
  };
  const value = (k) => {
    k = ws(k);
    const c = src[k];
    if (c === '{') return object(k);
    if (c === '[') return array(k);
    if (c === "'" || c === '"' || c === '`') return str(k);
    const num = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i.exec(src.slice(k));
    if (num) return { value: Number(num[0]), end: k + num[0].length };
    for (const [w, v] of [['true', true], ['false', false], ['null', null]]) {
      if (src.startsWith(w, k) && !/[\w$]/.test(src[k + w.length] ?? '')) return { value: v, end: k + w.length };
    }
    if (src.startsWith('...', k)) throw new LiteralError('spread is not a literal', k);
    const id = /^[A-Za-z_$][\w$]*/.exec(src.slice(k));
    throw new LiteralError(id ? `\`${id[0]}\` is a variable or call, not a literal` : `unexpected \`${c ?? 'end of input'}\``, k);
  };
  const array = (k) => {
    const out = [];
    k = ws(k + 1);
    while (src[k] !== ']') {
      const v = value(k);
      out.push(v.value);
      k = ws(v.end);
      if (src[k] === ',') k = ws(k + 1);
      else if (src[k] !== ']') throw new LiteralError('expected `,` or `]`', k);
    }
    return { value: out, end: k + 1 };
  };
  const object = (k) => {
    const out = {};
    k = ws(k + 1);
    while (src[k] !== '}') {
      let key;
      if (src[k] === "'" || src[k] === '"') { const s = str(k); key = s.value; k = s.end; } else {
        const id = /^[A-Za-z_$][\w$]*/.exec(src.slice(k));
        if (!id) throw new LiteralError(src.startsWith('...', k) ? 'spread is not a literal' : src[k] === '[' ? 'computed key is not a literal' : 'expected a key', k);
        key = id[0];
        k += key.length;
      }
      k = ws(k);
      if (src[k] !== ':') throw new LiteralError(`key \`${key}\` needs \`: value\` (shorthand is a variable)`, k);
      const v = value(k + 1);
      out[key] = v.value;
      k = ws(v.end);
      if (src[k] === ',') k = ws(k + 1);
      else if (src[k] !== '}') throw new LiteralError('expected `,` or `}`', k);
    }
    return { value: out, end: k + 1 };
  };
  return value(i);
}

/** 1-based line of an offset. */
const lineAt = (src, at) => src.slice(0, at).split('\n').length;

/** Every phase title the script names: phase('T') calls and `phase: 'T'` agent options, with lines. */
export function phaseUses(src) {
  const uses = [];
  for (const m of src.matchAll(/\bphase\(\s*(['"`])([^'"`$]*)\1\s*\)|\bphase:\s*(['"`])([^'"`$]*)\3/g)) {
    uses.push({ title: m[2] ?? m[4], line: lineAt(src, m.index) });
  }
  return uses;
}

/** Problems of one workflow script's text, as [line, message]; `agents` is the set of plugin agent names. */
export function workflowProblems(file, src, agents) {
  const out = [];
  const add = (line, msg) => out.push([line, msg]);
  if (!META_HEAD.test(src)) return [[1, 'a workflow script must begin with `export const meta = {`']];
  let meta;
  try {
    const p = parseLiteral(src, 'export const meta = '.length);
    meta = p.value;
  } catch (e) {
    return [[lineAt(src, e.at ?? 0), `meta is not a pure literal: ${e.message}`]];
  }
  const stem = file.replace(/^.*\//, '').replace(/\.js$/, '');
  if (meta.name !== stem) add(1, `meta.name "${meta.name}" must equal the file stem "${stem}"`);
  for (const k of ['description', 'whenToUse']) {
    if (typeof meta[k] !== 'string' || !meta[k].trim() || meta[k].includes('\n')) add(1, `meta.${k} must be a one-line string`);
  }
  const titles = Array.isArray(meta.phases) ? meta.phases.map((p) => p?.title) : [];
  if (!titles.length || titles.some((t) => typeof t !== 'string' || !t)) add(1, 'meta.phases must list { title, detail } entries');
  const used = phaseUses(src);
  for (const u of used) if (!titles.includes(u.title)) add(u.line, `phase "${u.title}" is not in meta.phases`);
  for (const t of titles) if (!used.some((u) => u.title === t)) add(1, `meta phase "${t}" has no phase() call or phase option`);
  if (/\bphase\(\s*[^'"`\s)]/.test(src)) add(lineAt(src, src.search(/\bphase\(\s*[^'"`\s)]/)), 'phase() needs a literal title');
  // agentType is a string literal, or a ternary whose two results are string literals; each names a plugin agent.
  for (const m of src.matchAll(/\bagentType:\s*([^,}\n]+)/g)) {
    const line = lineAt(src, m.index);
    const expr = m[1].trim();
    const one = /^'([^'$]*)'$/.exec(expr);
    const tern = /^[^?']+\?\s*'([^'$]*)'\s*:\s*'([^'$]*)'$/.exec(expr);
    const names = one ? [one[1]] : tern ? [tern[1], tern[2]] : null;
    if (!names) { add(line, "agentType must be a 'doctrine:<agent>' literal or a ternary of two such literals"); continue; }
    for (const n of names) {
      const a = /^doctrine:([a-z0-9-]+)$/.exec(n);
      if (!a) add(line, `agentType "${n}" must be a doctrine:<agent> type`);
      else if (!agents.has(a[1])) add(line, `agentType "${n}": no ${CONFIG.agentsDir}/${a[1]}.md`);
    }
  }
  for (const [re, what] of [[/^\s*import\s/m, 'import'], [/\bimport\(/, 'import()'], [/\brequire\(/, 'require()'], [/\bDate\.now\(/, 'Date.now()'], [/\bMath\.random\(/, 'Math.random()'], [/\bnew Date\(\s*\)/, 'new Date()']]) {
    const at = src.search(re);
    if (at >= 0) add(lineAt(src, at), `${what} is not available to workflow scripts`);
  }
  try {
    new Script(`(async () => {\n${src.replace(META_HEAD, 'const meta = {')}\n})`, { filename: file });
  } catch (e) {
    add(1, `does not compile as a workflow body: ${e.message}`);
  }
  return out;
}

/** Rule 16: every workflows/*.js script, and the plugin manifest's `workflows` list. */
export function checkWorkflowScripts(repo) {
  const scripts = repo.files.filter((f) => new RegExp(`^${CONFIG.workflowScriptsDir}/[^/]+\\.js$`).test(f)).sort();
  const agents = new Set(repo.files.filter((f) => new RegExp(`^${CONFIG.agentsDir}/[^/]+\\.md$`).test(f)).map((f) => f.slice(CONFIG.agentsDir.length + 1, -3)));
  for (const f of scripts) for (const [line, msg] of workflowProblems(f, repo.read(f), agents)) repo.add('error', f, line, msg);
  const manifest = '.claude-plugin/plugin.json';
  if (!repo.has(manifest)) return;
  let listed;
  try { listed = JSON.parse(repo.read(manifest)).workflows; } catch { return; }
  if (!scripts.length && (listed === undefined || (Array.isArray(listed) && !listed.length))) return;
  const want = scripts.map((f) => `./${f}`);
  if (!Array.isArray(listed) || listed.length !== want.length || want.some((w, i) => listed.slice().sort()[i] !== w)) {
    repo.add('error', manifest, 1, `\`workflows\` must list exactly the workflow scripts: ${JSON.stringify(want)}`);
  }
}
