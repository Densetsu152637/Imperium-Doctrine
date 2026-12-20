// Failure-signature register (doctrine-signatures/1): entries that tie one exact CI failure to the PR that fixes it.
// Matching is exact (no regex). A log is split into blocks (runs of non-blank lines); a block that matches a live
// entry is replaced by one `classified:` line, a block that matches only an expired entry keeps its text under a
// `re-check:` line, and every other block is left as it is. Any doubt leaves the text for the model.
import path from 'node:path';
import { andThen, err, isObject, isText, ok, parseJson, pursueDir, readText, writeTextAtomic } from './result.mjs';

export const SIG_SCHEMA = 'doctrine-signatures/1';
export const MIN_PATTERN_CHARS = 8;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const STATES = new Set(['live', 'expired']);
// `gh run view --log-failed` prefixes each line with "<job>\t<step>\t"; Actions logs start lines with a timestamp.
const GH_PREFIX_RE = /^[^\t\r\n]*\t[^\t\r\n]*\t/;
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;
const WORD = /[A-Za-z0-9_]/;
const PATH_CHAR = /[A-Za-z0-9_.\-\\]/;

/** The register file: ${CLAUDE_PLUGIN_DATA}/pursue/signatures.jsonl. */
export const registerPath = (env = process.env) => path.join(pursueDir(env), 'signatures.jsonl');

function checkMatch(m, where) {
  if (!isObject(m)) return err(`${where}: match must be an object`);
  const byTest = 'test' in m || 'fileLine' in m;
  if (byTest && 'logPattern' in m) return err(`${where}: match is either test plus fileLine or logPattern, not both`);
  if (byTest) {
    if (!isText(m.test) || !isText(m.fileLine)) return err(`${where}: match.test and match.fileLine must both be non-empty strings`);
    if (!/:\d+$/.test(m.fileLine)) return err(`${where}: match.fileLine must end in :<line>`);
    return ok({ test: m.test.trim(), fileLine: m.fileLine.trim() });
  }
  if (!isText(m.logPattern)) return err(`${where}: match needs test plus fileLine, or logPattern`);
  if (m.logPattern.trim().length < MIN_PATTERN_CHARS) return err(`${where}: match.logPattern needs at least ${MIN_PATTERN_CHARS} characters`);
  return ok({ logPattern: m.logPattern.trim() });
}

/** One register entry validated; returns it normalised. */
export function validateEntry(e, where = 'entry') {
  if (!isObject(e)) return err(`${where} must be an object`);
  if (typeof e.id !== 'string' || !ID_RE.test(e.id)) return err(`${where}: id must match ${ID_RE}`);
  if (!isText(e.repo)) return err(`${where} (${e.id}): repo must be a non-empty string`);
  if (!isObject(e.owner) || !Number.isInteger(e.owner.pr) || e.owner.pr < 1) return err(`${where} (${e.id}): owner.pr must be a positive integer`);
  if (!isText(e.owner.label)) return err(`${where} (${e.id}): owner.label must be a non-empty string`);
  if (!STATES.has(e.state)) return err(`${where} (${e.id}): state must be live or expired`);
  return andThen(checkMatch(e.match, `${where} (${e.id})`), (match) => ok({ ...e, match }));
}

/** Parse register text (one JSON object per line, blank lines ignored). Any bad line fails the whole register. */
export function parseRegister(text) {
  const entries = [];
  const ids = new Set();
  for (const [i, line] of String(text).split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const r = andThen(parseJson(line), (v) => validateEntry(v, `line ${i + 1}`));
    if (!r.ok) return r;
    if (ids.has(r.value.id)) return err(`line ${i + 1}: duplicate id ${r.value.id}`);
    ids.add(r.value.id);
    entries.push(r.value);
  }
  return ok(entries);
}

/** Read the register; a missing file is an empty register. */
export function readRegister(env = process.env) {
  const t = readText(registerPath(env));
  if (!t.ok) return t.error === 'missing' ? ok([]) : err(`cannot read ${registerPath(env)}: ${t.error}`);
  const r = parseRegister(t.value);
  return r.ok ? r : err(`${registerPath(env)}: ${r.error}`);
}

/** Write the whole register atomically. */
export const writeRegister = (env, entries) =>
  writeTextAtomic(registerPath(env), entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''));

