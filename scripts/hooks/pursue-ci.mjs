#!/usr/bin/env node
// PostToolUse(Bash|PowerShell): applies the failure-signature register (skills/pursue/signatures.md) to command
// output. A failure block that matches a live signature exactly is replaced by one `classified: <label>` line; one
// that matches only an expired signature keeps its text under a `re-check:` line. The full original output is saved
// under ${CLAUDE_PLUGIN_DATA}/pursue/ci-output/<session_id>/ and named in a final marker line, then the result is
// trimmed like output-trim does (output-trim skips responses this hook classifies). Advisory only: it never denies,
// never blocks and never approves. On any error, an unreadable register or no match it prints nothing, so the model
// sees the raw output (fail open toward the model).
import fs from 'node:fs';
import path from 'node:path';
import { filterResponse } from '../pursue/ci-filter.mjs';
import { pursueDir, tryCatch } from '../pursue/result.mjs';
import { isMain, runHook, safeSegment, trace } from './lib/hook-io.mjs';
import { trimResponse } from './output-trim.mjs';

/** Save the unfiltered output and return its path. May throw on IO errors. */
function saveOriginal(input, env) {
  const dir = path.join(pursueDir(env), 'ci-output', safeSegment(input.session_id));
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `${stamp}-${safeSegment(input.tool_use_id)}.txt`);
  const r = input.tool_response;
  const body = typeof r.stderr === 'string' && r.stderr ? `${r.stdout ?? ''}\n--- stderr ---\n${r.stderr}` : String(r.stdout ?? '');
  fs.writeFileSync(file, body, 'utf8');
  return file;
}

function markerLine(f, file) {
  const parts = [];
  if (f.classified.length) parts.push(`${f.classified.length} failure(s) classified (${[...new Set(f.classified.map((c) => c.id))].join(', ')})`);
  if (f.rechecks.length) parts.push(`${f.rechecks.length} expired signature(s) need a re-check`);
  return `[pursue: ${parts.join('; ')}; unfiltered output: ${file}]`;
}

/** PostToolUse input: the updated tool output, or null (output unchanged). */
export function handle(input, env = process.env, deps = {}) {
  const f = tryCatch(() => filterResponse(input, env, deps));
  if (!f.ok || !f.value.ok) {
    trace('pursue-ci', input, { skipped: f.ok ? f.value.error : f.error }, env);
    return null;
  }
  if (f.value.value === null) return null;
  const found = f.value.value;
  const file = saveOriginal(input, env);
  const marked = { ...found.resp, stdout: `${found.resp.stdout ?? ''}\n${markerLine(found, file)}` };
  const updated = trimResponse(input, marked, env) ?? marked;
  return { hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: updated } };
}

if (isMain(import.meta.url)) await runHook('pursue-ci', handle);
