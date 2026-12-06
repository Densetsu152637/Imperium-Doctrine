// Workflow loader for the SessionStart hook: the root workflow, a "read before acting" directive and the
// workflow's CLAUDE.md (imports expanded one level) unless the user's ~/.claude/CLAUDE.md already imports it.
// Ported from the Hit The Ground Running instructions loader (hooks/logic.ts, hooks/register.ts).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginRoot, str } from './hook-io.mjs';

export const SOURCES = ['startup', 'clear', 'compact', 'resume', 'fork'];

const fwd = (p) => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
const norm = (p) => fwd(path.resolve(String(p))).toLowerCase();

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).join('\n').trim();
}

/** Resolve the workflow root: option workflowDir (env CLAUDE_PLUGIN_OPTION_WORKFLOWDIR) or the plugin root. */
export function workflowRoot(env = process.env) {
  let dir = str(env.CLAUDE_PLUGIN_OPTION_WORKFLOWDIR).trim();
  if (!dir) return { dir: fwd(pluginRoot(env)), custom: false };
  if (dir === '~' || dir.startsWith('~/') || dir.startsWith('~\\')) dir = path.join(os.homedir(), dir.slice(1));
  return { dir: fwd(path.resolve(dir)), custom: true };
}

/** The user's Claude config directory (holds CLAUDE.md). */
export function userClaudeDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR : path.join(os.homedir(), '.claude');
}

/** The path an `@` import line names: `\ ` is an escaped space, `~/` is home, relative paths resolve from dir. */
export function importPath(spec, dir) {
  let p = spec.trim().replace(/\\ /g, ' ');
  if (p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(2));
  return path.resolve(dir, p);
}

const IMPORT_LINE = /^\s*@(\S.*)$/;

/** True when the user's CLAUDE.md has an `@` import line (one level) naming the workflow's CLAUDE.md. */
export function userImportsWorkflow(root, env = process.env) {
  const dir = userClaudeDir(env);
  let text;
  try {
    text = readText(path.join(dir, 'CLAUDE.md'));
  } catch {
    return false;
  }
  const want = norm(path.join(root, 'CLAUDE.md'));
  for (const line of text.split('\n')) {
    const m = IMPORT_LINE.exec(line);
    if (m && norm(importPath(m[1], dir)) === want) return true;
  }
  return false;
}

/** Make a workflow file's relative Markdown links absolute so they resolve from any project. */
export function absoluteLinks(text, dir, parent) {
  return text
    .replace(/\]\(\.\.\//g, `](${parent}/`)
    .replace(/\]\((?!https?:|[A-Za-z]:|\/|#)/g, `](${dir}/`);
}

/** A CLAUDE.md with its `@` import lines replaced by the files they name (one level), links made absolute. */
export function expandImportsOnce(text, dir, { expand = true } = {}) {
  const parent = fwd(path.dirname(dir));
  const out = [];
  for (const line of absoluteLinks(text, fwd(dir), parent).split('\n')) {
    const m = IMPORT_LINE.exec(line);
    if (!m) {
      out.push(line);
      continue;
    }
    const file = importPath(m[1], dir);
    if (!expand) {
      out.push(`${line} (not expanded here: read ${fwd(file)} yourself)`);
      continue;
    }
    try {
      out.push(absoluteLinks(readText(file), fwd(path.dirname(file)), fwd(path.dirname(path.dirname(file)))));
    } catch {
      out.push(`${line} (could not be read here: read ${fwd(file)} yourself)`);
    }
  }
  return out.join('\n');
}

const HOW = { compact: 'compacted', resume: 'resumed', fork: 'forked' };

export function directive(source, root) {
  const resumed = Object.hasOwn(HOW, source);
  const lines = [
    `[Imperium Doctrine workflow loader, source=${source || 'startup'}] You are the top-level root; subagents ignore this message. The root workflow (${root}/workflows/AGENTS.root.md) is loaded below; its relative links resolve from ${root}/workflows/ (not from the project).`,
  ];
  if (resumed) {
    lines.push(`Context was ${HOW[source]}: summaries are pointers, not rules; follow the recovery skill \`doctrine:recovery\` (Context recovery) before substantive execution, dispatch or publication.`);
  }
  lines.push(`${resumed ? 'Before substantive work, re-read' : 'Before acting on the request, read'} the intake owners named in its owner index for this request (at least ${root}/workflows/root-delegation.md#delegation-default), then load further owners by trigger.`);
  return lines.join('\n');
}

/**
 * The workflow part: directive plus the full root workflow. Returns { full, pointer } (pointer is the short
 * fallback when full would not fit), a bare note when the root workflow is unreadable, or null.
 */
export function buildWorkflowPart(source, env = process.env) {
  const { dir: root } = workflowRoot(env);
  const file = `${root}/workflows/AGENTS.root.md`;
  let text;
  try {
    text = readText(file);
  } catch {
    const note = `[Imperium Doctrine workflow loader] ${file} could not be read. Read it and ${root}/CLAUDE.md yourself before acting, as the top-level root.`;
    return { full: note, pointer: note, unreadable: true };
  }
  const head = directive(source, root);
  // Links stay relative: making them absolute would add about 2,000 characters and push the file over the cap.
  const body = text;
  return {
    full: `${head}\n\n===== ${file} =====\n${body}`,
    pointer: `${head}\nThe root workflow is too large to inject here: read ${file} in full before acting.`,
  };
}

/** The instructions part: the workflow's CLAUDE.md, unless the user's CLAUDE.md already imports it. */
export function buildInstructionsPart(env = process.env) {
  const { dir: root } = workflowRoot(env);
  try {
    readText(`${root}/workflows/AGENTS.root.md`);
  } catch {
    return null; // the workflow part already names the unreadable path
  }
  if (userImportsWorkflow(root, env)) return null;
  const file = `${root}/CLAUDE.md`;
  let text;
  try {
    text = readText(file);
  } catch {
    const note = `[Imperium Doctrine workflow loader] ${file} could not be read. Read it and the files it imports yourself before acting.`;
    return { full: note, pointer: note };
  }
  const header = `===== ${file} (imports expanded; loaded by the workflow loader because your CLAUDE.md does not import it) =====`;
  const expanded = `${header}\n${expandImportsOnce(text, root)}`;
  const unexpanded = `${header}\n${expandImportsOnce(text, root, { expand: false })}`;
  return { full: expanded, mid: unexpanded, pointer: `Read ${file} and the files it imports (${root}/AGENTS.md) yourself before acting.` };
}
