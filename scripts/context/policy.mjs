import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { dataDir } from '../hooks/lib/data-dir.mjs';
import { tryCatch } from '../pursue/result.mjs';
import { pruneStore } from './store.mjs';

const HOSTS = new Set(['codex', 'claude']);
const KEY = /^[a-f0-9]{64}$/;
const KEY_LENGTH = 64;
const SIDECARS = ['-journal', '-wal', '-shm'];
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_DB_LIMIT = 2;
const PRUNE_BUDGET_MS = 75;
const PRUNE_RETRY_MS = 24 * 60 * 60 * 1000;
const REGISTRY_FILE = 'sweep.sqlite';
const REGISTRY_APPLICATION_ID = 0x44435357; // DCSW
const REGISTRY_TIMEOUT_MS = 20;
const CONTROL = /[\u0000-\u0008\u000b\u000e-\u001a\u001c-\u001f\u007f-\u009f]/u;
const CREDENTIAL_VALUE = /(?:-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:proj-)?)[a-z0-9_-]{16,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+\b|https?:\/\/[^/\s@]+:[^/\s@]+@)/i;
const CREDENTIAL_FIELD = /\b(?:authorization["']?\s*[:=]\s*["']?(?:bearer|basic)\s+\S+|(?:[a-z0-9_]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret(?:[_-]?(?:access[_-]?)?key)?|private[_-]?key|password|passwd)|token)["']?\s*[:=]\s*["']?[^"'\s,;}]{4,})/i;
const CREDENTIAL_SOURCE = /(?:^|[\s"'\\/])(?:\.env(?:\.[a-z0-9_-]+)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(?:rsa|ecdsa|ed25519)|credentials)(?=$|[\s"'\\/;])|(?:^|[;&|]\s*)(?:printenv\b|env(?:\s|$)|set(?:\s|$)|Get-ChildItem\s+env:|Get-Item\s+env:)|\bgit\s+credential\b/i;

function disabled(env) {
  return ['0', 'off'].includes(String(env.DOCTRINE_CONTEXT ?? '').trim().toLowerCase())
    || String(env.CLAUDE_PLUGIN_OPTION_TRIMCHARS ?? '').trim() === '0';
}

function identity(value) {
  return typeof value === 'string' && value.length <= 1024 && value.trim() !== '' && !/[\u0000-\u001f]/u.test(value);
}

function absolutePath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /[\u0000-\u001f]/u.test(value)) return null;
  if (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(value) || value.slice(2).includes(':'))) return null;
  return path.resolve(value);
}

function indexRoot(env, host) {
  const configured = env.DOCTRINE_DATA_DIR || (host === 'claude' && env.CLAUDE_PLUGIN_DATA);
  const base = configured || (host === 'claude'
    ? dataDir({ ...env, DOCTRINE_HOST: 'claude' })
    : path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'imperium-doctrine'));
  const absolute = absolutePath(base);
  if (!absolute) return null;
  if (process.platform === 'win32') {
    // Node cannot enforce a Windows DACL. Inherit protection only inside the OS user's profile.
    const profile = fs.realpathSync.native(os.userInfo().homedir);
    if (!contains(profile, absolute)) return null;
  }
  return path.join(absolute, 'context-index', host);
}

