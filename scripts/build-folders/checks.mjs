// What must hold before a recorded build folder may be deleted. Each check returns the reason to keep the folder, or
// null. Anything that cannot be checked is a reason to keep it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir } from '../hooks/lib/data-dir.mjs';
import { ended, isOwn, keyOf, near, plain, within } from '../hooks/lib/build-record.mjs';
import { programPath, withoutGitLocation } from '../lib/helpers.mjs';
import { shownMerged } from '../retire/inspect.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MARKER = 'CACHEDIR.TAG';
/** Cargo writes this file only into a target folder that it makes itself, never into one that is already there. */
const CARGO_MARKER = /^Signature: 8a477f597d28d172789f06886806bc55\r?\n# This file is a cache directory tag created by cargo\./;
const CACHE_VARIABLES = [
  'CARGO_HOME', 'RUSTUP_HOME', 'SCCACHE_DIR', 'CCACHE_DIR', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR',
  'CARGO_BUILD_BUILD_DIR', 'GOCACHE',
  'GOMODCACHE', 'GRADLE_USER_HOME', 'NUGET_PACKAGES', 'npm_config_cache', 'PIP_CACHE_DIR', 'UV_CACHE_DIR', 'HF_HOME',
  'XDG_CACHE_HOME', 'VCPKG_DEFAULT_BINARY_CACHE',
];
const CACHE_NAME = /\/(?:\.cargo|\.rustup|\.?sccache|\.?ccache|\.npm|\.pnpm-store|\.gradle|\.m2|\.nuget|\.cache)(?:\/|$)/i;

const text = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

