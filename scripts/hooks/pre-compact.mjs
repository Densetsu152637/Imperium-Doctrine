#!/usr/bin/env node
// PreCompact (manual and auto): print compaction instructions on stdout (the host adds them to the summary prompt).
// Uses the session's context ledger (${CLAUDE_PLUGIN_DATA}/context/<session_id>.md) when present, else generic text.
// Never blocks: any error ends in exit 0 with no output.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, isMain, parseInput, readStdin, safeSegment, str, trace } from './lib/hook-io.mjs';

export const MAX_CHARS = 2000;
const FALLBACK_MS = 60 * 60 * 1000;

const RULES =
  'Doctrine compaction focus: keep live tasks with their ids, state and locators (branches, SHAs, PR URLs, agent ids, paths), ' +
  'open decisions and findings, and the user\'s instructions and constraints, in full. Reduce each finished task to one line ' +
  '(outcome and locator). Drop tool output, diffs and logs of finished work.';

/** Path of the context ledger for a session id. */
export function ledgerPath(sessionId, env = process.env) {
  return path.join(dataDir(env), 'context', `${safeSegment(sessionId)}.md`);
}

/** context/latest.md (written when the session id was unknown) if modified within the last hour. Never another session's file. */
export function latestLedger(env = process.env, now = Date.now()) {
  const p = path.join(dataDir(env), 'context', 'latest.md');
  try {
    return now - fs.statSync(p).mtimeMs <= FALLBACK_MS ? p : null;
  } catch {
    return null;
  }
}

/** Compaction instructions for a PreCompact input: the fixed rules plus the session's context ledger when one exists, capped at MAX_CHARS. Returns text. */
export function build(input, env = process.env) {
  let ledger = '';
  let source = 'none';
  try {
    const own = str(input?.session_id) ? ledgerPath(input.session_id, env) : null;
    const hasOwn = own && fs.existsSync(own);
    const file = hasOwn ? own : latestLedger(env);
    if (file) {
      ledger = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
      if (ledger) {
        source = hasOwn ? 'own' : 'latest';
        ledger = `Ledger written ${fs.statSync(file).mtime.toISOString()}:\n${ledger}`;
      }
    }
  } catch {
    ledger = '';
    source = 'none';
  }
  trace('pre-compact', input, { ledger: source }, env);
  if (!ledger) return RULES;
  const head = `${RULES}\nThe session's context ledger follows; treat it as the authoritative state to preserve.\n`;
  const room = MAX_CHARS - head.length;
  const body = ledger.length <= room ? ledger : `${ledger.slice(0, Math.max(0, room - 40))}\n[ledger truncated]`;
  return head + body;
}

if (isMain(import.meta.url)) {
  process.exitCode = 0;
  try {
    const input = parseInput(await readStdin());
    if (input && (!input.hook_event_name || input.hook_event_name === 'PreCompact')) process.stdout.write(build(input) + '\n');
  } catch {
    /* fail open */
  }
  process.exitCode = 0;
}
