// What must hold before a recorded build folder may be deleted. Each check returns the reason to keep the folder, or
// null. Anything that cannot be checked is a reason to keep it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir } from '../hooks/lib/data-dir.mjs';
import { isOwn, keyOf, within } from '../hooks/lib/build-record.mjs';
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

/** The target folder a Cargo configuration beside `dir` names, if any. */
function configured(dir) {
  return ['config.toml', 'config'].map((name) => /^[^\n]*\btarget-dir\s*=\s*["']([^"'\n]+)["']/m.exec(text(path.join(dir, '.cargo', name)))?.[1])
    .filter(Boolean).map((p) => keyOf(path.resolve(dir, p)));
}
const upwards = (dir) => (path.dirname(dir) === dir ? [dir] : [dir, ...upwards(path.dirname(dir))]);

/** What this computer's storage.md and environment say: folders several checkouts use, and the build root. */
export function sharedFolders(env = process.env, storage = path.join(ROOT, 'local-paths', 'storage.md')) {
  const cargoHome = env.CARGO_HOME || path.join(os.homedir(), '.cargo');
  const home = /^\s*target-dir\s*=\s*["']([^"']+)["']/m.exec(text(path.join(cargoHome, 'config.toml')))?.[1];
  const listed = (label) => [...text(storage).matchAll(new RegExp(`^${label}:\\s*\`([^\`]+)\``, 'gim'))].map((m) => m[1]);
  const keys = (list) => list.filter((p) => p && path.isAbsolute(p)).map(keyOf);
  return { caches: keys([...CACHE_VARIABLES.map((name) => env[name]), home, ...listed('Shared cache')]), buildRoots: keys(listed('Build root')) };
}

/**
 * One work tree may use the folder. Another one is seen when a command there named the folder, one inside it or one
 * around it, when a command there named a folder that could not be read, or when its Cargo configuration names it.
 */
function sharedWith(rec, records, ctx) {
  const owner = (r) => r.worktree ?? r.session;
  const near = (key) => within(key, rec.key) || within(rec.key, key);
  const other = records.find((r) => !r.unknown && owner(r) !== owner(rec) && near(r.key));
  if (other) return `also named by another worktree or session (${other.worktree ?? 'worktree not known'})`;
  if (rec.branches) return 'its worktree used it on more than one branch';
  const live = (r) => r.worktree && r.worktree !== rec.worktree && fs.existsSync(r.worktree);
  const unknown = records.find((r) => r.unknown && r.repo === rec.repo && r.at >= rec.at && live(r));
  if (unknown) return `${unknown.worktree} built into a folder that could not be read from its command, maybe this one (${unknown.file})`;
  const trees = new Set([...ctx.worktrees.map((w) => w.path), ...records.filter(live).map((r) => r.worktree)].filter((p) => !rec.worktree || keyOf(p) !== keyOf(rec.worktree)).flatMap(upwards));
  if (rec.worktree) upwards(path.dirname(rec.worktree)).forEach((p) => trees.add(p));
  const by = [...trees].find((p) => configured(p).some(near));
  return by ? `the Cargo configuration in ${by} names it` : null;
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
  if (CACHE_NAME.test(key) || ctx.shared.caches.some((s) => within(key, s) || within(s, key))) return 'a shared cache';
  if (ctx.worktrees.some((w) => within(keyOf(w.path), key))) return 'it holds a worktree';
  const { buildRoots } = ctx.shared;
  if (buildRoots.some((r) => within(r, key))) return 'it is or holds the build root';
  if (buildRoots.length && !buildRoots.some((r) => within(key, r))) return 'outside the build root that local-paths/storage.md names';
  const tree = upwards(path.dirname(rec.dir)).find((p) => fs.existsSync(path.join(p, '.git')));
  return tree ? `inside another work tree (${tree}), whose own builds may use it` : null;
}

const CARGO_FILES = new Set(['cachedir.tag', '.rustc_info.json', '.rustdoc_fingerprint.json', '.future-incompat-report.json', '.doctrine-owner']);
const CARGO_FOLDERS = new Set(['debug', 'release', 'doc', 'package', 'tmp', 'build', 'cargo-timings', 'criterion', 'nextest']);
/** At the top of a CMake or `--record` folder, whose other names are not known beforehand. */
const PROJECT_FILE = /^(?:cargo\.toml|cmakelists\.txt|package\.json|pyproject\.toml|go\.mod|readme.*|notes.*)$|\.(?:rs|c|cc|cpp|cxx|cs|go|py|ts|md|ipynb)$/i;

