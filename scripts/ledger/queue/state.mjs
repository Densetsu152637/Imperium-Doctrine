// Request queue store: one small JSON file per session under <data>/queue/, so sessions never touch each other's items.
// Writes are atomic renames under a lock directory with a short wait. Functions throw; callers decide what to show.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, safeSegment } from '../../hooks/lib/hook-io.mjs';

export const OPEN = ['new', 'active', 'waiting'];
export const LIVE_MS = 24 * 3600 * 1000;
const MAX_OPEN = 300;
const MAX_CLOSED = 60;
const MAX_KNOWN = 40;
const CLOSED_DAYS = 7;
const FILE_DAYS = 90;
const DAY_MS = 86400000;
const LOCK_STALE_MS = 5000;
const FILE_MAX_BYTES = 1024 * 1024;

export const queueDir = (env = process.env) => path.join(dataDir(env), 'queue');
const fileOf = (session, env) => path.join(queueDir(env), `${safeSegment(session)}.json`);

const setting = (env, option, name) => String(env[`CLAUDE_PLUGIN_OPTION_${option}`] || env[name] || '').trim().toLowerCase();
/** On unless the plugin option requestQueue or DOCTRINE_REQUEST_QUEUE says false, off, no or 0. */
export const enabled = (env = process.env) => ![setting(env, 'REQUESTQUEUE', 'DOCTRINE_REQUEST_QUEUE'), String(env.DOCTRINE_REQUEST_QUEUE ?? '').trim().toLowerCase()]
  .some((v) => ['false', 'off', 'no', '0'].includes(v));
/** How long an item may wait or stay active untouched before it is listed as overdue. */
export function waitLimitMs(env = process.env) {
  const hours = Number(setting(env, 'QUEUEWAITHOURS', 'DOCTRINE_QUEUE_WAIT_HOURS'));
  return (Number.isFinite(hours) && hours > 0 ? hours : 2) * 3600 * 1000;
}

export const isOpen = (item) => OPEN.includes(item.state);
export const openItems = (state) => state.items.filter(isOpen);

const fresh = (session, now) => ({ v: 1, session, since: now, seen: now, seq: 0, items: [], known: [], turn: {}, scan: {} });

function valid(s) {
  return s && s.v === 1 && Number.isInteger(s.seq) && Array.isArray(s.items) && Array.isArray(s.known) &&
    s.items.every((i) => i && typeof i.id === 'string' && typeof i.state === 'string' && typeof i.text === 'string') &&
    typeof s.turn === 'object' && s.turn && typeof s.scan === 'object' && s.scan;
}

/** Read a queue file without a lock. Returns null when it is missing; throws when it is damaged. */
export function readState(session, env = process.env) {
  const file = fileOf(session, env);
  let text;
  try {
    if (fs.statSync(file).size > FILE_MAX_BYTES) throw new Error('damaged: the file is too large');
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  let state = null;
  try {
    state = JSON.parse(text);
  } catch { /* reported below */ }
  if (!valid(state)) throw new Error('damaged');
  return state;
}

function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquire(lock, waitMs) {
  const start = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      return;
    } catch (e) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      try {
        // Every holder finishes in well under a second. Two waiters may both clear a dead holder's lock (known limit).
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmdirSync(lock);
      } catch { /* released meanwhile */ }
      if (Date.now() - start > waitMs) throw new Error('the queue file is busy');
      pause(5 + Math.floor(Math.random() * 15));
    }
  }
}

function replace(tmp, file) {
  for (let left = 5; ; left--) {
    try {
      return fs.renameSync(tmp, file);
    } catch (e) {
      // Windows refuses the rename while another process reads the file.
      if (!left || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      pause(10);
    }
  }
}

function trim(state, now) {
  const closed = state.items.filter((i) => !isOpen(i) && now - i.at < CLOSED_DAYS * DAY_MS).slice(-MAX_CLOSED);
  const keep = new Set(closed);
  state.items = state.items.filter((i) => isOpen(i) || keep.has(i));
  state.known = state.known.slice(-MAX_KNOWN);
}

/**
 * Change one session's queue under its lock. change(state, info) edits the state in place and returns the result.
 * A damaged file is set aside and info.damaged names the copy. Throws when the queue cannot be read or written.
 */
export function update(session, change, { env = process.env, now = Date.now(), waitMs = 800 } = {}) {
  const file = fileOf(session, env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  acquire(lock, waitMs);
  try {
    const info = {};
    let state;
    try {
      state = readState(session, env);
    } catch (e) {
      if (!e.message.startsWith('damaged')) throw e;
      info.damaged = `${file}.damaged`;
      replace(file, info.damaged);
    }
    state ??= fresh(session, now);
    const result = change(state, info);
    trim(state, now);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
    replace(tmp, file);
    return result;
  } finally {
    try {
      fs.rmdirSync(lock);
    } catch { /* already cleared as stale */ }
  }
}

/** Append an open item; returns it, or null when the queue is full. */
export function addItem(state, fields, now) {
  if (openItems(state).length >= MAX_OPEN) return null;
  const item = { id: `q${++state.seq}`, state: 'new', created: now, at: now, ...fields };
  state.items.push(item);
  return item;
}

/** Every other session's readable queue that has open items: [{ session, cwd, seen, items }]. */
export function otherQueues(session, env = process.env) {
  let names;
  try {
    names = fs.readdirSync(queueDir(env)).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const own = `${safeSegment(session)}.json`;
  return names.filter((n) => n !== own).flatMap((name) => {
    try {
      const s = readState(name.slice(0, -5), env);
      const items = s ? openItems(s) : [];
      return items.length ? [{ session: s.session, cwd: s.cwd, seen: s.seen, items }] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => b.seen - a.seen);
}

/** Delete queue files nobody has used for a long time. Best effort, run once per session start. */
export function pruneFiles(env = process.env, now = Date.now()) {
  try {
    for (const name of fs.readdirSync(queueDir(env))) {
      const file = path.join(queueDir(env), name);
      const age = now - fs.statSync(file).mtimeMs;
      if (/\.tmp$/.test(name) ? age > DAY_MS : /\.(json|damaged)$/.test(name) && age > FILE_DAYS * DAY_MS) fs.rmSync(file);
    }
  } catch { /* the next session start tries again */ }
}
