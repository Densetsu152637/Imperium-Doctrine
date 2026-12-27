// Which agent made which build folder. Before a command that names a folder runs, a record says whether the folder was
// already there (`created`); after the command ran, the record gets the identity of the folder it made (`id`).
// scripts/build-folders.mjs deletes only the folder with that identity, so everything this file cannot read plainly
// ends as "not known" and is kept.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { realPath } from '../../lib/real-path.mjs';
import { dataDir } from './data-dir.mjs';
import { parseShell } from './shell-parse.mjs';

const WINDOWS = process.platform === 'win32';
const VARIABLE = /^(?:CARGO_TARGET_DIR|CARGO_BUILD_TARGET_DIR)$/i;
const TOOLS = new Set(['cargo', 'cross', 'cmake']);
const MOVES = new Set(['cd', 'chdir', 'pushd', 'push-location', 'set-location', 'sl']);
const base = (word) => word.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();

/** One spelling per folder, for comparing: forward slashes, and one letter case where the system ignores case. */
export function keyOf(p) {
  const full = realPath(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  return process.platform === 'linux' ? full : full.toLowerCase();
}

/** True when key `inner` is `outer` or lies inside it. */
export const within = (inner, outer) => inner === outer || inner.startsWith(outer.endsWith('/') ? outer : `${outer}/`);

export const recordsDir = (env = process.env) => path.join(dataDir(env), 'build-folders');

/** The commit of a branch from the ref files, or null. */
function headOf(common, branch) {
  const loose = path.join(common, 'refs', 'heads', branch);
  if (fs.existsSync(loose)) return fs.readFileSync(loose, 'utf8').trim();
  const packed = path.join(common, 'packed-refs');
  const lines = fs.existsSync(packed) ? fs.readFileSync(packed, 'utf8').split(/\r?\n/) : [];
  return lines.find((l) => l.endsWith(` refs/heads/${branch}`))?.split(' ')[0] ?? null;
}

/** The work tree holding `dir`, read from its files without starting git: { root, branch, head, repo, linked }, or null. */
export function treeOf(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const dot = path.join(at, '.git');
    const st = fs.lstatSync(dot, { throwIfNoEntry: false });
    if (st) {
      const linked = st.isFile();
      const git = linked ? path.resolve(at, fs.readFileSync(dot, 'utf8').replace(/^gitdir:\s*/, '').trim()) : dot;
      const branch = /^ref: refs\/heads\/(.+)$/m.exec(fs.readFileSync(path.join(git, 'HEAD'), 'utf8'))?.[1].trim() ?? null;
      const common = path.join(git, 'commondir');
      const repo = fs.existsSync(common) ? path.resolve(git, fs.readFileSync(common, 'utf8').trim()) : git;
      return { root: realPath(at), branch, head: branch && headOf(repo, branch), repo: realPath(repo), linked };
    }
    if (path.dirname(at) === at) return null;
  }
}

