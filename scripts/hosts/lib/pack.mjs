// The pack builder (DCT-XHOST XH4): builds one package per host from the core plus the host registry.
//   selection  a file is packaged when its lane is core or the host's lane (or it is in the registry `include` list,
//              or it is a runtime file such as the personalities), unless the registry `exclude` list names it (F32)
//   rewrite    for hosts that do not load a Claude plugin, a `${CLAUDE_PLUGIN_ROOT}/x` link becomes a relative link, and
//              a link to a file the package does not hold becomes plain text, so no packaged link points nowhere
//   adapters   per-host generated files (the skill stubs of the generic adapter), see scripts/hosts/adapters
//   lock       generated.lock lists the SHA-256 of every packaged file; verifyLock checks a package against it
// Claude Code installs read the plugin tree itself, so its package is the lane selection copied byte for byte.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { posix } from 'node:path';
import { listFiles } from '../../check-docs/files.mjs';
import { laneOf } from '../../check-docs/lanes.mjs';
import { LINK_RE, PLUGIN_ROOT_PREFIX, stripCode } from '../../check-docs/markdown.mjs';
import { adapterFiles } from '../adapters/index.mjs';
import { inPackage } from './registry.mjs';

export const LOCK_NAME = 'generated.lock';
/** Files with no lane tag that every package still carries (the persona files are opt-in at the host, not absent). */
const RUNTIME = ['LICENSE', 'personalities'];

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const under = (list, p) => list.some((e) => p === e || p.startsWith(`${e}/`));

/** The repository files of `host`'s package, as root-relative posix paths, plus include entries that matched nothing. */
export function selectFiles(host, root) {
  const files = listFiles(root);
  const chosen = files.filter((f) => {
    const lane = () => (under(RUNTIME, f) ? 'core' : laneOf(f, f.endsWith('.md') ? readFileSync(join(root, f), 'utf8') : null));
    return inPackage(host, f, lane);
  });
  const missingInclude = host.package.include.filter((e) => !files.some((f) => f === e || f.startsWith(`${e}/`)));
  return { files: chosen.sort(), missingInclude };
}

