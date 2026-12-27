// What must hold before a recorded build folder may be deleted. Each check returns the reason to keep the folder, or
// null. Anything that cannot be checked is a reason to keep it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir } from '../hooks/lib/data-dir.mjs';
import { keyOf, within } from '../hooks/lib/build-record.mjs';
import { shownMerged } from '../retire/inspect.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Files that Cargo, CMake or `--record` write; a folder with none of them is not known to be build output. */
const SIGNS = ['CACHEDIR.TAG', '.rustc_info.json', 'CMakeCache.txt'];
const CACHE_VARIABLES = [
  'CARGO_HOME', 'RUSTUP_HOME', 'SCCACHE_DIR', 'CCACHE_DIR', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'GOCACHE',
  'GOMODCACHE', 'GRADLE_USER_HOME', 'NUGET_PACKAGES', 'npm_config_cache', 'PIP_CACHE_DIR', 'UV_CACHE_DIR', 'HF_HOME',
  'XDG_CACHE_HOME', 'VCPKG_DEFAULT_BINARY_CACHE',
];
const CACHE_NAME = /\/(?:\.cargo|\.rustup|\.?sccache|\.?ccache|\.npm|\.pnpm-store|\.gradle|\.m2|\.nuget|\.cache)(?:\/|$)/i;

const text = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

/** The folders several checkouts use on this computer: tool caches, a machine-wide target folder, and storage.md. */
export function sharedFolders(env = process.env) {
  const cargoHome = env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const configured = /^\s*target-dir\s*=\s*["']([^"']+)["']/m.exec(text(path.join(cargoHome, 'config.toml')))?.[1];
  const listed = [...text(path.join(ROOT, 'local-paths', 'storage.md')).matchAll(/^Shared cache:\s*`([^`]+)`/gim)].map((m) => m[1]);
  return [...CACHE_VARIABLES.map((name) => env[name]), configured, ...listed].filter((p) => p && path.isAbsolute(p)).map(keyOf);
}

/** Owners: one session in one work tree on one branch. A folder named by anyone else, or inside one that is, is shared. */
function sharedWith(rec, records) {
  const owner = (r) => JSON.stringify([r.session, r.worktree, r.branch]);
  const other = records.find((r) => owner(r) !== owner(rec) && (within(r.key, rec.key) || within(rec.key, r.key)));
  return other ? `also named by another worktree or session (${other.worktree ?? 'worktree not known'})` : null;
}

function placeReason(rec, ctx) {
  const { key } = rec;
  if (fs.lstatSync(rec.dir).isSymbolicLink()) return 'the folder is itself a link';
  if (!fs.lstatSync(rec.dir).isDirectory()) return 'not a folder';
  if (keyOf(rec.dir) !== key) return 'the path now leads to another folder than the recorded one';
  if (path.parse(rec.dir).root === rec.dir || keyOf(path.parse(rec.dir).root) === key) return 'a drive root';
  if (key.includes('/.git/')) return 'inside a Git folder';
  for (const [p, what] of [[os.homedir(), 'the home folder'], [dataDir(ctx.env), 'the Doctrine data folder'], [ROOT, 'Doctrine itself'], [process.cwd(), 'the current folder']]) {
    if (within(keyOf(p), key)) return `it is or holds ${what}`;
  }
  if (CACHE_NAME.test(key) || ctx.shared.some((s) => within(key, s) || within(s, key))) return 'a shared cache';
  if (ctx.worktrees.some((w) => within(keyOf(w.path), key))) return 'it holds a worktree';
  return null;
}

/** Inside a work tree only an ignored folder without a tracked file counts as output. */
function gitReason(rec, run) {
  for (let at = path.dirname(rec.dir); ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) {
      const tracked = run('git', ['--literal-pathspecs', 'ls-files', '--', rec.dir], { cwd: at });
      if (!tracked.ok) return 'Git could not list the tracked files there';
      if (tracked.out) return 'it holds a tracked file';
      return run('git', ['check-ignore', '-q', '--', rec.dir], { cwd: at }).ok ? null : 'inside a work tree that does not ignore it';
    }
    if (path.dirname(at) === at) return null;
  }
}

/** Walk without following a link: { bytes } or { reason }. */
export function scan(rec) {
  let bytes = 0;
  const stack = [rec.dir];
  try {
    const names = fs.readdirSync(rec.dir);
    if (names.length && !rec.partial && !names.some((n) => SIGNS.includes(n))) return { reason: 'nothing in it shows that a build tool made it' };
    while (stack.length) {
      const at = stack.pop();
      const entries = fs.readdirSync(at, { withFileTypes: true });
      const has = new Set(entries.map((e) => e.name.toLowerCase()));
      if (has.has('.git') || (has.has('head') && has.has('objects') && has.has('refs'))) return { reason: `it holds a Git repository (${at})` };
      for (const e of entries) {
        const p = path.join(at, e.name);
        if (e.isSymbolicLink()) {
          if (!within(keyOf(path.resolve(at, fs.readlinkSync(p))), rec.key)) return { reason: `a link leads out of it (${p})` };
        } else if (e.isDirectory()) stack.push(p);
        else bytes += fs.lstatSync(p).size;
      }
    }
  } catch (e) {
    return { reason: `it could not be read completely (${e.code ?? e.message})` };
  }
  return { bytes };
}

/** A merged pull request of the branch into the base: with this head, or for a branch that is gone, merged after `since`. */
function mergedPull(rec, ctx, { head, since }) {
  const r = ctx.run('gh', ['pr', 'list', '--state', 'merged', '--head', rec.branch, '--base', ctx.base, '--json', 'headRefOid,mergedAt,isCrossRepository'], { cwd: ctx.repo });
  if (!r.ok) return false;
  try {
    return JSON.parse(r.out).some((p) => !p.isCrossRepository && (head ? p.headRefOid === head : Date.parse(p.mergedAt) > since));
  } catch { return false; }
}

/** The branch must be merged now, and a worktree that still exists must be the one being retired, clean and unlocked. */
function mergeReason(rec, ctx) {
  if (!rec.worktree || !rec.branch) return 'its worktree or branch is not known';
  if (!rec.linked) return 'made from the main checkout, which is not retired';
  if (!ctx.fresh) return 'the remote could not be asked now';
  const live = ctx.worktrees.find((w) => keyOf(w.path) === keyOf(rec.worktree));
  let head = null;
  if (live) {
    if (!ctx.retiring.has(keyOf(live.path))) return 'its worktree is still there and is not being retired';
    if (live.primary || live.locked) return 'its worktree is locked or the main checkout';
    if (live.branch !== rec.branch) return `its worktree is now on another branch than ${rec.branch}`;
    const st = ctx.run('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: live.path });
    if (!st.ok || st.out) return 'its worktree holds uncommitted work';
    head = live.head;
  } else {
    if (fs.existsSync(rec.worktree)) return 'its worktree folder still exists';
    if (ctx.worktrees.some((w) => w.branch === rec.branch)) return 'its branch is checked out in another worktree';
    const tip = ctx.run('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${rec.branch}`], { cwd: ctx.repo });
    if (tip.ok) head = tip.out;
  }
  const byMerge = head && shownMerged(ctx.run, { head, branch: rec.branch }, { repo: ctx.repo, integration: ctx.integration, useGh: false });
  if (byMerge || mergedPull(rec, ctx, { head, since: rec.at })) return null;
  return `${rec.branch} is not shown as merged into ${ctx.integration}`;
}