/** The register with one new entry appended; the id must be new. */
export function addEntry(entries, entry) {
  return andThen(validateEntry(entry), (e) =>
    entries.some((x) => x.id === e.id) ? err(`id ${e.id} already exists`) : ok([...entries, e]));
}

/**
 * Expire every live entry whose owning PR is merged or closed. prState(repo, pr) resolves a Result of the PR state
 * ("OPEN", "MERGED" or "CLOSED"); an entry whose state cannot be read stays live and is reported.
 */
export async function expireEntries(entries, prState, today) {
  const out = [];
  const changed = [];
  const errors = [];
  for (const e of entries) {
    if (e.state !== 'live') { out.push(e); continue; }
    const s = await prState(e.repo, e.owner.pr);
    if (!s.ok) { errors.push(`${e.id}: ${s.error}`); out.push(e); continue; }
    const state = String(s.value).toUpperCase();
    if (state === 'MERGED' || state === 'CLOSED') {
      const next = { ...e, state: 'expired', expired: today, expiredBy: state.toLowerCase() };
      changed.push(next);
      out.push(next);
    } else {
      out.push(e);
    }
  }
  return { entries: out, changed, errors };
}

/** A log line with its `gh` job and step prefix and its timestamp removed, trimmed. */
export const normalizeLine = (line) => line.replace(GH_PREFIX_RE, '').replace(STAMP_RE, '').trim();

/** Split text into lines grouped as blocks (runs of lines that are non-blank once normalised) and separators. */
export function splitBlocks(text) {
  const lines = String(text).split('\n');
  const parts = [];
  for (const raw of lines) {
    const norm = normalizeLine(raw.replace(/\r$/, ''));
    const kind = norm === '' ? 'sep' : 'block';
    const last = parts[parts.length - 1];
    if (last && last.kind === kind) {
      last.lines.push(raw);
      last.norm.push(norm);
    } else {
      parts.push({ kind, lines: [raw], norm: [norm] });
    }
  }
  return parts;
}

/** True when `needle` occurs in `hay` with no word character on either side. */
function hasWord(hay, needle) {
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    const before = hay[i - 1] ?? '';
    const after = hay[i + needle.length] ?? '';
    if (!WORD.test(before) && !WORD.test(after)) return true;
  }
  return false;
}

/** True when `fileLine` (path:line) occurs as a whole path (start, or after a separator) not followed by a digit. */
function hasFileLine(hay, fileLine) {
  for (let i = hay.indexOf(fileLine); i !== -1; i = hay.indexOf(fileLine, i + 1)) {
    const before = hay[i - 1] ?? '';
    const after = hay[i + fileLine.length] ?? '';
    const startOk = before === '' || before === '/' || before === '\\' || !PATH_CHAR.test(before);
    if (startOk && !/\d/.test(after)) return true;
  }
  return false;
}

/** Whether one block (its normalised lines) matches an entry exactly. */
export function blockMatches(norm, entry) {
  const m = entry.match;
  if ('logPattern' in m) return norm.some((l) => l === m.logPattern);
  const text = norm.join('\n');
  return hasWord(text, m.test) && hasFileLine(text, m.fileLine);
}

const recheckLine = (e) => `re-check: owning PR #${e.owner.pr} ${e.expiredBy ?? 'expired'} (${e.id}); this failure is no longer classified`;

/**
 * Classify text against register entries. Returns { text, classified: [{ id, label, lines }], rechecks: [id] }.
 * A block matching a live entry becomes one `classified:` line; one matching only an expired entry keeps its text
 * under a `re-check:` line.
 */
export function classifyText(text, entries) {
  const live = entries.filter((e) => e.state === 'live');
  const expired = entries.filter((e) => e.state === 'expired');
  const classified = [];
  const rechecks = [];
  const out = splitBlocks(text).flatMap((p) => {
    if (p.kind !== 'block') return p.lines;
    const hit = live.find((e) => blockMatches(p.norm, e));
    if (hit) {
      classified.push({ id: hit.id, label: hit.owner.label, lines: p.lines.length });
      return [`classified: ${hit.owner.label} (${hit.id}; ${p.lines.length} line(s) hidden)`];
    }
    const old = expired.find((e) => blockMatches(p.norm, e));
    if (old) {
      rechecks.push(old.id);
      return [recheckLine(old), ...p.lines];
    }
    return p.lines;
  });
  return { text: out.join('\n'), classified, rechecks };
}
