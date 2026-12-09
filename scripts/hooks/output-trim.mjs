#!/usr/bin/env node
// PostToolUse(Bash|PowerShell): when a command's combined stdout and stderr exceed the `trimChars` option,
// save the full output under ${CLAUDE_PLUGIN_DATA}/tool-output/<session_id>/ and return updatedToolOutput with the
// head and tail of each stream plus one marker line. Same shape as the original; fails open (output unchanged).
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, isMain, runHook, safeSegment, str } from './lib/hook-io.mjs';

export const DEFAULT_TRIM_CHARS = 12000;
export const KEEP_CHARS = 3000;
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const TOOLS = new Set(['Bash', 'PowerShell']);

/** The trimChars option: unset or invalid gives the default; 0 disables. */
export function trimThreshold(env = process.env) {
  const raw = str(env.CLAUDE_PLUGIN_OPTION_TRIMCHARS).trim();
  if (raw === '') return DEFAULT_TRIM_CHARS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_TRIM_CHARS;
}

function squeeze(text) {
  if (text.length <= KEEP_CHARS * 2) return { text, cut: 0 };
  const cut = text.length - KEEP_CHARS * 2;
  return { text: `${text.slice(0, KEEP_CHARS)}\n[... ${cut} chars omitted ...]\n${text.slice(-KEEP_CHARS)}`, cut };
}

function pruneOld(root, now) {
  try {
    for (const dir of fs.readdirSync(root)) {
      const d = path.join(root, dir);
      for (const f of fs.readdirSync(d)) {
        const p = path.join(d, f);
        if (now - fs.statSync(p).mtimeMs > RETENTION_MS) fs.rmSync(p, { force: true });
      }
      if (fs.readdirSync(d).length === 0) fs.rmdirSync(d);
    }
  } catch {
    /* pruning is best effort */
  }
}

export function handle(input, env = process.env) {
  if (input.hook_event_name && input.hook_event_name !== 'PostToolUse') return null;
  if (!TOOLS.has(str(input.tool_name))) return null;
  const threshold = trimThreshold(env);
  if (threshold === 0) return null;
  const resp = input.tool_response;
  if (!resp || typeof resp !== 'object' || Array.isArray(resp) || resp.isImage === true) return null;
  const stdout = typeof resp.stdout === 'string' ? resp.stdout : '';
  const stderr = typeof resp.stderr === 'string' ? resp.stderr : '';
  if (stdout.length + stderr.length <= threshold) return null;
  const out = squeeze(stdout);
  const err = squeeze(stderr);
  const cut = out.cut + err.cut;
  if (cut === 0) return null;

  const now = Date.now();
  const root = path.join(dataDir(env), 'tool-output');
  const dir = path.join(root, safeSegment(input.session_id));
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `${stamp}-${safeSegment(input.tool_use_id)}.txt`);
  const body = stderr ? `${stdout}\n--- stderr ---\n${stderr}` : stdout;
  fs.writeFileSync(file, body, 'utf8');
  pruneOld(root, now);

  const marker = `[trimmed ${cut} chars; full output: ${file}; read it with tail/grep]`;
  const updated = { ...resp, stdout: out.text ? `${out.text}\n${marker}` : marker, stderr: err.text };
  return { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: updated } };
}

if (isMain(import.meta.url)) await runHook('output-trim', handle);