function stats(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function owned(meta) {
  return typeof process.getuid !== 'function' || meta.uid === process.getuid();
}

function safeFile(meta) {
  return !meta || (meta.isFile() && meta.nlink === 1 && owned(meta));
}

function safeDirectory(dir, create) {
  const { root } = path.parse(dir);
  let current = root;
  // Create one segment at a time to reject symlinks before touching their targets.
  for (const segment of dir.slice(root.length).split(path.sep)) {
    current = path.join(current, segment);
    if (create && !stats(current)) {
      const made = tryCatch(() => fs.mkdirSync(current, { mode: 0o700 }));
      if (!made.ok && !stats(current)) return false;
    }
    const meta = stats(current);
    if (!meta?.isDirectory() || path.relative(current, fs.realpathSync.native(current)) !== '') return false;
    // A sticky ancestor such as /tmp allows private children without allowing third-party replacement.
    if (process.platform !== 'win32' && (meta.mode & 0o022) !== 0 && (meta.mode & 0o1000) === 0) return false;
    if (current === dir && (!owned(meta) || (process.platform !== 'win32' && (meta.mode & 0o077) !== 0))) {
      return false;
    }
  }
  return true;
}

function contains(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function insideWorkspace(cwd, dir) {
  const physicalCwd = fs.existsSync(cwd) ? fs.realpathSync.native(cwd) : cwd;
  for (let current = physicalCwd; current !== path.dirname(current); current = path.dirname(current)) {
    if (stats(path.join(current, '.git'))) return contains(current, dir);
  }
  return contains(physicalCwd, dir);
}

function safeSidecars(file) {
  return SIDECARS.every((suffix) => safeFile(stats(file + suffix)));
}

function initializeRegistry(db) {
  const { application_id: application } = db.prepare('PRAGMA application_id').get();
  if (application === REGISTRY_APPLICATION_ID) return;
  if (application !== 0 || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
    throw new Error('Unrecognized context sweep registry');
  }
  db.exec(
    'CREATE TABLE sweep (key TEXT PRIMARY KEY NOT NULL, due INTEGER NOT NULL) STRICT;'
    + 'CREATE INDEX sweep_due ON sweep(due, key);'
    + 'PRAGMA application_id = ' + REGISTRY_APPLICATION_ID,
  );
}

function claimSweep(dir, active, now) {
  const file = path.join(dir, REGISTRY_FILE);
  if (!safeFile(stats(file)) || !safeSidecars(file)) return null;
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') ?? {};
  if (!DatabaseSync) return null;
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = ' + REGISTRY_TIMEOUT_MS);
    db.exec('BEGIN IMMEDIATE');
    initializeRegistry(db);
    db.prepare('INSERT OR IGNORE INTO sweep (key, due) VALUES (?, ?)').run(active, now + RETENTION_MS);
    // Claim in due/key order and move attempts to the back even if a scope is busy, empty, or invalid.
    const claimed = db.prepare('SELECT key FROM sweep WHERE due <= ? AND key <> ? ORDER BY due, key LIMIT ?')
      .all(now, active, PRUNE_DB_LIMIT);
    const reschedule = db.prepare('UPDATE sweep SET due = ? WHERE key = ?');
    for (const { key } of claimed) reschedule.run(now + PRUNE_RETRY_MS, key);
    db.exec('COMMIT');
    return claimed;
  } finally {
    db.close();
  }
}

function databaseFile(dir, key) {
  return path.join(dir, 'scope-' + key + '.sqlite');
}

function pruneExpired(dir, claims, now, deadline) {
  for (const { key } of claims) {
    if (performance.now() >= deadline) break;
    if (typeof key !== 'string' || key.length !== KEY_LENGTH || !KEY.test(key)) continue;
    tryCatch(() => {
      const file = databaseFile(dir, key);
      const meta = stats(file);
      // File age is only a hint to avoid opening active databases. SQLite rechecks individual row ages.
      if (meta && safeFile(meta) && now - meta.mtimeMs > RETENTION_MS && safeSidecars(file)) {
        pruneStore({ file, key }, now);
      }
    });
  }
}

function locateScope(dir, key, create) {
  if (!safeDirectory(dir, create)) return null;
  const file = databaseFile(dir, key);
  const meta = stats(file);
  if ((!create && !meta) || !safeFile(meta) || !safeSidecars(file)) return null;
  if (create) {
    const deadline = performance.now() + PRUNE_BUDGET_MS;
    const now = Date.now();
    const claims = claimSweep(dir, key, now);
    if (!claims) return null;
    pruneExpired(dir, claims, now, deadline);
  }
  return { file, key };
}

/** Resolve an isolated scope. Capture may create the private directory and prune stale rows. Unsafe storage returns null. */
export function resolveScope(input, env = process.env, host = 'codex', { create = true } = {}) {
  if (disabled(env) || !HOSTS.has(host) || !identity(input?.session_id)) return null;
  const agent = input.agent_id ?? '';
  if (agent !== '' && !identity(agent)) return null;
  const cwd = absolutePath(input.cwd);
  if (!cwd) return null;
  const located = tryCatch(() => {
    const dir = indexRoot(env, host);
    if (!dir || insideWorkspace(cwd, dir)) return null;
    const key = createHash('sha256').update(JSON.stringify([host, input.session_id, agent, cwd])).digest('hex');
    return locateScope(dir, key, create);
  });
  return located.ok ? located.value : null;
}

/** Open an existing scope selected by its opaque key. Invalid, disabled, missing or unsafe scopes return null. */
export function openScope(key, env = process.env, host = 'codex') {
  if (disabled(env) || !HOSTS.has(host) || typeof key !== 'string' || key.length !== KEY_LENGTH || !KEY.test(key)) return null;
  const located = tryCatch(() => {
    const dir = indexRoot(env, host);
    return dir ? locateScope(dir, key, false) : null;
  });
  return located.ok ? located.value : null;
}

/** Deny capture of disabled, unidentified, credential-like or binary payloads without persisting any metadata. */
export function allowCapture(input, text, env = process.env) {
  if (disabled(env) || !identity(input?.session_id) || !identity(input?.tool_use_id)) return false;
  if (typeof text !== 'string' || text.length === 0 || CONTROL.test(text) || text.includes('\ufffd')) return false;
  if (CREDENTIAL_VALUE.test(text) || CREDENTIAL_FIELD.test(text)) return false;
  return ['command', 'file_path', 'path'].every((field) => {
    const source = input.tool_input?.[field];
    return typeof source !== 'string' || !CREDENTIAL_SOURCE.test(source);
  });
}
