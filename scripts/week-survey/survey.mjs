// The end-of-week survey (skills/dispatch/usage.md#end-of-week-cleanup): read-only facts that root needs before its
// cleanup steps. Each section is independent: a failure in one is reported in that section and the rest still run.
// Every function returns a Result ({ ok, value } or { ok: false, error }); none throws. Git runs through an injected
// `run(cmd, args, { cwd })` (the retire step's runCommand shape), so tests can supply their own.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { main as retireMain, runCommand } from '../retire.mjs';
import { listWorktrees } from '../retire/inspect.mjs';

export const SCHEMA = 'week-survey/1';
export const DEFAULT_MAX = 50;
export const MAX_LIMIT = 500;
export const MEMORY_PRUNE_AT = 50;
const MEMORY_MAX_BYTES = 1024 * 1024;
const RECORD_MAX_BYTES = 64 * 1024;
const PROCESS_MAX = 100;
const SIZE_MAX_ENTRIES = 200000;

export const ok = (value) => ({ ok: true, value });
export const err = (error) => ({ ok: false, error: String(error).slice(0, 300) });

const OPTIONS = {
  repo: { type: 'string', multiple: true },
  drive: { type: 'string', multiple: true },
  remote: { type: 'string' },
  'process-record': { type: 'string' },
  'memory-index': { type: 'string' },
  max: { type: 'string' },
  help: { type: 'boolean' },
};

/** Parse the CLI arguments into options; `help` short-circuits everything else. */
export function parseOptions(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: false });
  } catch (e) {
    return err(`usage: ${e.message}`);
  }
  const v = parsed.values;
  if (v.help) return ok({ help: true });
  const max = v.max === undefined ? DEFAULT_MAX : Number(v.max);
  if (!Number.isInteger(max) || max < 1 || max > MAX_LIMIT) return err(`--max must be an integer from 1 to ${MAX_LIMIT}`);
  if (!v.repo?.length) return err('give at least one --repo <checkout>');
  return ok({
    help: false,
    repos: v.repo.map((r) => path.resolve(r)),
    drives: v.drive?.map((d) => path.resolve(d)) ?? null,
    remote: v.remote ?? 'origin',
    processRecord: v['process-record'] ? path.resolve(v['process-record']) : null,
    memoryIndex: v['memory-index'] ? path.resolve(v['memory-index']) : null,
    max,
  });
}

/** Keep at most `max` items and say how many there were. */
export function bounded(items, max) {
  return { total: items.length, items: items.slice(0, max), truncated: items.length > max };
}

/** Turn a Result into the JSON section shape. */
export function section(result) {
  return result.ok ? { status: 'ok', ...result.value } : { status: 'error', error: result.error };
}

