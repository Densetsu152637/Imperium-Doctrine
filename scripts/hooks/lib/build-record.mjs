// Which agent made which build folder. A record is written before the command that first names the folder runs, so
// `created` says whether the folder was already there. scripts/build-folders.mjs reads the records; without a clear
// record a folder is never deleted, so everything this file cannot read plainly ends as "not known".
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

/** The work tree holding `dir`, read from its files without starting git: { root, branch, repo, linked }, or null. */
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
      return { root: realPath(at), branch, repo: realPath(repo), linked };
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

/** The build folders a command names, with the folder whose sources each build reads: [{ dir, source }]. */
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
    const named = TOOLS.has(tool) ? [...assigned, value(tool === 'cmake' ? '-B' : '--target-dir')].filter(Boolean) : assigned;
    if (!named.length) continue;
    const from = tool === 'cmake' ? value('-S') : TOOLS.has(tool) ? value('--manifest-path', '-C') : undefined;
    const source = unclear ? null : from ? resolveWord(from, at, variables, bash) : at;
    for (const n of named) {
      const dir = resolveWord(n, at, variables, bash);
      if (dir) found.push({ dir, source });
    }
  }
  return found;
}

/**
 * Write down that `session` builds `source`'s work tree into `dir`; a record that exists stays as it is. Output inside
 * its own work tree goes with that tree and needs none. Returns the record, or null.
 */
export function record({ dir, source, session, agent = '' }, env = process.env, now = Date.now()) {
  const tree = source ? treeOf(source) : null;
  const key = keyOf(dir);
  if (tree && within(key, keyOf(tree.root))) return null;
  const rec = {
    v: 1, dir: path.resolve(dir), key, created: fs.lstatSync(dir, { throwIfNoEntry: false }) === undefined,
    session: session || null, agent, worktree: tree?.root ?? null, branch: tree?.branch ?? null,
    repo: tree?.repo ?? null, linked: tree?.linked ?? false, at: now,
  };
  const owner = [key, rec.session, rec.worktree, rec.branch].join('\n');
  const file = path.join(recordsDir(env), `${crypto.createHash('sha256').update(owner).digest('hex').slice(0, 32)}.json`);
  fs.mkdirSync(recordsDir(env), { recursive: true });
  try {
    fs.writeFileSync(file, JSON.stringify(rec), { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return { ...rec, file };
}

/** Every record, each with its file. A record that cannot be read throws: it may name a folder others use. */
export function readRecords(env = process.env) {
  if (!fs.existsSync(recordsDir(env))) return [];
  return fs.readdirSync(recordsDir(env)).filter((f) => f.endsWith('.json')).sort().map((name) => {
    const file = path.join(recordsDir(env), name);
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (rec?.v !== 1 || typeof rec.dir !== 'string' || typeof rec.key !== 'string') throw new Error(`${file} is not a build folder record`);
    return { ...rec, file };
  });
}

/** PreToolUse side: record what the command names. A failure only means the folder is never deleted. */
export function recordCommand(input, env = process.env) {
  const shell = input.tool_name === 'PowerShell' ? 'powershell' : 'bash';
  for (const f of namedFolders(input.tool_input.command, { cwd: input.cwd || process.cwd(), shell })) {
    try {
      record({ ...f, session: input.session_id, agent: input.agent_id }, env);
    } catch { /* no record, no deletion */ }
  }
}