const plain = (t) => t.replace(/\\+/g, '/').replace(/(^|[\s"'=])\/([a-z])\//gim, '$1$2:/');
const names = (t, key) => (process.platform === 'linux' ? plain(t) : plain(t).toLowerCase()).includes(key);

/** Command lines, and where the system tells it the open files and current folders, of the other processes. */
export function processText(run) {
  if (process.platform === 'win32') {
    const script = `Get-CimInstance Win32_Process | Where-Object ProcessId -ne ${process.pid} | ForEach-Object { "$($_.ExecutablePath) $($_.CommandLine)" }`;
    return run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]);
  }
  const lines = run('ps', ['-axww', '-o', 'command=']);
  if (!lines.ok || process.platform !== 'linux') {
    const open = lines.ok ? run('lsof', ['-nPw', '-F', 'n']) : lines;
    return { ok: open.ok, out: `${lines.out}\n${open.out}` };
  }
  const links = [];
  const read = (p) => { try { links.push(fs.readlinkSync(p)); } catch { /* ended, or another user's */ } };
  for (const pid of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid)) {
    read(`/proc/${pid}/cwd`);
    read(`/proc/${pid}/exe`);
    let fds = [];
    try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { /* as above */ }
    fds.forEach((fd) => read(`/proc/${pid}/fd/${fd}`));
  }
  return { ok: true, out: `${lines.out}\n${links.join('\n')}` };
}

/** Every lease and holder file under the hardware lock's folder, read as text. */
export function leaseText(root) {
  if (!fs.existsSync(root)) return { ok: true, out: '' };
  try {
    const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.json'));
    const out = files.map((e) => {
      try {
        return fs.readFileSync(path.join(e.parentPath, e.name), 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') return ''; // released while reading
        throw error;
      }
    });
    return { ok: true, out: out.join('\n') };
  } catch (e) {
    return { ok: false, out: e.message };
  }
}

function useReason(rec, ctx) {
  const leases = ctx.leases();
  if (!leases.ok) return 'the hardware leases could not be read';
  if (names(leases.out, rec.key)) return 'a hardware lease names it';
  const processes = ctx.processes();
  if (!processes.ok || !processes.out.trim()) return 'the running processes could not be listed';
  return names(processes.out, rec.key) ? 'a running process uses it' : null;
}

/** { reason } to keep the folder, or { bytes } when every condition holds. */
export function judge(rec, records, ctx) {
  if (!rec.created) return { reason: 'it existed before this worktree named it' };
  const reason = sharedWith(rec, records) ?? placeReason(rec, ctx) ?? mergeReason(rec, ctx) ?? gitReason(rec, ctx.run);
  if (reason) return { reason };
  const content = scan(rec);
  if (content.reason) return content;
  const used = useReason(rec, ctx);
  return used ? { reason: used } : content;
}
