#!/usr/bin/env node
// PreToolUse (Bash|PowerShell|Edit|Write|NotebookEdit), Claude Code only: keeps a subagent on the agent's side of a
// live plan (plan tool 0.2.0 and later). It refuses the coordinating session's statements (`--as root`,
// `--branch-copy`) and file edits inside a registered live folder. Root is never checked, and nothing is checked
// until the tool's registry of live plans (live.json in its state folder) lists a plan. It stops mistakes, not intent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMain, isSubagent, preToolDecision, runHook, str } from './lib/hook-io.mjs';
import { parseCommands } from './lib/shell-parse.mjs';

/** Longest command read, as in the Git guard. */
const MAX_COMMAND_CHARS = 1000000;
const MAX_DEPTH = 3;
/** A command holding one of these runs some of its arguments, or its standard input, as a command line. */
const RUNNERS = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell', 'cmd', 'eval', 'iex', 'invoke-expression',
  'env', 'sudo', 'xargs', 'nohup', 'timeout', 'start-process']);
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit']);

const stateDir = (env) => env.IMPERIUM_PLAN_STATE_DIR || path.join(os.homedir(), '.imperium-tools', 'plan-state');

/** The live plans' folders: [] when there is no live plan, null when the registry is there but cannot be read. */
export function liveFolders(env) {
  let text;
  try {
    text = fs.readFileSync(path.join(stateDir(env), 'live.json'), 'utf8');
  } catch (e) {
    return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? [] : null;
  }
  try {
    const plans = Object.values(JSON.parse(text).plans);
    const folders = plans.flatMap((plan) => [plan.worktree, plan.plan]);
    return folders.every((folder) => typeof folder === 'string' && folder) ? folders : null;
  } catch {
    return null;
  }
}

const programName = (word) => word.split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd)$/, '');

const statesRoot = (words) => words.some((word, i) =>
  word === '--branch-copy' || word === '--as=root' || (word === '--as' && words[i + 1] === 'root'));

/** True when a command line, or one it hands to a shell, passes a coordinating session's statement. */
function passesRootStatement(command, shell, depth = 0) {
  return parseCommands(command, { shell }).some(({ words, stdin }) => {
    if (statesRoot(words)) return true;
    const runner = words.map(programName).find((name) => RUNNERS.has(name));
    if (!runner || depth >= MAX_DEPTH) return false;
    const inner = runner === 'pwsh' || runner === 'powershell' ? 'powershell' : 'bash';
    return [...words.filter((word) => /\s/.test(word)), ...(stdin ?? []).map((body) => body.text)]
      .some((text) => passesRootStatement(text, inner, depth + 1));
  });
}

/** The real path of the nearest part that exists, with the rest appended, so links and short names compare alike. */
function realish(target) {
  try {
    return fs.realpathSync.native(target);
  } catch {
    const parent = path.dirname(target);
    return parent === target ? target : path.join(realish(parent), path.basename(target));
  }
}

const isInside = (folder, target) => {
  const relative = path.relative(realish(path.resolve(folder)), target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

const deny = (rule, message) => preToolDecision('deny', `DOCTRINE-DENY:${rule}: ${message}`);
const UNREADABLE = 'this call cannot be read, and a live plan exists. Send a plain command or file path.';

function checkCommand(input, tool) {
  const command = input.tool_input?.command;
  if (typeof command !== 'string' || command.length > MAX_COMMAND_CHARS) return deny('plan-unreadable', UNREADABLE);
  // The statements are the plan tool's; another program's `--as root` is not this guard's business.
  if (!/plan/i.test(command) || !passesRootStatement(command, tool === 'PowerShell' ? 'powershell' : 'bash')) return null;
  return deny('plan-root', '`--as root` and `--branch-copy` are the coordinating session\'s. Name no plan or node, use `claim renew`, `update` and `claim end --pr`, and report what root has to do.');
}

function checkEdit(input, folders) {
  const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (typeof file !== 'string' || !file) return deny('plan-unreadable', UNREADABLE);
  const target = realish(path.resolve(str(input.cwd) || process.cwd(), file));
  return folders.some((folder) => isInside(folder, target))
    ? deny('plan-files', 'this file is inside a live plan. Never edit plan files; report with `plan.mjs update` from your claimed worktree.')
    : null;
}

/** PreToolUse handler: a denial for a subagent, or null to leave the call to the host. */
export function handle(input, env = process.env) {
  if (input.hook_event_name && input.hook_event_name !== 'PreToolUse') return null;
  const tool = str(input.tool_name);
  if (!isSubagent(input) || !(COMMAND_TOOLS.has(tool) || EDIT_TOOLS.has(tool))) return null;
  const folders = liveFolders(env);
  if (folders && !folders.length) return null;
  try {
    if (COMMAND_TOOLS.has(tool)) return checkCommand(input, tool);
    // A registry this guard cannot read names no folder; the plan tool itself refuses to write with one.
    return folders ? checkEdit(input, folders) : null;
  } catch {
    return deny('plan-unreadable', UNREADABLE);
  }
}

if (isMain(import.meta.url)) await runHook('plan-guard', handle);