/** Read a file whose size is capped; a larger file is an error, not a truncated read. */
export function readBounded(file, maxBytes) {
  try {
    const size = fs.statSync(file).size;
    if (size > maxBytes) return err(`${file} is ${size} bytes, above the ${maxBytes} byte limit`);
    return ok(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return err(`cannot read ${file}: ${e.code ?? e.message}`);
  }
}

const gitLines = (run, repo, args) => {
  const r = run('git', args, { cwd: repo });
  return r.ok ? ok(r.out.split(/\r?\n/).filter(Boolean)) : err(`git ${args[0]} failed: ${r.out.split('\n')[0]}`);
};

const gitCount = (run, repo, args) => {
  const r = run('git', args, { cwd: repo });
  const n = Number(r.out);
  return r.ok && Number.isInteger(n) ? ok(n) : err(`git ${args[0]} failed: ${r.out.split('\n')[0]}`);
};

/** The integration ref: <remote>/HEAD when it is set, else <remote>/main; it must resolve. */
export function integrationRef(run, repo, remote) {
  const head = run('git', ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`], { cwd: repo });
  const ref = head.ok && head.out ? head.out : `${remote}/main`;
  const check = run('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repo });
  return check.ok ? ok(ref) : err(`integration ref ${ref} does not resolve; fetch ${remote} or set its HEAD`);
}

/**
 * Local branches with commits no remote has (unpushed), and branches with commits the integration ref lacks
 * (unreviewed: no review gate has landed them yet; review records live outside git, so this is the best git-only
 * signal).
 */
export function branchReport(run, repo, remote, max) {
  const integ = integrationRef(run, repo, remote);
  if (!integ.ok) return integ;
  const heads = gitLines(run, repo, ['for-each-ref', '--format=%(refname:short)%09%(objectname)', 'refs/heads']);
  if (!heads.ok) return heads;
  const unpushed = [];
  const unreviewed = [];
  for (const line of heads.value) {
    const [branch, sha] = line.split('\t');
    if (!branch || !sha || branch === integ.value.split('/').slice(1).join('/')) continue;
    const notRemote = gitCount(run, repo, ['rev-list', '--count', sha, '--not', `--remotes=${remote}`]);
    if (!notRemote.ok) return notRemote;
    if (notRemote.value > 0) unpushed.push({ branch, commits: notRemote.value });
    const ahead = gitCount(run, repo, ['rev-list', '--count', `${integ.value}..${sha}`]);
    if (!ahead.ok) return ahead;
    if (ahead.value > 0) unreviewed.push({ branch, commits: ahead.value });
  }
  return ok({
    integration: integ.value,
    localBranches: heads.value.length,
    unpushed: bounded(unpushed, max),
    unreviewed: bounded(unreviewed, max),
  });
}

/** The retire step's sweep, dry-run and offline: it reports what it would remove and removes nothing. */
export function sweepReport(repo, max, cwd) {
  const r = retireMain(['--sweep', '--checkout', repo, '--dry-run', '--no-fetch', '--no-gh'], runCommand, cwd);
  if (r.code === 2) return err(r.out);
  let value;
  try {
    value = JSON.parse(r.out);
  } catch {
    return err('retire sweep printed no JSON');
  }
  const records = Array.isArray(value.records) ? value.records : [];
  const counts = {};
  for (const rec of records) counts[rec.status] = (counts[rec.status] ?? 0) + 1;
  const wouldFree = records.filter((x) => x.status === 'would retire').reduce((n, x) => n + (x.bytes ?? 0), 0);
  return ok({
    counts,
    wouldFreeBytes: wouldFree,
    records: bounded(records.map((x) => ({ path: x.path, status: x.status, reason: x.reason ?? null, bytes: x.bytes ?? null })), max),
  });
}

/** Total size of a tree without following links; stops after maxEntries and says so. */
export function boundedSize(root, maxEntries = SIZE_MAX_ENTRIES) {
  let bytes = 0;
  let entries = 0;
  const stack = [root];
  while (stack.length) {
    if (entries >= maxEntries) return { bytes, entries, truncated: true };
    const cur = stack.pop();
    entries += 1;
    let st;
    try {
      st = fs.lstatSync(cur);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      let names = [];
      try {
        names = fs.readdirSync(cur);
      } catch {
        names = [];
      }
      for (const n of names) stack.push(path.join(cur, n));
    } else if (st.isFile()) {
      bytes += st.size;
    }
  }
  return { bytes, entries, truncated: false };
}

/** Each worktree of the repository with its size; a missing directory is reported as missing, not skipped. */
export function worktreeReport(run, repo, max) {
  const list = listWorktrees(run, repo);
  if (!list.ok) return err(list.error);
  const rows = list.value.map((w) => {
    const base = { path: w.path, branch: w.branch, primary: w.primary, locked: w.locked };
    if (!w.path || !fs.existsSync(w.path)) return { ...base, missing: true, bytes: 0, entries: 0, truncated: false };
    return { ...base, missing: false, ...boundedSize(w.path) };
  });
  const total = rows.reduce((n, r) => n + r.bytes, 0);
  return ok({ bytesTotal: total, ...bounded(rows, max) });
}

/** Whether a process id is alive; signal 0 sends nothing. EPERM means it exists but is not ours: alive. */
export function defaultIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/**
 * The processes root recorded starting ({ "processes": [{ "pid", "purpose" }] } or a bare array), each with whether it
 * is still alive. Nothing is stopped here: stopping is root's step under process cleanup.
 */
export function processReport(file, max, isAlive = defaultIsAlive) {
  const text = readBounded(file, RECORD_MAX_BYTES);
  if (!text.ok) return text;
  let data;
  try {
    data = JSON.parse(text.value);
  } catch {
    return err('process record is not JSON');
  }
  const list = Array.isArray(data) ? data : data?.processes;
  if (!Array.isArray(list)) return err('process record must be an array or { "processes": [...] }');
  const entries = list.slice(0, PROCESS_MAX).map((e) => {
    if (!Number.isInteger(e?.pid) || e.pid <= 0) return { pid: e?.pid ?? null, purpose: e?.purpose ?? null, valid: false, alive: null };
    return { pid: e.pid, purpose: typeof e.purpose === 'string' ? e.purpose.slice(0, 200) : null, valid: true, alive: isAlive(e.pid) };
  });
  return ok({ alive: entries.filter((e) => e.alive === true).length, ...bounded(entries, max), total: list.length });
}

/** The memory index (MEMORY.md): one entry per `- [` line; pruning is due above MEMORY_PRUNE_AT entries. */
export function memoryReport(file) {
  const text = readBounded(file, MEMORY_MAX_BYTES);
  if (!text.ok) return text;
  const entries = text.value.split(/\r?\n/).filter((l) => /^\s*-\s+\[/.test(l)).length;
  return ok({ entries, pruneAt: MEMORY_PRUNE_AT, pruneDue: entries > MEMORY_PRUNE_AT });
}

/** Free and total space of the volume holding each path. */
export function diskReport(paths) {
  return paths.map((p) => {
    try {
      const s = fs.statfsSync(p);
      return { path: p, status: 'ok', freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) };
    } catch (e) {
      return { path: p, status: 'error', error: String(e.code ?? e.message).slice(0, 300) };
    }
  });
}

/** Run every section and build the report. `deps` may inject `run` (git), `cwd` and `isAlive` (tests use them). */
export function survey(opts, deps = {}) {
  const run = deps.run ?? runCommand;
  const cwd = deps.cwd ?? process.cwd();
  const repositories = opts.repos.map((repo) => ({
    path: repo,
    branches: section(branchReport(run, repo, opts.remote, opts.max)),
    retireSweep: section(sweepReport(repo, opts.max, cwd)),
    worktrees: section(worktreeReport(run, repo, opts.max)),
  }));
  const processes = opts.processRecord ? section(processReport(opts.processRecord, opts.max, deps.isAlive)) : { status: 'not-given' };
  const memoryIndex = opts.memoryIndex ? { path: opts.memoryIndex, ...section(memoryReport(opts.memoryIndex)) } : { status: 'not-given' };
  const drives = opts.drives ?? [...new Set(opts.repos.map((r) => path.parse(r).root))];
  const disk = diskReport(drives);
  const sections = [
    ...repositories.flatMap((r) => [r.branches, r.retireSweep, r.worktrees]),
    processes,
    memoryIndex,
    ...disk,
  ];
  const failed = sections.some((s) => s.status === 'error');
  return { failed, report: { schema: SCHEMA, repositories, processes, memoryIndex, disk } };
}
