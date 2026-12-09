#!/usr/bin/env node
// PreCompact (manual and auto): print compaction instructions on stdout (the host adds them to the summary prompt).
// Uses the session's context ledger (${CLAUDE_PLUGIN_DATA}/context/<session_id>.md) when present, else generic text.
// Never blocks: any error ends in exit 0 with no output.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, isMain, parseInput, readStdin, safeSegment, str } from './lib/hook-io.mjs';

export const MAX_CHARS = 2000;
const FALLBACK_MS = 60 * 60 * 1000;

const RULES =
  'Doctrine compaction focus: keep live tasks with their ids, state and locators (branches, SHAs, PR URLs, agent ids, paths), ' +
  'open decisions and findings, and the user\'s instructions and constraints, in full. Reduce each finished task to one line ' +
  '(outcome and locator). Drop tool output, diffs and logs of finished work.';

export function ledgerPath(sessionId, env = process.env) {
  return path.join(dataDir(env), 'context', `${safeSegment(sessionId)}.md`);
}

/** The newest context/*.md modified within the last hour (covers latest.md, written when the session id was unknown). */
export function newestLedger(env = process.env, now = Date.now()) {
  const dir = path.join(dataDir(env), 'context');
  let best = null;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.md')) continue;
    const p = path.join(dir, f);
    const m = fs.statSync(p).mtimeMs;
    if (now - m <= FALLBACK_MS && (!best || m > best.m)) best = { p, m };
  }
  return best?.p ?? null;
}

export function build(input, env = process.env) {
  let ledger = '';
  try {
    const file = str(input?.session_id) && fs.existsSync(ledgerPath(input.session_id, env)) ? ledgerPath(input.session_id, env) : newestLedger(env);
    if (file) ledger = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
  } catch {
    ledger = '';
  }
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
