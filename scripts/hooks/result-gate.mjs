#!/usr/bin/env node
// Structured result gate for workflow leaves (agent_type "doctrine:<profile>", or first prompt starts "Role: leaf;").
// Primary: PreToolUse(SubagentHandback) validates the report once per agent and denies a bad one a single time.
// Fallback: SubagentStop validates last_assistant_message when no handback was recorded; blocks at most once.
// Both paths also enforce the prose cap: text outside the result block may hold at most PROSE_CAP_CHARS characters.
// Fails open on malformed input, unknown scope or IO errors.
import {
  isMain, isSubagent, preToolDecision, runHook, str,
} from './lib/hook-io.mjs';
import {
  captureLessons, gateReason, isWorkflowLeaf, loadSchema, logGateMiss, readState, schemaId, validateResultText, writeState,
} from './lib/result-block.mjs';

export const MAX_BLOCKS = 1;

function handlePreToolUse(input, env) {
  if (str(input.tool_name) !== 'SubagentHandback' || !isSubagent(input)) return null;
  const message = input.tool_input?.message;
  if (typeof message !== 'string') return null;
  if (!isWorkflowLeaf(input)) return null;
  const v = validateResultText(message, env);
  const state = readState(input, env);
  if (v.ok) {
    writeState(input, { ...state, handback: true, valid: true }, env);
    return null;
  }
  if ((state.denials ?? 0) >= MAX_BLOCKS) {
    writeState(input, { ...state, handback: true, valid: false }, env);
    logGateMiss(input, 'handback', v.errors, env);
    return null;
  }
  // Persist the counter before denying; without persistence a deny could repeat forever, so fail open.
  if (!writeState(input, { ...state, denials: (state.denials ?? 0) + 1 }, env)) return null;
  return preToolDecision('deny', `DOCTRINE-DENY:result-gate: ${gateReason(v.errors, schemaId(loadSchema(env)))}`);
}

function handleSubagentStop(input, env) {
  if (!isSubagent(input)) return null;
  if (!isWorkflowLeaf(input)) return null;
  const state = readState(input, env);
  if (state.handback) return null;
  const message = str(input.last_assistant_message);
  const v = validateResultText(message, env);
  // A valid block's lessons are kept even when only the prose cap failed (capture deduplicates per agent and task).
  if (v.blockValid && v.value) captureLessons(input, v.value, env);
  if (v.ok) return null;
  if (input.stop_hook_active === true || (state.stopBlocks ?? 0) >= MAX_BLOCKS) {
    logGateMiss(input, 'subagent-stop', v.errors, env);
    return null;
  }
  if (!writeState(input, { ...state, stopBlocks: (state.stopBlocks ?? 0) + 1 }, env)) return null;
  return { decision: 'block', reason: `DOCTRINE-DENY:result-gate: ${gateReason(v.errors, schemaId(loadSchema(env)))}` };
}

/** PreToolUse (SubagentHandback) or SubagentStop input from a workflow leaf: returns a deny or block decision object while the result block is invalid (at most MAX_BLOCKS times), else null. */
export function handle(input, env = process.env) {
  const ev = str(input.hook_event_name);
  if (ev === 'PreToolUse') return handlePreToolUse(input, env);
  if (ev === 'SubagentStop') return handleSubagentStop(input, env);
  return null;
}

if (isMain(import.meta.url)) await runHook('result-gate', handle);
