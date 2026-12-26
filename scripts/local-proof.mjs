#!/usr/bin/env node
// A receipt that a local run passed on one exact commit (merge evidence, skill git-publication).
//   local-proof.mjs run --out <file> --base <train> --affected <part: why> ... [--non-rust | --rust-plan <file>] -- <program> [<arg> ...] [-- ...]
//   local-proof.mjs verify <file> --head <full sha> [--expect rust|non-rust]
//   local-proof.mjs setting    the merge_evidence value for the repository it is run in (plugin option not included)
// Each command is one program with its arguments, started without a shell. Not noticed: a program that hides its own
// failures or runs skipped or zero tests, edits restored before the run ends, assume-unchanged and ignored files.
// The receipt is evidence against mistakes, not against a dishonest author: anyone who can run this can also write
// the file. It holds no output, environment variables, usernames or paths; a command that would put one in it is
// refused. Run it inside the repository. Exit 0: ok. 1: a command failed or the receipt is not accepted. 2: refused.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeEvidence } from './hooks/lib/merge-evidence.mjs';

import { runRustJob, validRustEvidence } from './local-rust-cache.mjs';
import { programName, rustRoute, startCommand } from './local-rust-cache-config.mjs';

const LEGACY = 'local-proof/1';
const SCHEMA = 'local-proof/2';
const READ_ONLY_CARGO = new Set(['--version', '-V', '--help', '-h', 'fmt', 'metadata', 'tree']);
const readOnlyCargo = ([program, ...args]) => programName(program) === 'cargo'
  && READ_ONLY_CARGO.has(args[0]?.startsWith('+') ? args[1] : args[0]);
const rustBuild = (command) => rustRoute(command) && !readOnlyCargo(command);
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const USAGE = 'usage: local-proof.mjs run --out <file> --base <train> --affected <part: why> ... [--non-rust | --rust-plan <file>] -- <program> [<arg> ...] [-- ...]\n'
  + '       local-proof.mjs verify <file> --head <full sha> [--expect rust|non-rust]\n'
  + '       local-proof.mjs setting';
// Programs that can report success for a command that failed.
const WRAPPERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'cmd', 'powershell', 'pwsh', 'env', 'true']);

class Refusal extends Error {}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Refusal(`git ${args[0]} failed; run inside a repository with the named revision`);
  return r.stdout.trim();
}

const snapshot = (cwd) => ({
  commit: git(['rev-parse', 'HEAD'], cwd),
  tree: git(['rev-parse', 'HEAD^{tree}'], cwd),
  status: git(['status', '--porcelain', '--untracked-files=normal'], cwd),
});

const hash = (body) => createHash('sha256').update(JSON.stringify(body)).digest('hex');
const digest = ({ digest: _, ...body }) => hash(body);
const cacheBinding = (receipt, index, command) => hash([receipt.run, receipt.commit, receipt.tree, receipt.folder, index, command]);

