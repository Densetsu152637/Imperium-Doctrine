// What Cargo writes into a target folder, and from which sources it built what lies there. The rules name what is known;
// every other file is a reason to keep the whole folder, so a kind of file nobody thought of is never lost.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keyOf, plain, within } from '../hooks/lib/build-record.mjs';

/** Cargo writes this file only into a target folder that it makes itself, never into one that is already there. */
const MARKER = /^Signature: 8a477f597d28d172789f06886806bc55\r?\n# This file is a cache directory tag created by cargo\./;
export const isMarker = (file) => Boolean(fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) && MARKER.test(fs.readFileSync(file, 'utf8'));

const HASH = '[0-9a-f]{16}';
/** `<profile>/` or `<triple>/<profile>/`. The names are free, because what must follow is strict. */
const PROFILE = '^(?:[^/]+/){1,2}';
/** Newer Cargo keeps all of one build unit together: `fingerprint`, `run` for a build script that ran, and `out`. */
const UNIT = `build/[^/]+/${HASH}`;
const TOP = /^(?:\.rustc_info\.json|\.rustdoc_fingerprint\.json|\.future-incompat-report\.json|\.doctrine-owner|cargo-timings\/cargo-timing(?:-[\w.-]+)?\.html|(?:[^/]+\/)?package\/[^/]+-\d[^/]*\.crate)$/i;
const FIXED = new RegExp(`${PROFILE}(?:${[
  '\\.cargo-(?:artifact-|build-)?lock',
  `(?:\\.fingerprint/[^/]+-${HASH}|${UNIT}/fingerprint)/(?:invoked\\.timestamp|(?:[a-z]+-)*(?:lib|bin|test|bench|example|build-script)-[\\w-]+(?:\\.json)?)`,
  'incremental/[^/]+-[0-9a-z]+/s-[0-9a-z-]+(?:\\.lock|/(?:[0-9a-z]+\\.(?:o|dwo|bc)|(?:dep-graph|query-cache|work-products)(?:\\.part)?\\.bin|metadata\\.rmeta))',
  `(?:build/[^/]+-${HASH}|${UNIT}/run)/(?:invoked\\.timestamp|output|stdout|root-output|stderr)`,
  `(?:deps|examples)/[^/]+-${HASH}\\.dSYM/Contents/(?:Info\\.plist|Resources/(?:DWARF|Relocations)/.+)`,
].join('|')})$`, 'i');
const OUT = new RegExp(`${PROFILE}(?:build/[^/]+-${HASH}|${UNIT})/(?=out/)`, 'i');
const OUTPUT = new RegExp(`${PROFILE}(?:(?:deps|examples|build/[^/]+-${HASH}|${UNIT}/out)/)?[^/]+$`, 'i');
/** The endings of what rustc and the linker write; an executable has none outside Windows. */
const ENDING = /(?:\.d|\.exe|\.pdb|\.dll(?:\.lib|\.exp)?|\.lib|\.exp|\.rlib|\.rmeta|\.a|\.so|\.dylib|\.wasm|\.dwp|\.long-type-[0-9a-f]+\.txt|(?:\.[\w-]+)*\.rcgu\.(?:o|dwo))$/i;
const HASHED = new RegExp(`-${HASH}$`, 'i');

const DOC_FILE = /^(?:\.lock|static\.files\/[\w.-]+-[0-9a-f]{8}(?:\.[a-z0-9]+)+|(?:search\.index|search\.desc|trait\.impl|type\.impl)\/.+\.js|(?:.+\/)?(?:sidebar-items|search-index|crates|src-files)[\d.]*\.js)$/i;
const DOC_PAGE = /<meta name="generator" content="rustdoc">|^<!DOCTYPE html>\s*<html lang="en">\s*<head>\s*<meta http-equiv="refresh"[^>]*>\s*<title>Redirection<\/title>/i;

function start(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(bytes);
    return b.toString('utf8', 0, fs.readSync(fd, b, 0, bytes, 0));
  } finally { fs.closeSync(fd); }
}

const stem = (name) => name.replace(ENDING, '');
/** One name for a crate's outputs: `foo-bar.exe`, `foo_bar.pdb`, `libfoo_bar-<hash>.rlib`. */
const crate = (name) => stem(name).replace(HASHED, '').replace(/^lib/, '').replace(/-/g, '_').toLowerCase();
const depInfoIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.d')).map(crate) : []);
/** Build scripts may write anything into `out`, but only before Cargo writes down that the script ended. */
const SLACK_MS = 2000;