/** The output folders the Cargo configuration beside `dir` names. */
const configured = (dir, cargo = path.join(dir, '.cargo')) => ['config.toml', 'config']
  .flatMap((name) => [...text(path.join(cargo, name)).matchAll(/\b(?:target|build)-dir["']?\s*=\s*["']([^"'\n]+)["']/g)])
  .map((m) => keyOf(path.resolve(dir, m[1])));
const upwards = (dir) => (path.dirname(dir) === dir ? [dir] : [dir, ...upwards(path.dirname(dir))]);

/** The `Shared cache:` and `Build root:` lines of storage.md. `stop`: why nothing may be deleted on this reading. */
export function readStorage(file = path.join(ROOT, 'local-paths', 'storage.md')) {
  const lists = { 'shared cache': [], 'build root': [] };
  if (!fs.existsSync(file)) return { lists, state: `not read: ${file} does not exist`, stop: `${file} does not exist, so neither the build root nor the shared caches are known; give --storage <file>` };
  const unread = [];
  for (const line of text(file).split(/\r?\n/).filter((l) => /shared cache|build root/i.test(l))) {
    const m = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(shared cache|build root):\s*`/i.exec(line);
    const paths = [...line.matchAll(/`([^`]+)`/g)].map((p) => p[1]);
    if (m && paths.length && paths.every((p) => path.isAbsolute(p))) lists[m[1].toLowerCase()].push(...paths);
    else unread.push(line.trim());
  }
  const meant = unread.find((l) => /(?:shared cache|build root)s?\W*:/i.test(l));
  const state = `read: ${lists['shared cache'].length} shared caches, ${lists['build root'].length} build roots${unread.map((l) => `; not understood: ${l}`).join('')}`;
  return { lists, state, stop: meant && `${file} has a line that cannot be read as a label and absolute paths in backticks: ${meant}` };
}

/** What storage.md and the environment say: folders several checkouts use, and the build root. */
export function sharedFolders(env, lists) {
  const cargoHome = path.resolve(env.CARGO_HOME || path.join(os.homedir(), '.cargo'));
  const keys = (list) => list.filter((p) => p && path.isAbsolute(p)).map(keyOf);
  return { caches: [...keys([...CACHE_VARIABLES.map((name) => env[name]), ...lists['shared cache']]), ...configured(path.dirname(cargoHome), cargoHome)], buildRoots: keys(lists['build root']) };
}

/**
 * One work tree may use the folder. Another one is seen when a command there named the folder, one inside it or one
 * around it, when a command there named a folder that could not be read, or when its Cargo configuration names it.
 */
export function sharedWith(rec, records, ctx) {
  const owner = (r) => r.worktree ?? r.session;
  const other = records.find((r) => !r.unknown && owner(r) !== owner(rec) && near(r.key, rec.key));
  if (other) return `also named by another worktree or session (${other.worktree ?? 'worktree not known'})`;
  if (rec.branches) return 'its worktree used it on more than one branch';
  // The folder did not exist before its record, so only a later command can mean it.
  const unknown = records.find((r) => r.unknown && !ended(r) && (!r.worktree || r.worktree !== rec.worktree) && r.at >= rec.at);
  if (unknown) return `${unknown.worktree ?? 'a work tree that is not known'} built into a folder that could not be read from its command, maybe this one (${unknown.file})`;
  const trees = new Set(otherTrees(rec, records, ctx).flatMap(upwards));
  if (rec.worktree) upwards(path.dirname(rec.worktree)).forEach((p) => trees.add(p));
  const by = [...trees].find((p) => configured(p).some((key) => near(key, rec.key)));
  return by ? `the Cargo configuration in ${by} names it` : null;
}

/** The other work trees that are there: of this repository, and every one a record names. */
function otherTrees(rec, records, ctx) {
  const known = [...ctx.worktrees.map((w) => w.path), ...records.map((r) => r.worktree)].filter((p) => p && fs.existsSync(p));
  const own = rec.worktree && keyOf(rec.worktree);
  return [...new Map(known.map((p) => [keyOf(p), p])).values()].filter((p) => keyOf(p) !== own);
}

const SETTINGS_BYTES = 1024 * 1024;
/** Files Git ignores, such as `.env` or `.vscode/settings.json`: at the top of an ignored place, not inside output folders. */
function ignoredFiles(tree, listed) {
  return listed.split('\0').filter(Boolean).flatMap((name) => {
    const at = path.join(tree, name);
    if (!name.endsWith('/')) return [at];
    if (!path.basename(at).startsWith('.')) return [];
    return fs.readdirSync(at, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(at, e.name));
  }).filter((file) => fs.lstatSync(file).isFile() && fs.statSync(file).size <= SETTINGS_BYTES);
}

/** A script or setting in another work tree that names the folder by its path below the build root. */
function namedInFiles(rec, records, ctx) {
  const root = rootOf(rec, ctx);
  const parts = keyOf(rec.dir).slice(root.length).split('/').filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // Read by git as POSIX and by JavaScript: only a doubled backslash means one in both.
  const pattern = `[\\\\/"'\`]${parts.join('[\\\\/]+')}([^A-Za-z0-9_.-]|$)`;
  for (const tree of otherTrees(rec, records, ctx)) {
    const git = (...args) => spawnSync(programPath('git'), args, { cwd: tree, env: withoutGitLocation(), encoding: 'utf8', timeout: 120000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    const found = git('grep', '--untracked', '-I', '-l', '-i', '-E', '-e', pattern);
    if (found.status === 0) return `a file in another worktree names it (${path.join(tree, found.stdout.split('\n')[0])})`;
    const ignored = found.status === 1 ? git('ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory') : found;
    if (ignored.status !== 0) return `the files of another worktree could not be searched (${tree})`;
    const file = ignoredFiles(tree, ignored.stdout).find((f) => new RegExp(pattern, 'i').test(fs.readFileSync(f, 'utf8')));
    if (file) return `a file in another worktree names it (${file})`;
  }
  return null;
}

/**
 * The configured build root that holds the folder. A root that is a whole drive, or holds the home folder or a worktree, sets nothing apart.
 */
function rootOf(rec, ctx) {
  return ctx.shared.buildRoots.find((r) => rec.key !== r && within(rec.key, r) && !tooWide(r, ctx));
}
const tooWide = (root, ctx) => path.dirname(root) === root || root === keyOf(path.parse(root).root)
  || [os.homedir(), ...ctx.worktrees.map((w) => w.path)].some((p) => within(keyOf(p), root));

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
  if (!buildRoots.length) return 'no build root is configured in local-paths/storage.md';
  if (buildRoots.some((r) => within(r, key))) return 'it is or holds the build root';
  if (!buildRoots.some((r) => within(key, r))) return 'outside the build root that local-paths/storage.md names';
  if (!rootOf(rec, ctx)) return 'the build root that local-paths/storage.md names is a drive, or holds a worktree or the home folder';
  const tree = upwards(path.dirname(rec.dir)).find((p) => fs.existsSync(path.join(p, '.git')));
  return tree ? `inside another work tree (${tree}), whose own builds may use it` : null;
}

const CARGO_FILES = new Set(['cachedir.tag', '.rustc_info.json', '.rustdoc_fingerprint.json', '.future-incompat-report.json', '.doctrine-owner']);
const CARGO_FOLDERS = new Set(['debug', 'release', 'doc', 'package', 'tmp', 'build', 'cargo-timings', 'criterion', 'nextest']);
const SOURCE = /^(?:cargo\.toml|cmakelists\.txt|package\.json|pyproject\.toml|go\.mod|makefile|readme.*|notes.*)$|\.(?:rs|c|cc|cpp|cxx|h|hpp|cs|go|py|js|mjs|jsx|ts|tsx|java|kt|swift|sh|ps1|sql|md|ipynb)$/i;
/** Where Cargo itself puts sources: packages it unpacks, what build scripts write, and the pages of rustdoc. */
const UNPACKED = /^package\/[^/]+-\d[^/]*\/|^(?:[^/]+\/){1,2}build\/(?:[^/]+\/){1,2}out\/|^(?:[^/]+\/)?doc\/(?:.*\.js$|static\.files\/)/;

/** True when Cargo's own marker lies at the top of the folder. */
function marked(dir) {
  const file = path.join(dir, MARKER);
  return Boolean(fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) && CARGO_MARKER.test(fs.readFileSync(file, 'utf8'));
}

/** The first entry at the top of the folder that Cargo did not make, or undefined. */
function foreign(rec, entries) {
  const list = (dir) => fs.readdirSync(dir, { withFileTypes: true });
  const made = (dir) => list(dir).some((e) => ['.fingerprint', '.cargo-lock'].includes(e.name));
  return entries.find((e) => {
    const dir = path.join(rec.dir, e.name);
    if (e.isSymbolicLink()) return false; // judged by where it leads
    if (!e.isDirectory()) return !CARGO_FILES.has(e.name.toLowerCase());
    if (['.rustc_info.json', 'CMakeCache.txt', MARKER].some((n) => fs.existsSync(path.join(dir, n)))) return true; // a build of its own
    return !CARGO_FOLDERS.has(e.name) && !made(dir) && !list(dir).some((sub) => sub.isDirectory() && made(path.join(dir, sub.name)));
  })?.name;
}

/** Walk without following a link: { bytes } or { reason }. */
export function scan(rec) {
  let bytes = 0;
  const stack = [rec.dir];
  try {
    const top = fs.readdirSync(rec.dir, { withFileTypes: true });
    // A deletion takes the marker last, so what an earlier run left either has it or is empty.
    if (!marked(rec.dir) && !(rec.partial && !top.length)) return { reason: 'it has no marker (CACHEDIR.TAG) that shows Cargo made it' };
    const name = !rec.partial && foreign(rec, top);
    if (name) return { reason: `it holds something the build tool did not make (${name})` };
    while (stack.length) {
      const at = stack.pop();
      const entries = fs.readdirSync(at, { withFileTypes: true });
      const has = new Set(entries.map((e) => e.name.toLowerCase()));
      if (has.has('.git') || (has.has('head') && has.has('objects') && has.has('refs'))) return { reason: `it holds a Git repository (${at})` };
      for (const e of entries) {
        const p = path.join(at, e.name);
        if (SOURCE.test(e.name) && !e.isDirectory() && !UNPACKED.test(path.relative(rec.dir, p).replace(/\\/g, '/'))) return { reason: `it holds source (${p})` };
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

const names = (t, key) => plain(t).includes(key);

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
  const end = plain(String(lease?.reason ?? ''));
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
  const reason = sharedWith(rec.partial ? { ...rec, key: rec.was } : rec, records, ctx) ?? mergeReason(rec, ctx);
  if (reason) return { reason };
  const content = scan(rec);
  if (content.reason) return content;
  const used = (rec.partial ? null : namedInFiles(rec, records, ctx)) ?? useReason(rec, ctx);
  return used ? { reason: used } : content;
}