// An absolute path, the home directory, the username or an inline variable assignment.
function personal(word) {
  const flat = word.replace(/\\/g, '/').toLowerCase();
  const home = os.homedir().replace(/\\/g, '/').toLowerCase();
  let user = '';
  try { user = os.userInfo().username.toLowerCase(); } catch { /* no passwd entry */ }
  return (home.length > 1 && flat.includes(home))
    || (user.length > 2 && flat.split(/[^\p{L}\p{N}_-]+/u).includes(user))
    || /(?:^|[\s="'])(?:[a-z]:\/|\/\/[^/\s]|~\/|\/[^/\s"']+\/)/.test(flat)
    || /(?:^|[\s;&|])[a-z_][a-z0-9_]*=/i.test(word.replace(/(^|\s)-[^\s=]*=/g, '$1'));
}

function hidesExit([program, ...args]) {
  return /[\s|&;<>]/.test(program)
    || WRAPPERS.has(path.basename(program).toLowerCase().replace(/\.exe$/, ''))
    || args.some((a) => /^(?:\||\|\||\|&|&|&&|;)$/.test(a));
}

function parseRun(argv) {
  const opts = { commands: [], affected: [] };
  let i = 0;
  for (; i < argv.length && argv[i] !== '--'; i += 2) {
    if (argv[i] === '--non-rust') {
      opts.nonRust = true;
      i--;
      continue;
    }
    if (!['--out', '--base', '--affected', '--rust-plan'].includes(argv[i]) || !argv[i + 1]) throw new Refusal(USAGE);
    if (argv[i] === '--affected') opts.affected.push(argv[i + 1]);
    else opts[argv[i].slice(2)] = argv[i + 1];
  }
  for (; i < argv.length; i++) {
    if (argv[i] === '--') opts.commands.push([]);
    else opts.commands.at(-1).push(argv[i]);
  }
  if (!opts.out || !opts.base || !opts.affected.length || !opts.commands.length || opts.commands.some((c) => !c.length)) throw new Refusal(USAGE);
  return opts;
}

// Only an earlier receipt may be replaced, so a stale pass cannot survive a refused run and no other file is lost.
function removeOldReceipt(out, cwd) {
  if (!fs.existsSync(out)) return;
  let old;
  try { old = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { old = null; }
  if (![SCHEMA, LEGACY].includes(old?.schema)) throw new Refusal('--out names a file that is not a receipt; choose another');
  if (spawnSync('git', ['ls-files', '--error-unmatch', out], { cwd }).status === 0) throw new Refusal('--out is a tracked file');
  fs.rmSync(out);
}

export function run(argv, cwd = process.cwd()) {
  const opts = parseRun(argv);
  if ([...opts.commands.flat(), ...opts.affected].some(personal)) {
    throw new Refusal('a command or --affected entry holds an absolute path, a username or a variable assignment; use repository-relative commands');
  }
  if (opts.commands.some(hidesExit)) {
    throw new Refusal('a command can hide an exit code; give one program with its arguments per --, without shells or operators');
  }
  const out = path.resolve(cwd, opts.out);
  removeOldReceipt(out, cwd);
  const plan = opts['rust-plan'];
  if (plan && (opts.nonRust || opts.commands.length !== 1 || rustRoute(opts.commands[0]))) {
    throw new Refusal('--rust-plan needs one opaque launcher and cannot be combined with --non-rust');
  }
  if (opts.commands.some((command) => !readOnlyCargo(command) && !rustBuild(command) && !opts.nonRust && !plan)) {
    throw new Refusal('classify opaque commands as --non-rust after review or give their Rust child routes with --rust-plan');
  }
  const before = snapshot(cwd);
  if (before.status) throw new Refusal('the tree is dirty; commit first');
  const base = git(['rev-parse', '--verify', `${opts.base}^{commit}`], cwd);
  const folder = git(['rev-parse', '--show-prefix'], cwd).replace(/\/$/, '') || '.';
  if (personal(folder)) throw new Refusal('the working folder name holds a username');
  const receipt = {
    schema: SCHEMA,
    run: randomUUID(),
    commit: before.commit,
    tree: before.tree,
    base,
    folder,
    os: `${process.platform} ${os.release()}`,
    time: new Date().toISOString(),
    affected: opts.affected,
    commands: [],
  };
  for (const command of opts.commands) {
    const started = Date.now();
    if (rustBuild(command) || plan) {
      const result = runRustJob(command, cwd, plan);
      if (result.exitCode === 0 && !validRustEvidence(result)) throw new Refusal('Rust cache coverage is unverified');
      const cache = { ...result, binding: cacheBinding(receipt, receipt.commands.length, command) };
      receipt.commands.push({ command, exitCode: result.exitCode, durationMs: Date.now() - started, kind: 'rust', cache });
    } else {
      const result = startCommand(command, cwd);
      receipt.commands.push({ command, exitCode: result.status ?? -1, durationMs: Date.now() - started, kind: 'non-rust' });
    }
  }
  const after = snapshot(cwd);
  if (after.commit !== before.commit || after.tree !== before.tree || after.status) {
    throw new Refusal('the tree changed during the run; no receipt written');
  }
  receipt.digest = digest(receipt);
  fs.writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n');
  return receipt.commands.every((c) => c.exitCode === 0) ? 0 : 1;
}

/** Why the receipt is not accepted for `head`, or null. */
export function reject(receipt, head, cwd = process.cwd(), expected) {
  const text = (v) => typeof v === 'string' && v !== '';
  const complete = [SCHEMA, LEGACY].includes(receipt?.schema)
    && [receipt.commit, receipt.tree, receipt.base].every((v) => SHA.test(v))
    && text(receipt.folder) && text(receipt.os) && text(receipt.time) && text(receipt.digest)
    && Array.isArray(receipt.affected) && receipt.affected.length > 0 && receipt.affected.every(text)
    && Array.isArray(receipt.commands) && receipt.commands.length > 0
    && receipt.commands.every((c) => Array.isArray(c?.command) && c.command.length > 0 && c.command.every(text)
      && Number.isInteger(c.exitCode) && Number.isFinite(c.durationMs));
  if (!complete) return 'the receipt is incomplete';
  if (receipt.digest !== digest(receipt)) return 'the receipt was edited after it was written';
  if (receipt.commands.some((c) => c.exitCode !== 0)) return 'a command failed';
  if (receipt.commit !== head) return 'the receipt is for another commit';
  if (receipt.schema === LEGACY) {
    if (expected !== 'non-rust' || receipt.commands.some((entry) => rustBuild(entry.command))) {
      return 'legacy receipts require independently classified non-Rust work';
    }
  } else {
    if (!text(receipt.run)) return 'the receipt is incomplete';
    if (receipt.commands.some((entry, index) => entry.kind === 'rust'
      ? !validRustEvidence(entry.cache) || entry.cache.binding !== cacheBinding(receipt, index, entry.command)
      : entry.kind !== 'non-rust' || rustBuild(entry.command) || entry.cache !== undefined)) {
      return 'the receipt lacks verified cache evidence for a Rust command';
    }
    if (expected && (expected === 'rust') !== receipt.commands.some((entry) => entry.kind === 'rust')) {
      return 'the receipt does not match the expected Rust classification';
    }
  }
  if (receipt.tree !== git(['rev-parse', '--verify', `${head}^{tree}`], cwd)) return 'the tree does not match the commit';
  return null;
}

export function verify(argv, cwd = process.cwd()) {
  const [file, flag, head, expectFlag, expected] = argv;
  if (!file || flag !== '--head' || !SHA.test(head ?? '') || (argv.length !== 3
    && (argv.length !== 5 || expectFlag !== '--expect' || !['rust', 'non-rust'].includes(expected)))) throw new Refusal(USAGE);
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(path.resolve(cwd, file), 'utf8')); } catch { receipt = null; }
  const why = reject(receipt, head, cwd, expected);
  console.log(why ? `not accepted: ${why}` : `accepted: ${receipt.commands.length} command(s) passed on ${head}`);
  return why ? 1 : 0;
}

function main([mode, ...argv]) {
  try {
    if (mode === 'run') return run(argv);
    if (mode === 'verify') return verify(argv);
    if (mode === 'setting' && !argv.length) {
      const { value, source, problem } = mergeEvidence(process.env, process.cwd());
      console.log(`merge_evidence: ${value}${source === 'default' ? '' : ` (${source}${problem ? `, ${problem}` : ''})`}`);
      return 0;
    }
    throw new Refusal(USAGE);
  } catch (error) {
    console.error(`local-proof: ${error.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