/** Resolve a link target found in `file` to a repository path; null for external, absolute or escaping links. */
export function resolveLink(file, target) {
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) return null;
  let rest = target;
  let fromRoot = false;
  if (target.startsWith(PLUGIN_ROOT_PREFIX)) { rest = target.slice(PLUGIN_ROOT_PREFIX.length); fromRoot = true; } else if (target.startsWith('/')) return null;
  const cut = rest.search(/[#?]/);
  const raw = cut < 0 ? rest : rest.slice(0, cut);
  const suffix = cut < 0 ? '' : rest.slice(cut);
  if (raw === '') return { path: file, suffix, fromRoot };
  let p = raw;
  try { p = decodeURIComponent(raw); } catch { /* keep */ }
  const path = posix.normalize(fromRoot ? p : posix.join(posix.dirname(file), p)).replace(/\/$/, '');
  return path.startsWith('..') ? null : { path, suffix, fromRoot };
}

/** A path set that also answers for directories. */
export function knownPaths(files) {
  const set = new Set(files);
  for (const f of files) for (let d = posix.dirname(f); d !== '.' && !set.has(d); d = posix.dirname(d)) set.add(d);
  return set;
}

/**
 * Rewrite the links of one Markdown text. Links in code blocks and code spans are left alone.
 * @returns {{ text: string, rewritten: number, unlinked: string[] }} unlinked lists the targets turned into plain text
 */
export function rewriteLinks(text, file, known, { rewriteRoot = true } = {}) {
  const lines = text.split('\n');
  const stripped = stripCode(text);
  let rewritten = 0;
  const unlinked = [];
  const out = lines.map((line, i) => {
    const s = stripped[i];
    if (s.length !== line.length) return line;
    let cur = line;
    for (const m of [...s.matchAll(LINK_RE)].reverse()) {
      const angle = m[1].startsWith('<');
      const target = angle ? m[1].slice(1, -1) : m[1];
      const res = resolveLink(file, target);
      if (!res) continue;
      const close = m[0].indexOf('](');
      if (!known.has(res.path)) {
        const label = m[0].slice(m[0].startsWith('!') ? 2 : 1, close).trim();
        cur = cur.slice(0, m.index) + (label || `\`${res.path}\``) + cur.slice(m.index + m[0].length);
        unlinked.push(target);
      } else if (res.fromRoot && rewriteRoot) {
        const rel = posix.relative(posix.dirname(file), res.path) || posix.basename(res.path);
        const at = m.index + m[0].indexOf(m[1], close + 2);
        cur = cur.slice(0, at) + (angle ? `<${rel}${res.suffix}>` : `${rel}${res.suffix}`) + cur.slice(at + m[1].length);
        rewritten += 1;
      }
    }
    return cur;
  });
  return { text: out.join('\n'), rewritten, unlinked };
}

/** Build the package of `host` into `<out>/<host.id>`; returns { dir, lock }. Refuses to clear a directory it did not make. */
export function buildPackage(host, { root, out, tiers = null }) {
  const dir = join(out, host.id);
  if (existsSync(dir)) {
    if (!existsSync(join(dir, LOCK_NAME))) throw new Error(`${dir} exists and is not a generated package (no ${LOCK_NAME}); refusing to clear it`);
    rmSync(dir, { recursive: true, force: true });
  }
  const { files, missingInclude } = selectFiles(host, root);
  const plugin = host.entry.mode === 'plugin';
  const contents = new Map(files.map((f) => [f, readFileSync(join(root, f))]));
  const generated = [];
  for (const [path, body] of adapterFiles(host, contents, { root, tiers })) { contents.set(path, Buffer.from(body, 'utf8')); generated.push(path); }
  const known = knownPaths([...contents.keys()]);
  const unlinked = [];
  let rewritten = 0;
  if (!plugin) {
    for (const [path, buf] of contents) {
      if (!path.endsWith('.md')) continue;
      const r = rewriteLinks(buf.toString('utf8'), path, known);
      if (r.text === buf.toString('utf8')) continue;
      contents.set(path, Buffer.from(r.text, 'utf8'));
      rewritten += r.rewritten;
      for (const t of r.unlinked) unlinked.push({ file: path, target: t });
    }
  }
  const hashes = {};
  for (const path of [...contents.keys()].sort()) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents.get(path));
    hashes[path] = sha256(contents.get(path));
  }
  const lock = { schema: 'doctrine-pack/1', host: host.id, status: host.status, rewritten, unlinked, generated: generated.sort(), missingInclude, files: hashes };
  writeFileSync(join(dir, LOCK_NAME), `${JSON.stringify(lock, null, 2)}\n`);
  return { dir, lock };
}

/** Packaged files under `dir` as posix paths, the lock file excluded. */
function packaged(dir) {
  const out = [];
  const walk = (d, prefix) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(d, e.name), rel);
      else if (rel !== LOCK_NAME) out.push(rel);
    }
  };
  walk(dir, '');
  return out.sort();
}

/** Check a package directory against its generated.lock; returns a list of problems, empty when it matches. */
export function verifyLock(dir) {
  const lockFile = join(dir, LOCK_NAME);
  if (!existsSync(lockFile)) return [`${LOCK_NAME}: missing`];
  const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
  const problems = [];
  for (const [path, hash] of Object.entries(lock.files)) {
    const file = join(dir, path);
    if (!existsSync(file)) problems.push(`${path}: listed in the lock but missing`);
    else if (sha256(readFileSync(file)) !== hash) problems.push(`${path}: hash differs from the lock`);
  }
  for (const path of packaged(dir)) if (!(path in lock.files)) problems.push(`${path}: not in the lock`);
  return problems;
}
