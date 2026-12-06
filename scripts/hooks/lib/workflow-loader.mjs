// Workflow loader for the SessionStart hook: the root workflow, a "read before acting" directive and the
// instructions part: on clear/compact/resume/fork the user's ~/.claude/CLAUDE.md with imports expanded
// recursively (depth 5, each file once), plus the workflow's CLAUDE.md unless the user's file reaches it; on
// startup (the host loads CLAUDE.md itself) only the workflow's CLAUDE.md when the user's file does not reach it.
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

/** Make a workflow file's relative Markdown links absolute so they resolve from any project. */
export function absoluteLinks(text, dir, parent) {
  return text
    .replace(/\]\(\.\.\//g, `](${parent}/`)
    .replace(/\]\((?!https?:|[A-Za-z]:|\/|#)/g, `](${dir}/`);
}

export const MAX_DEPTH = 5;

/**
 * A CLAUDE.md-style file with its `@` import lines replaced by the files they name, recursively (depth
 * MAX_DEPTH, each file once per `seen` set), relative links made absolute from each file's own folder.
 * An unreadable import keeps its line plus a note; with expand false the top file's imports are only noted.
 * Returns { text }, or null when the top file cannot be read.
 */
export function expandFile(file, { expand = true, seen = new Set(), depth = 0 } = {}) {
  let raw;
  try {
    raw = readText(file);
  } catch {
    return null;
  }
  seen.add(norm(file));
  const dir = path.dirname(file);
  const out = [];
  for (const line of absoluteLinks(raw, fwd(dir), fwd(path.dirname(dir))).split('\n')) {
    const m = IMPORT_LINE.exec(line);
    if (!m) {
      out.push(line);
      continue;
    }
    const target = importPath(m[1], dir);
    if (!expand || depth >= MAX_DEPTH) {
      out.push(`${line} (not expanded here: read ${fwd(target)} yourself)`);
    } else if (seen.has(norm(target))) {
      out.push(`${line} (already included above)`);
    } else {
      const sub = expandFile(target, { expand, seen, depth: depth + 1 });
      out.push(sub ? sub.text : `${line} (could not be read here: read ${fwd(target)} yourself)`);
    }
  }
  return { text: out.join('\n') };
}

/** True when the user's CLAUDE.md reaches the workflow's CLAUDE.md through `@` imports (any depth up to 5). */
export function userImportsWorkflow(root, env = process.env) {
  const seen = new Set();
  if (!expandFile(path.join(userClaudeDir(env), 'CLAUDE.md'), { seen })) return false;
  return seen.has(norm(path.join(root, 'CLAUDE.md')));
}

const HOW = { compact: 'compacted', resume: 'resumed', fork: 'forked' };
const HOW_ANY = { ...HOW, clear: 'cleared' };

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

/**
 * The instructions part. startup: the host already loads the user's CLAUDE.md, so only the workflow's CLAUDE.md
 * (when the user's file does not reach it). clear/compact/resume/fork: the user's ~/.claude/CLAUDE.md with imports
 * expanded recursively, plus the workflow's CLAUDE.md when the user's file does not reach it. Returns
 * { full, mid, pointer } or null. The hook output carries one additionalContext string per hook run, so an
 * oversized part degrades (unexpanded, then pointer) rather than splitting.
 */
export function buildInstructionsPart(source, env = process.env) {
  const { dir: root } = workflowRoot(env);
  try {
    readText(`${root}/workflows/AGENTS.root.md`);
  } catch {
    return null; // the workflow part already names the unreadable path
  }
  const wfFile = `${root}/CLAUDE.md`;
  const userFile = fwd(path.join(userClaudeDir(env), 'CLAUDE.md'));
  const reinject = Object.hasOwn(HOW_ANY, source);
  const full = [];
  const mid = [];
  const pointers = [];
  const seen = new Set();
  let prefix = '';
  const u = expandFile(userFile, { seen }); // also records which files the user file reaches
  if (reinject) {
    if (u) {
      prefix = `Context was ${HOW_ANY[source]}: summaries are pointers, not rules; the user's instructions below are the rules again (subagents ignore this message).`;
      full.push(`===== ${userFile} (imports expanded) =====\n${u.text}`);
      mid.push(`===== ${userFile} (imports not expanded) =====\n${expandFile(userFile, { expand: false }).text}`);
      pointers.push(`${userFile} and the files it imports`);
    }
  }
  if (!seen.has(norm(wfFile))) {
    const wf = expandFile(wfFile, { seen });
    if (!wf) {
      const note = `[Imperium Doctrine workflow loader] ${wfFile} could not be read. Read it and the files it imports yourself before acting.`;
      full.push(note);
      mid.push(note);
    } else {
      const header = (x) => `===== ${wfFile} (imports ${x}; loaded by the workflow loader because your CLAUDE.md does not import it) =====`;
      full.push(`${header('expanded')}\n${wf.text}`);
      mid.push(`${header('not expanded')}\n${expandFile(wfFile, { expand: false }).text}`);
    }
    pointers.push(`${wfFile} and the files it imports`);
  }
  if (!full.length) return null;
  const join = (list) => [prefix, ...list].filter(Boolean).join('\n\n');
  return {
    full: join(full),
    mid: join(mid),
    pointer: `${prefix ? `${prefix}\n` : ''}Read ${pointers.join(' and ')} yourself before acting.`,
  };
}
