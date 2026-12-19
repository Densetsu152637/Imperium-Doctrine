#!/usr/bin/env node
// Report inbox rollup for root: one line per leaf task (its latest round), the open items (false or null verdicts,
// blocked tasks) and which tasks changed since root last looked. Reads ${CLAUDE_PLUGIN_DATA}/inbox/<session_id>/.
//
//   node scripts/inbox.mjs (--session <id> | --dir <path>) [--open] [--since] [--peek] [--json]
//
// --open   only tasks with open items or status blocked
// --since  only tasks whose result file changed since the last look
// --peek   do not move the last-look mark (stored in <inbox>/.last-look)
// --json   print the rollup as JSON
// Exit 0 on success (also for an empty or missing inbox), 2 on a usage error.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from './hooks/lib/hook-io.mjs';
import { countVerdicts, inboxDir, readResultFile, slashed } from './hooks/lib/report-inbox.mjs';

const FILE_RE = /^(.+)\.r([1-9][0-9]*)\.md$/;
const MARK_FILE = '.last-look';
const ACTION_MAX = 80;

const ok = (value) => ({ ok: true, value });
const err = (error) => ({ ok: false, error });

/** Parse argv: Result of { dir, open, since, peek, json }. */
export function parseArgs(argv, env = process.env) {
  const flags = { open: false, since: false, peek: false, json: false };
  let dir = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--session' || a === '--dir') {
      const v = argv[++i];
      if (!v) return err(`${a} needs a value`);
      dir = a === '--dir' ? path.resolve(v) : inboxDir(v, env);
    } else if (a.startsWith('--') && a.slice(2) in flags) {
      flags[a.slice(2)] = true;
    } else {
      return err(`unknown argument: ${a}`);
    }
  }
  return dir ? ok({ dir, ...flags }) : err('give --session <id> or --dir <path>');
}

function listFiles(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => FILE_RE.test(f));
  } catch {
    return [];
  }
}

const mtimeOf = (file) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/** The newest round file per task segment: [{ seg, round, file, mtime }]. */
export function latestRounds(dir) {
  const best = new Map();
  for (const name of listFiles(dir)) {
    const [, seg, r] = FILE_RE.exec(name);
    const entry = { seg, round: Number(r), file: path.join(dir, name), mtime: mtimeOf(path.join(dir, name)) };
    const prev = best.get(seg);
    if (!prev || entry.round > prev.round) best.set(seg, entry);
  }
  return [...best.values()].sort((a, b) => a.mtime - b.mtime || a.seg.localeCompare(b.seg));
}

const cut = (s, max) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t;
};

/** One task's rollup entry from its result file. */
export function taskEntry(e, mark, env = process.env) {
  const r = readResultFile(e.file, env);
  const changed = e.mtime > mark;
  if (!r.ok) return { task: e.seg, round: e.round, file: slashed(e.file), changed, invalid: r.error, open: [r.error] };
  const v = r.value;
  const c = countVerdicts(v);
  const open = (v.verdicts ?? []).filter((x) => x.pass !== true).map((x) => `${cut(x.goal, 100)} (${x.pass === false ? 'false' : 'null'})`);
  if (v.status === 'blocked') open.unshift(`blocked: ${cut(v.next_action?.action, ACTION_MAX)}`);
  return {
    task: v.task_id, round: e.round, file: slashed(e.file), changed, status: v.status, ...c,
    next: `${v.next_action?.owner}: ${cut(v.next_action?.action, ACTION_MAX)}`, open,
  };
}

/** The text line of one entry. */
export function formatEntry(t) {
  const flag = t.changed ? '*' : ' ';
  if (t.invalid) return `${flag} ${t.task} r${t.round} | INVALID | ${t.file}`;
  const counts = `${t.passed}/${t.total} pass${t.failed ? `, ${t.failed} false` : ''}${t.nulls ? `, ${t.nulls} null` : ''}`;
  return `${flag} ${t.task} r${t.round} | ${t.status} | ${counts} | next: ${t.next} | ${t.file}`;
}

function readMark(dir) {
  try {
    const n = Number(fs.readFileSync(path.join(dir, MARK_FILE), 'utf8').trim());
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeMark(dir, ms) {
  try {
    if (fs.existsSync(dir)) fs.writeFileSync(path.join(dir, MARK_FILE), String(ms), 'utf8');
  } catch {
    /* the mark is a convenience; a failed write only repeats changes next time */
  }
}

/** Build the rollup for parsed options: { dir, tasks, changed, openCount }. Moves the mark unless peek. */
export function rollup(opts, env = process.env, now = Date.now()) {
  const mark = readMark(opts.dir);
  const all = latestRounds(opts.dir).map((e) => taskEntry(e, mark, env));
  const tasks = all.filter((t) => (!opts.open || t.open.length) && (!opts.since || t.changed));
  if (!opts.peek) writeMark(opts.dir, now);
  return { dir: slashed(opts.dir), tasks, total: all.length, changed: all.filter((t) => t.changed).length, openCount: all.filter((t) => t.open.length).length };
}

/** The text report of a rollup. */
export function formatRollup(r) {
  const head = `Inbox ${r.dir}/: ${r.total} task(s), ${r.changed} changed since last look (*), ${r.openCount} with open items`;
  const body = r.tasks.flatMap((t) => [formatEntry(t), ...t.open.map((o) => `    open: ${o}`)]);
  return [head, ...body].join('\n');
}

/** CLI entry: returns the exit code. */
export function main(argv = process.argv.slice(2), env = process.env, out = process.stdout, errOut = process.stderr) {
  const a = parseArgs(argv, env);
  if (!a.ok) {
    errOut.write(`inbox: ${a.error}\nusage: node scripts/inbox.mjs (--session <id> | --dir <path>) [--open] [--since] [--peek] [--json]\n`);
    return 2;
  }
  const r = rollup(a.value, env);
  out.write(`${a.value.json ? JSON.stringify(r, null, 2) : formatRollup(r)}\n`);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main();
