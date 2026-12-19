#!/usr/bin/env node
// Structured result gate for workflow leaves (agent_type "doctrine:<profile>", or first prompt starts "Role: leaf;").
// Primary: PreToolUse(SubagentHandback). The expected hand-back is a pointer line (doctrine-ref/1) naming the leaf's
// result file in the session's report inbox; the gate checks that the file exists inside the inbox, holds a valid
// result block and agrees with the line, and denies a bad pointer up to POINTER_MAX_DENIALS times (fail closed: the
// reason tells the leaf how to fix it). A full inline report is checked as before; a valid one is saved to the inbox
// and denied once with the exact pointer line to resend, so root receives one line instead of the report.
// Fallback: SubagentStop validates last_assistant_message when no handback was recorded; blocks at most once.
// The inline prose cap is PROSE_CAP_CHARS; a result file may hold FILE_PROSE_CAP_CHARS.
// Fails open on malformed input, unknown scope or a state or inbox write error.
import {
  isMain, isSubagent, preToolDecision, runHook, str,
} from './lib/hook-io.mjs';
import {
  captureLessons, gateReason, isWorkflowLeaf, loadSchema, logGateMiss, readState, schemaId, validateResultText, writeState,
} from './lib/result-block.mjs';
import {
  checkPointer, formatPointer, inboxDir, looksLikePointer, pointerReason, saveReport, slashed,
} from './lib/report-inbox.mjs';

export const MAX_BLOCKS = 1;
export const POINTER_MAX_DENIALS = 3;

const deny = (text) => preToolDecision('deny', `DOCTRINE-DENY:result-gate: ${text}`);

function inlineReason(input, errors, env) {
  const hint = ` Preferred: write the report to your inbox ${slashed(inboxDir(input.session_id, env))}/<task-id>.r<N>.md and hand back the one-line pointer (leaf return rules).`;
  return gateReason(errors, schemaId(loadSchema(env))) + hint;
}

function handlePointer(input, message, env) {
  const state = readState(input, env);
  const c = checkPointer(input, message, env);
  if (c.ok) {
    writeState(input, { ...state, handback: true, valid: true }, env);
    return null;
  }
  const n = state.pointerDenials ?? 0;
  if (n >= POINTER_MAX_DENIALS) {
    writeState(input, { ...state, handback: true, valid: false }, env);
    logGateMiss(input, 'pointer', [c.error], env);
    return null;
  }
  if (!writeState(input, { ...state, pointerDenials: n + 1 }, env)) return null;
  return deny(pointerReason(c.error, inboxDir(input.session_id, env)));
}

/** True when a valid block has what a pointer line needs (a schema-less check may pass a bare block). */
const pointable = (v) => typeof v?.task_id === 'string' && v.task_id.trim() !== '' && ['ready for review', 'blocked'].includes(v.status) && Array.isArray(v.verdicts);

function handleValidInline(input, message, value, state, env) {
  if (!pointable(value)) {
    writeState(input, { ...state, handback: true, valid: true }, env);
    return null;
  }
  if ((state.denials ?? 0) >= MAX_BLOCKS) {
    saveReport(input, message, value, env);
    writeState(input, { ...state, handback: true, valid: true }, env);
    return null;
  }
  const saved = saveReport(input, message, value, env);
  // Without a saved file there is nothing to point at: let the full report through, as before the inbox.
  if (!saved.ok || !writeState(input, { ...state, denials: (state.denials ?? 0) + 1 }, env)) {
    writeState(input, { ...state, handback: true, valid: true }, env);
    return null;
  }
  return deny(
    `Hand back the one-line pointer, not the full report. Your report is saved at ${slashed(saved.value)}. ` +
    `Resend SubagentHandback with exactly this message: ${formatPointer(value, saved.value)}`,
  );
}

function handlePreToolUse(input, env) {
  if (str(input.tool_name) !== 'SubagentHandback' || !isSubagent(input)) return null;
  const message = input.tool_input?.message;
  if (typeof message !== 'string') return null;
  if (!isWorkflowLeaf(input)) return null;
  if (looksLikePointer(message)) return handlePointer(input, message, env);
  const v = validateResultText(message, env);
  const state = readState(input, env);
  if (v.ok) return handleValidInline(input, message, v.value, state, env);
  if ((state.denials ?? 0) >= MAX_BLOCKS) {
    writeState(input, { ...state, handback: true, valid: false }, env);
    logGateMiss(input, 'handback', v.errors, env);
    return null;
  }
  // Persist the counter before denying; without persistence a deny could repeat forever, so fail open.
  if (!writeState(input, { ...state, denials: (state.denials ?? 0) + 1 }, env)) return null;
  return deny(inlineReason(input, v.errors, env));
}

/** The final message of a leaf that ended without a hand-back, validated as a pointer or an inline report. */
function stopVerdict(input, message, env) {
  if (looksLikePointer(message)) {
    const c = checkPointer(input, message, env);
    return c.ok
      ? { ok: true, value: c.value.result, lessons: true }
      : { ok: false, errors: [c.error], reason: pointerReason(c.error, inboxDir(input.session_id, env)) };
  }
  const v = validateResultText(message, env);
  // A valid block's lessons are kept even when only the prose cap failed; the inbox keeps only a fully valid report.
  if (v.ok && pointable(v.value)) saveReport(input, message, v.value, env);
  return { ok: v.ok, value: v.value, lessons: !!(v.blockValid && v.value), errors: v.errors, reason: inlineReason(input, v.errors ?? [], env) };
}

function handleSubagentStop(input, env) {
  if (!isSubagent(input)) return null;
  if (!isWorkflowLeaf(input)) return null;
  const state = readState(input, env);
  if (state.handback) return null;
  const v = stopVerdict(input, str(input.last_assistant_message), env);
  if (v.lessons) captureLessons(input, v.value, env);
  if (v.ok) return null;
  if (input.stop_hook_active === true || (state.stopBlocks ?? 0) >= MAX_BLOCKS) {
    logGateMiss(input, 'subagent-stop', v.errors, env);
    return null;
  }
  if (!writeState(input, { ...state, stopBlocks: (state.stopBlocks ?? 0) + 1 }, env)) return null;
  return { decision: 'block', reason: `DOCTRINE-DENY:result-gate: ${v.reason}` };
}

/** PreToolUse (SubagentHandback) or SubagentStop input from a workflow leaf: returns a deny or block decision object while the hand-back is invalid or not yet a pointer, else null. */
export function handle(input, env = process.env) {
  const ev = str(input.hook_event_name);
  if (ev === 'PreToolUse') return handlePreToolUse(input, env);
  if (ev === 'SubagentStop') return handleSubagentStop(input, env);
  return null;
}

if (isMain(import.meta.url)) await runHook('result-gate', handle);
