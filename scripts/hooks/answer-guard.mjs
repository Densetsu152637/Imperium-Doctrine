#!/usr/bin/env node
// PreToolUse (mcp__imperium__respond_permission|mcp__imperium__answer_questions): a subagent never decides on its own.
// - answer_questions from a subagent: denied (the user's or root's call).
// - respond_permission "deny" passes; "allow_for_session" is denied (it widens the grant beyond one request).
// - respond_permission "allow" passes only when `fetchPending` returns the daemon's own record of that request, the
//   request id matches, and the deterministic classifier (scripts/shepherd/classify.mjs, owner scope OD6: plain file
//   operations whose every path resolves inside the session's environment folders) returns confined. Everything
//   else, and any error, is denied. Root (no agent_id) is never affected.
// `fetchPending(sessionId, requestId)` must return { request: { request_id, session_id, tool, args }, folders } from the
// daemon (an Imperium MCP read), never from model-supplied text. No such source exists yet, so the default returns null
// and every subagent allow is denied until Imperium exposes structured request arguments.
import { classify, validateFolders } from '../shepherd/classify.mjs';
import { isMain, isSubagent, parseInput, preToolDecision, readStdin, str, trace } from './lib/hook-io.mjs';

const RESPOND = 'mcp__imperium__respond_permission';
const ANSWER = 'mcp__imperium__answer_questions';
const deny = (why) => preToolDecision('deny', `DOCTRINE-DENY:root-answers: ${why}`);

/** The daemon's record of a pending request, or null. Replace when Imperium exposes structured request arguments. */
export async function noPendingSource() {
  return null;
}

/**
 * @param {object} input PreToolUse input
 * @param {{ fetchPending?: Function, protect?: string[] }} deps
 * @returns {Promise<object|null>} a deny decision, or null to let the call proceed
 */
export async function handle(input, { fetchPending = noPendingSource, protect = [] } = {}) {
  try {
    if (input.hook_event_name && input.hook_event_name !== 'PreToolUse') return null;
    const tool = str(input.tool_name);
    if (tool !== RESPOND && tool !== ANSWER) return null;
    if (!isSubagent(input)) return null;
    if (tool === ANSWER) return deny('subagents do not answer session questions; return them to root.');
    const ti = input.tool_input;
    if (!ti || typeof ti !== 'object') return deny('unparseable tool input.');
    if (ti.decision === 'deny') return null;
    if (ti.decision !== 'allow') return deny('subagents may only allow one request at a time, never for the session.');
    if (typeof ti.session_id !== 'string' || !ti.session_id || !Number.isInteger(ti.request_id)) return deny('unparseable session or request id.');
    const got = await fetchPending(ti.session_id, ti.request_id);
    if (!got || !got.request) return deny('no daemon record of this request to verify.');
    if (got.request.request_id !== ti.request_id || got.request.session_id !== ti.session_id) return deny('request id or session does not match the daemon record.');
    const v = validateFolders(got.folders, { protect });
    if (!v.ok) return deny(`folder set refused: ${v.reason}`);
    const c = classify(got.request, v.folders, { ownSession: ti.session_id });
    return c.decision === 'confined' ? null : deny(`escalate to root: ${c.reason}`);
  } catch (e) {
    return deny(`hook error, failing closed: ${e?.message ?? e}`);
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = 0;
  let out;
  try {
    const input = parseInput(await readStdin());
    out = input ? await handle(input) : deny('unreadable hook input, failing closed.');
    try { trace('answer-guard', input, { out: out ? 'deny' : 'none' }); } catch { /* tracing never affects behavior */ }
  } catch (e) {
    out = deny(`hook error, failing closed: ${e?.message ?? e}`);
  }
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
}