/** A path as the shell meant it, absolute, or null when it cannot be told without running the command. */
function resolveWord(word, cwd, variables, bash) {
  let p = word.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => variables.get(a ?? b) ?? all);
  if (!p || /[$`*?%<>|\u0000]|^~/.test(p)) return null;
  if (WINDOWS && bash) {
    p = p.replace(/^\/([a-z])(?=\/|$)/i, '$1:');
    if (p.startsWith('/')) return null; // a Git Bash mount such as /tmp
  }
  if (path.isAbsolute(p)) return path.normalize(p);
  return cwd ? path.resolve(cwd, p) : null;
}

/** The build folders a command names, with the folder whose sources each build reads: [{ dir, source }]; `dir` is null
 * when only running the command would tell it. */
export function namedFolders(command, { cwd, shell = 'bash' } = {}) {
  const bash = shell !== 'powershell';
  const variables = new Map();
  const found = [];
  let at = cwd;
  // A folder change inside a subshell, or a change back, is not followed: the source is then not known.
  const unclear = /\(\s*(?:cd|pushd|push-location|set-location)\b|\b(?:popd|pop-location)\b/i.test(command);
  for (const raw of parseShell(command, { shell })) {
    const words = [...raw];
    const assigned = [];
    if (/^(?:export|env)$/.test(words[0])) words.shift();
    for (;;) {
      const m = /^(?:\$env:|\$)?(\w+)(?:=([\s\S]*))?$/i.exec(words[0] ?? '');
      const spaced = !bash && m && m[2] === undefined && words[1] === '=' && words[0].startsWith('$');
      if (!m || (m[2] === undefined && !spaced)) break;
      const value = spaced ? words[2] ?? '' : m[2];
      variables.set(m[1], value);
      if (VARIABLE.test(m[1])) assigned.push(value);
      words.splice(0, spaced ? 3 : 1);
    }
    const tool = base(words[0] ?? '');
    if (MOVES.has(tool)) {
      const target = words.slice(1).find((w) => !w.startsWith('-') && w !== '/d');
      at = target ? resolveWord(target, at, variables, bash) : null;
      continue;
    }
    const value = (...names) => {
      for (const [i, w] of words.entries()) {
        if (names.includes(w)) return words[i + 1];
        const joined = names.find((n) => w.startsWith(`${n}=`) || (n === '-B' && w.length > 2 && w.startsWith(n)));
        if (joined) return w.slice(joined.length).replace(/^=/, '');
      }
      return undefined;
    };
    const option = TOOLS.has(tool) ? value(tool === 'cmake' ? '-B' : '--target-dir') : undefined;
    const named = [...assigned, option].filter((n) => n && !/^\$null$/i.test(n));
    if (!named.length) continue;
    const from = tool === 'cmake' ? value('-S') : TOOLS.has(tool) ? value('--manifest-path', '-C') : undefined;
    const source = unclear ? null : from ? resolveWord(from, at, variables, bash) : at;
    for (const n of named) found.push({ dir: resolveWord(n, at, variables, bash), source });
  }
  return found;
}

const statOf = (dir) => fs.lstatSync(dir, { throwIfNoEntry: false, bigint: true });
/** What tells one folder from a later one of the same name; a rename keeps it. */
const identity = (st) => `${st.ino}:${st.birthtimeNs}`;

/** A command that went to the background was seen to start, not to make the folder: it must appear within this time. */
const START_MS = 60_000;

/** True when the folder at `dir` is the very one the recorded command made. */
export function isOwn(rec, dir = rec.dir) {
  const st = statOf(dir);
  if (!rec.created || !st) return false;
  if (rec.id) return rec.id === identity(st);
  return Boolean(rec.started) && Number(st.birthtimeMs) >= rec.at - 1000 && Number(st.birthtimeMs) <= rec.started + START_MS;
}

const fileFor = (env, ...owner) =>
  path.join(recordsDir(env), `${crypto.createHash('sha256').update(owner.join('\n')).digest('hex').slice(0, 32)}.json`);
const load = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

/** Write a record whole or not at all: a process that ends half way leaves no unreadable record. */
export function saveRecord({ file, ...rec }) {
  const part = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(part, JSON.stringify(rec));
  fs.renameSync(part, file);
  return { ...rec, file };
}

/**
 * Write down that `source`'s work tree is about to be built into `dir`: one record per folder and work tree (or session,
 * when the work tree is not known). Output inside its own work tree goes with that tree and needs none. Returns the
 * record, or null.
 */
export function record({ dir, source, session, agent, by }, env = process.env, now = Date.now()) {
  const tree = source ? treeOf(source) : null;
  const key = keyOf(dir);
  if (tree && within(key, keyOf(tree.root))) return null;
  const file = fileFor(env, key, tree?.root ?? session);
  const old = load(file);
  if (old?.aside && statOf(old.aside)) return { ...old, file }; // its deletion is not finished
  const there = statOf(dir) !== undefined;
  const latest = { branch: tree?.branch ?? null, head: tree?.head ?? null, users: [...new Set([...(old?.users ?? []), `${session ?? ''}/${agent ?? ''}`])] };
  if (!old || !there) {
    return saveRecord({
      v: 1, dir: path.resolve(dir), key, created: !there, session: session || null, worktree: tree?.root ?? null,
      repo: tree?.repo ?? null, linked: tree?.linked ?? false, at: now, by, ...latest, file,
    });
  }
  const own = isOwn(old);
  return saveRecord({ ...old, ...latest, created: own, id: own ? identity(statOf(dir)) : undefined, branches: old.branches || old.branch !== latest.branch || undefined, file });
}

/** After the command ran: the folder that is there now, and was not before, is the one it made. */
export function confirm({ dir, source, session, background }, env = process.env, now = Date.now()) {
  const tree = source ? treeOf(source) : null;
  const file = fileFor(env, keyOf(dir), tree?.root ?? session);
  const old = load(file);
  if (!old?.created || old.id) return old;
  const st = statOf(dir);
  if (!st && !background) return old;
  return saveRecord({ ...old, branch: tree?.branch ?? null, head: tree?.head ?? null, ...(st ? { id: identity(st) } : { started: now }), file });
}

/** A work tree built into a folder nobody can name: until that tree is gone, any older folder may be the one. */
function recordUnknown(source, session, env, now = Date.now()) {
  const tree = treeOf(source);
  if (tree) saveRecord({ v: 1, unknown: true, worktree: tree.root, repo: tree.repo, session: session || null, at: now, file: fileFor(env, '?', tree.root) });
}

/** Every record, each with its file. A record that cannot be read throws: it may name a folder others use. */
export function readRecords(env = process.env) {
  if (!fs.existsSync(recordsDir(env))) return [];
  return fs.readdirSync(recordsDir(env)).filter((f) => f.endsWith('.json')).sort().map((name) => {
    const file = path.join(recordsDir(env), name);
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* named below */ }
    if (rec?.v !== 1 || !(rec.unknown ? typeof rec.worktree === 'string' : typeof rec.dir === 'string' && typeof rec.key === 'string')) {
      throw new Error(`${file} is not a readable build folder record, so nothing can be judged; look at it, then remove that one file`);
    }
    return { ...rec, file };
  });
}

/** Hook side, before and after a shell command. A failure only means the folder is never deleted. */
export function recordCommand(input, env = process.env) {
  const shell = input.tool_name === 'PowerShell' ? 'powershell' : 'bash';
  const cwd = input.cwd || process.cwd();
  const after = /^PostToolUse/.test(input.hook_event_name);
  const background = input.hook_event_name === 'PostToolUse' && Boolean(input.tool_input.run_in_background || input.tool_response?.backgroundTaskId);
  for (const f of namedFolders(input.tool_input.command, { cwd, shell })) {
    try {
      if (after) {
        if (f.dir) confirm({ ...f, session: input.session_id, background }, env);
      } else if (f.dir) record({ ...f, session: input.session_id, agent: input.agent_id }, env);
      else recordUnknown(f.source ?? cwd, input.session_id, env);
    } catch { /* no record, no deletion */ }
  }
}
