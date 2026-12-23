#!/usr/bin/env node
// A receipt that a local run passed on one exact commit (merge evidence, skill git-publication).
//   local-proof.mjs run --out <file> --base <train> --affected <part: why> ... -- <program> [<arg> ...] [-- ...]
//   local-proof.mjs verify <file> --head <full sha>
//   local-proof.mjs setting    the merge_evidence value for the repository it is run in (plugin option not included)
// Each command is one program with its arguments, started without a shell. Not noticed: a program that hides its own
// failures or runs skipped or zero tests, edits restored before the run ends, assume-unchanged and ignored files.
// The receipt is evidence against mistakes, not against a dishonest author: anyone who can run this can also write
// the file. It holds no output, environment variables, usernames or paths; a command that would put one in it is
// refused. Run it inside the repository. Exit 0: ok. 1: a command failed or the receipt is not accepted. 2: refused.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeEvidence } from './hooks/lib/merge-evidence.mjs';

const SCHEMA = 'local-proof/1';
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const USAGE = 'usage: local-proof.mjs run --out <file> --base <train> --affected <part: why> ... -- <program> [<arg> ...] [-- ...]\n'
  + '       local-proof.mjs verify <file> --head <full sha>\n'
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

const digest = ({ digest: _, ...body }) => createHash('sha256').update(JSON.stringify(body)).digest('hex');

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

// npm and npx are scripts on Windows, which cannot start without a shell; run their entry file with node.
function start([program, ...args], cwd) {
  const npm = process.platform === 'win32' && /^(npm|npx)$/.exec(program)?.[1];
  const argv = npm ? [path.join(path.dirname(process.execPath), 'node_modules/npm/bin', `${npm}-cli.js`), ...args] : args;
  return spawnSync(npm ? process.execPath : program, argv, { cwd, stdio: 'inherit' });
}

function parseRun(argv) {
  const opts = { commands: [], affected: [] };
  let i = 0;
  for (; i < argv.length && argv[i] !== '--'; i += 2) {
    if (!['--out', '--base', '--affected'].includes(argv[i]) || !argv[i + 1]) throw new Refusal(USAGE);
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
  if (old?.schema !== SCHEMA) throw new Refusal('--out names a file that is not a receipt; choose another');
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
  const before = snapshot(cwd);
  if (before.status) throw new Refusal('the tree is dirty; commit first');
  const base = git(['rev-parse', '--verify', `${opts.base}^{commit}`], cwd);
  const folder = git(['rev-parse', '--show-prefix'], cwd).replace(/\/$/, '') || '.';
  if (personal(folder)) throw new Refusal('the working folder name holds a username');
  const receipt = {
    schema: SCHEMA,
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
    const r = start(command, cwd);
    receipt.commands.push({ command, exitCode: r.status ?? -1, durationMs: Date.now() - started });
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
export function reject(receipt, head, cwd = process.cwd()) {
  const text = (v) => typeof v === 'string' && v !== '';
  const complete = receipt?.schema === SCHEMA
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
  if (receipt.tree !== git(['rev-parse', '--verify', `${head}^{tree}`], cwd)) return 'the tree does not match the commit';
  return null;
}

export function verify(argv, cwd = process.cwd()) {
  const [file, flag, head, extra] = argv;
  if (!file || flag !== '--head' || !SHA.test(head ?? '') || extra) throw new Refusal(USAGE);
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(path.resolve(cwd, file), 'utf8')); } catch { receipt = null; }
  const why = reject(receipt, head, cwd);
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