/** The first entry at the top of the folder that the build tool did not make, or undefined. */
function foreign(rec, entries) {
  const list = (dir) => fs.readdirSync(dir, { withFileTypes: true });
  const own = (dir) => list(dir).some((e) => ['.fingerprint', '.cargo-lock'].includes(e.name));
  const cargo = !rec.by && !entries.some((e) => e.name === 'CMakeCache.txt');
  return entries.find((e) => {
    const dir = path.join(rec.dir, e.name);
    if (e.isSymbolicLink()) return false; // judged by where it leads
    if (!cargo) return e.isDirectory() ? /^(?:src|sources?)$/i.test(e.name) && !fs.existsSync(path.join(dir, 'CMakeFiles')) : PROJECT_FILE.test(e.name);
    if (!e.isDirectory()) return !CARGO_FILES.has(e.name.toLowerCase());
    if (['.rustc_info.json', 'CMakeCache.txt'].some((n) => fs.existsSync(path.join(dir, n)))) return true; // a build of its own
    return !CARGO_FOLDERS.has(e.name) && !own(dir) && !list(dir).some((sub) => sub.isDirectory() && own(path.join(dir, sub.name)));
  })?.name;
}

/** Walk without following a link: { bytes } or { reason }. */
export function scan(rec) {
  let bytes = 0;
  const stack = [rec.dir];
  try {
    const top = fs.readdirSync(rec.dir, { withFileTypes: true });
    if (top.length && !rec.partial) {
      if (!top.some((e) => SIGNS.includes(e.name))) return { reason: 'nothing in it shows that a build tool made it' };
      const name = foreign(rec, top);
      if (name) return { reason: `it holds something the build tool did not make (${name})` };
    }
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

/** A merged pull request of the branch into the base: with this head, or, when the branch is gone, holding the last recorded one. */
function mergedPull(rec, ctx, head) {
  const r = ctx.run('gh', ['pr', 'list', '--state', 'merged', '--head', rec.branch, '--base', ctx.base, '--json', `headRefOid,isCrossRepository${head ? '' : ',commits'}`], { cwd: ctx.repo });
  if (!r.ok) return false;
  try {
    return JSON.parse(r.out).some((p) => !p.isCrossRepository && (head ? p.headRefOid === head : Boolean(rec.head) && p.commits.some((c) => c.oid === rec.head)));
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
  if (byMerge || mergedPull(rec, ctx, head)) return null;
  if (!head) return `${rec.branch} is gone, and no merged pull request into ${ctx.base} holds the commit it was built from`;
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

/** The text of every lease, holder and waiter file under the hardware lock's folder; none without Hardware Lock. */
export function leaseText(root) {
  if (!fs.existsSync(root)) return { ok: true, files: [] };
  try {
    const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.json'));
    return { ok: true, files: files.map((e) => {
      try {
        return fs.readFileSync(path.join(e.parentPath, e.name), 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') return ''; // released while reading
        throw error;
      }
    }) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** Hardware Lock keeps only the start of a command, so a text that ends inside the path counts, and so does the holder. */
function leaseReason(rec, file) {
  if (names(file, rec.key)) return 'a hardware lease names it';
  let lease;
  try { lease = JSON.parse(file); } catch { return null; }
  const users = (rec.users ?? []).map((u) => u.split('/'));
  if (users.some(([session, agent]) => session && lease?.sessionId === session && (lease.shared || (lease.agentId ?? '') === agent))) return 'a session that built into it holds or waits for a hardware lease';
  const said = plain(String(lease?.reason ?? ''));
  const end = process.platform === 'linux' ? said : said.toLowerCase();
  for (let n = rec.key.length - 1; n > 3; n -= 1) if (end.endsWith(rec.key.slice(0, n))) return 'a hardware lease whose text is cut short may name it';
  return null;
}

function useReason(rec, ctx) {
  const leases = ctx.leases();
  if (!leases.ok) return 'the hardware leases could not be read';
  const leased = leases.files.map((f) => leaseReason(rec, f)).find(Boolean);
  if (leased) return leased;
  const processes = ctx.processes();
  if (!processes.ok || !processes.out.trim()) return 'the running processes could not be listed';
  return names(processes.out, rec.key) ? 'a running process uses it' : null;
}

/** { reason } to keep the folder, or { bytes } when every condition holds. */
export function judge(rec, records, ctx) {
  if (!rec.created) return { reason: 'it existed before this worktree named it' };
  const place = placeReason(rec, ctx);
  if (place) return { reason: place };
  if (!isOwn(rec)) return { reason: 'not known to be the folder the recorded command made' };
  const reason = sharedWith(rec, records, ctx) ?? mergeReason(rec, ctx);
  if (reason) return { reason };
  const content = scan(rec);
  if (content.reason) return content;
  const used = useReason(rec, ctx);
  return used ? { reason: used } : content;
}