/**
 * A test for one folder: what the file `rel` (forward slashes, below the folder) is: 'dep-info', 'other' for anything
 * else that Cargo wrote, or null. What a deletion that was cut off left has lost the files that prove the others, so
 * there only the names are asked (`partial`).
 */
export function cargoFiles(root, partial) {
  const crates = new Map();
  const built = (dir, name) => {
    if (!crates.has(dir)) crates.set(dir, new Set([...depInfoIn(dir), ...depInfoIn(path.join(dir, 'deps'))]));
    return crates.get(dir).has(crate(name));
  };
  /** When the build script that owns this `out` folder ended; undefined when no script ran there, null when it did not end. */
  const scriptEnd = (unit) => {
    const run = [path.join(root, unit, 'run'), path.join(root, unit)].find((d) => ['invoked.timestamp', 'root-output'].some((n) => fs.existsSync(path.join(d, n))));
    return run && (fs.lstatSync(path.join(run, 'root-output'), { throwIfNoEntry: false })?.mtimeMs ?? null);
  };
  const other = (yes) => (yes ? 'other' : null);
  return (rel) => {
    const file = path.join(root, rel);
    if (/^(?:[^/]+-[^/]+\/)?CACHEDIR\.TAG$/i.test(rel)) return other(isMarker(file));
    if (TOP.test(rel) || FIXED.test(rel)) return 'other';
    const doc = /^(?:[^/]+\/)?doc\/(.+)$/.exec(rel)?.[1];
    if (doc) return other(DOC_FILE.test(doc) || (/\.html$/.test(doc) && DOC_PAGE.test(start(file, 1024))));
    const unit = OUT.exec(rel)?.[0];
    if (unit) {
      const end = scriptEnd(unit);
      if (partial || end !== undefined) return other(partial || (end !== null && fs.lstatSync(file).mtimeMs <= end + SLACK_MS));
    }
    const name = path.basename(rel);
    if (!OUTPUT.test(rel) || !/^[\w-]+$/.test(stem(name))) return null;
    if (name.endsWith('.d')) return readDepInfo(file) && 'dep-info';
    return other(HASHED.test(stem(name)) || partial || built(path.dirname(file), name));
  };
}

const absolute = (p) => path.isAbsolute(p) || /^[a-z]:[\\/]/i.test(p);

/** The paths of sources outside the build's own folder that a dep-info file names, or null when it is no dep-info file. */
function readDepInfo(file) {
  const paths = [];
  let rule = false;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const tree = /^# env-dep:CARGO_MANIFEST_DIR=(.+)$/.exec(line)?.[1];
    if (tree) paths.push(tree.replace(/\\\\/g, '\\'));
    if (!line || line.startsWith('#')) continue;
    const words = line.match(/(?:\\ |\S)+/g) ?? [];
    if (words.some((w) => w.endsWith(':'))) rule = true;
    paths.push(...words.map((w) => w.replace(/\\ /g, ' ').replace(/:$/, '').replace(/^\\\\\?\\(?=[a-z]:)/i, '')).filter((p) => absolute(p) || /^\.\.[\\/]/.test(p)));
  }
  return rule ? paths : null;
}

/**
 * Null when the dep-info files show that the recorded worktree built what lies here, else the reason to keep it. This
 * needs no hook, so it also covers other hosts and builds by hand; it shows the last build of each crate.
 */
export function builtElsewhere(rec, depInfo, ctx) {
  const own = keyOf(rec.worktree);
  const tools = [ctx.env.CARGO_HOME || path.join(os.homedir(), '.cargo'), ctx.env.RUSTUP_HOME || path.join(os.homedir(), '.rustup')].map(keyOf);
  const inside = ctx.worktrees.map((w) => keyOf(w.path)).filter((k) => k !== own && within(k, own));
  const judged = new Map();
  const place = (key) => {
    if (within(key, own)) return inside.some((k) => within(key, k)) ? 'other' : 'own';
    return within(key, rec.key) || tools.some((t) => within(key, t)) ? 'neutral' : 'other';
  };
  let shown = false;
  for (const file of depInfo) {
    for (const p of readDepInfo(file) ?? []) {
      const dir = path.dirname(p);
      if (!judged.has(dir)) {
        const quick = absolute(p) ? place(plain(path.normalize(p))) : 'other';
        judged.set(dir, quick === 'other' && absolute(p) ? place(keyOf(p)) : quick);
      }
      if (judged.get(dir) === 'other') return `it was built from sources outside its worktree (${p}, named in ${file})`;
      if (judged.get(dir) === 'own') shown = true;
    }
  }
  return shown ? null : 'no dep-info file (*.d) in it shows from which worktree it was built';
}
