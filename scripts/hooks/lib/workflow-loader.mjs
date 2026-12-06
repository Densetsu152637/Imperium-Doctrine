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

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function absTarget(t, dir, parent) {
  if (!t || t.startsWith('#') || t.startsWith('/') || t.startsWith('<') || SCHEME.test(t)) return t;
  if (t.startsWith('../')) return `${parent}/${t.slice(3)}`;
  return `${dir}/${t}`;
}

/**
 * Make a file's relative Markdown links absolute so they resolve from any project: inline `](target`
 * and reference definitions `[ref]: target`. Targets with a URL scheme (https:, mailto:, ftp:, a drive
 * letter), anchors and absolute paths are left alone.
 */
export function absoluteLinks(text, dir, parent) {
  return text
    .replace(/\]\(([^)\s]*)/g, (m, t) => `](${absTarget(t, dir, parent)}`)
    // Footnotes ([^1]: ...) and prose like `[Note]: see docs` are not definitions: the target must be a
    // single token followed only by an optional title.
    .replace(/^(\s{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*)(\S+)(?=[ \t]*(?:$|["'(]))/gm, (m, pre, t) => `${pre}${absTarget(t, dir, parent)}`);
}

export const MAX_DEPTH = 5;

const FENCE = /^\s*(`{3,}|~{3,})/;
// An `@` token that starts a line or follows whitespace; `\ ` is an escaped space. Emails (a@b.c) never match.
const INLINE_IMPORT = /(^|\s)@((?:\\ |[^\s`])+)/g;
const PATHLIKE = /[\\/]|\.[A-Za-z0-9]{1,8}$|^[A-Za-z]:/;

/** The path a mid-line `@` token names, or null when it does not look like a file path. */
function inlinePath(tok) {
  const t = tok.replace(/[.,;:!?)\]'"]+$/, '');
  return t && PATHLIKE.test(t) ? t : null;
}

/**
 * A CLAUDE.md-style file with its `@` imports replaced by the files they name, recursively (depth
 * MAX_DEPTH, each file once per `seen` set), relative links made absolute from each file's own folder.
 * Like the host, imports inside fenced code blocks and inline code spans are left alone. A line that is
 * only an import is replaced (an unreadable one keeps its line plus a note; with expand false imports get a
 * "not expanded" note); a path-like `@token` in the middle of a line is replaced by the file's text, and
 * left as written when it cannot be expanded. Returns { text }, or null when the top file cannot be read.
 */
export function expandFile(file, { expand = true, seen = new Set(), depth = 0, already = 'already included above' } = {}) {
  let raw;
  try {
    raw = readText(file);
  } catch {
    return null;
  }
  seen.add(norm(file));
  const dir = path.dirname(file);
  const parent = fwd(path.dirname(dir));
  const sub = (tok) => {
    const target = importPath(tok, dir);
    if (!expand || depth >= MAX_DEPTH || seen.has(norm(target))) return { target, kind: seen.has(norm(target)) ? 'seen' : 'skip' };
    const r = expandFile(target, { expand, seen, depth: depth + 1, already });
    return r ? { target, kind: 'ok', text: r.text } : { target, kind: 'fail' };
  };
  const out = [];
  let fence = null;
  for (const line of raw.split('\n')) {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      out.push(line);
      continue;
    }
    if (f) {
      fence = f[1];
      out.push(line);
      continue;
    }
    const whole = /^\s*@(\S.*)$/.exec(line);
    if (whole && !line.includes('`')) {
      const r = sub(whole[1]);
      const shown = absoluteLinks(line, fwd(dir), parent);
      if (r.kind === 'ok') out.push(r.text);
      else if (r.kind === 'seen') out.push(`${shown} (${already})`);
      else if (r.kind === 'fail') out.push(`${shown} (could not be read here: read ${fwd(r.target)} yourself)`);
      else out.push(`${shown} (not expanded here: read ${fwd(r.target)} yourself)`);
      continue;
    }
    const parts = line.split(/(`+[^`]*`+)/);
    for (let i = 0; i < parts.length; i += 2) {
      parts[i] = absoluteLinks(parts[i], fwd(dir), parent).replace(INLINE_IMPORT, (m, pre, tok) => {
        const pth = inlinePath(tok);
        if (!pth || !expand) return m;
        const r = sub(pth);
        return r.kind === 'ok' ? `${pre}${r.text}${tok.slice(pth.length)}` : m;
      });
    }
    out.push(parts.join(''));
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
    const wf = expandFile(wfFile, { seen, already: reinject && u ? 'already included above' : 'already loaded' });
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
