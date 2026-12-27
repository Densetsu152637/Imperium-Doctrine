// The state folder of a swarm train run: one small JSON file per event, an event log for other runs, and exclusive
// claims. Nothing here is a source of truth about code: `status` checks every marker against Git.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

// The same names as the workflow's, so ids and branches match.
export const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-');
export const SHA = /^[0-9a-f]{7,64}$/i;
/** Two ids of one commit, whether short or long. */
export const sameCommit = (x, y) => SHA.test(x || '') && SHA.test(y || '') && (x.startsWith(y) || y.startsWith(x));
export const gitIn = (repo) => (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// swarm-train:paths:begin (the same text in workflows/swarm-roadmap.js)
/** A path of the plan as every comparison reads it: without "./" before or a slash after it, in small letters; '' when it cannot be read. */
export const planPath = (path) => {
  const plain = typeof path === 'string' ? path.replace(/^(\.\/)+/, '').replace(/\/+$/, '').toLowerCase() : '';
  // Brackets, @, +, $ and an inner space are in the real names of routes and packages; "$(" would run in a shell.
  return plain.split('/').every((part) => /^[a-z\d._()[\]@+$-]+( +[a-z\d._()[\]@+$-]+)*$/.test(part) && !part.endsWith('.') && !part.includes('$(')) ? plain : '';
};
/** Paths the plan names and no comparison can use: a backslash, a wildcard, an absolute path, "..". */
export const unreadablePaths = (nodes) => nodes.map((n) => ({ node: n.id, paths: (n.paths || []).filter((path) => !planPath(path)) })).filter((row) => row.paths.length);
// swarm-train:paths:end

/** What a range changed by its names in Git; a moved file counts with its old and its new name. */
export const changedFiles = (repo, from, to) => gitIn(repo)('diff', '--name-only', '--no-renames', '-z', `${from}...${to}`, '--').split('\0').filter(Boolean);
/** More changed files than this are not listed: the change then counts as one of security files. */
export const MOST_FILES = 200;

/** The folder: --state, or doctrine-swarm/<run> in the Git common folder of a checkout, which every worktree shares. */
export function stateFolder(options) {
  if (options.state) {
    if (!isAbsolute(options.state)) throw new Error('--state must be an absolute folder');
    return options.state;
  }
  if (!options['state-of'] || !options.run) throw new Error('give --state <dir>, or --state-of <checkout> and --run <name>');
  const checkout = resolve(options['state-of']);
  return join(resolve(checkout, gitIn(checkout)('rev-parse', '--git-common-dir').trim()), 'doctrine-swarm', slug(options.run));
}

export function writeJson(path, value) {
  writeFileSync(`${path}.${process.pid}.tmp`, `${JSON.stringify(value)}\n`);
  renameSync(`${path}.${process.pid}.tmp`, path);
}

export function readJson(path) {
  // Windows PowerShell writes a redirected file with a byte order mark.
  try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

/** Every readable marker of a kind, by file name; the names of damaged ones go to `damaged`. */
export function readKind(state, kind, damaged = []) {
  const dir = join(state, kind);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((file) => file.endsWith('.json')).sort().flatMap((file) => {
    const value = readJson(join(dir, file));
    if (typeof value?.id === 'string') return [value];
    damaged.push(`${kind}/${file}`);
    return [];
  });
}

/**
 * What a builder left open by its built marker: checks answered with anything but yes, and what still needs a run. A
 * marker without answers proves no check, so all of them go to the join.
 */
export function leftOpen(marker) {
  const answers = Array.isArray(marker?.acceptance) ? marker.acceptance.filter((item) => item?.check) : [];
  return {
    unmet: answers.filter((item) => item.pass !== true).map((item) => String(item.check)),
    needsProof: [...(marker?.needsProof || []).map(String), ...(answers.length ? [] : [`every acceptance check of ${marker?.id}: its builder recorded no answers`])],
  };
}

/** Append one event. A short line in append mode is written whole, also with several writers. */
export function logEvent(state, event) {
  mkdirSync(state, { recursive: true });
  appendFileSync(join(state, 'events.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);
}

export function readEvents(state) {
  const path = join(state, 'events.jsonl');
  if (!existsSync(path)) return [];
  // A line still being written has no newline yet and is read the next time.
  return readFileSync(path, 'utf8').split('\n').slice(0, -1).map((line) => { try { return JSON.parse(line); } catch { return {}; } });
}

/** Take `name` for `holder` unless somebody else has it: exactly one of several callers gets it. Returns the holder. */
export function claim(state, kind, name, holder, more = {}) {
  mkdirSync(join(state, kind), { recursive: true });
  const path = join(state, kind, `${slug(name)}.json`);
  try {
    writeFileSync(path, `${JSON.stringify({ id: name, holder, at: new Date().toISOString(), ...more })}\n`, { flag: 'wx' });
    return holder;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // Another process may still be writing it; an unreadable claim belongs to somebody else.
    return readJson(path)?.holder ?? 'unknown';
  }
}

export const release = (state, kind, name) => rmSync(join(state, kind, `${slug(name)}.json`), { force: true });

/** Seconds since a file changed, or null: tells a stuck run from a slow one. */
export const ageOf = (path) => (existsSync(path) ? Math.round((Date.now() - statSync(path).mtimeMs) / 1000) : null);
