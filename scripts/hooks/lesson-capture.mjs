#!/usr/bin/env node
// PostToolUse(SubagentHandback): append the result block's lessons to ${CLAUDE_PLUGIN_DATA}/lesson-candidates.jsonl,
// deduplicated by agent_id + task_id. Silent; fails open.
import { isMain, isSubagent, runHook, str } from './lib/hook-io.mjs';
import { captureLessons, extractResult, loadSchema, schemaId } from './lib/result-block.mjs';

/** PostToolUse input for a subagent SubagentHandback: appends the result block's lessons to the candidates file. Always returns null. */
export function handle(input, env = process.env) {
  if (input.hook_event_name && input.hook_event_name !== 'PostToolUse') return null;
  if (str(input.tool_name) !== 'SubagentHandback' || !isSubagent(input)) return null;
  const message = input.tool_input?.message;
  if (typeof message !== 'string') return null;
  const r = extractResult(message, schemaId(loadSchema(env)));
  if (r.found) captureLessons(input, r.value, env);
  return null;
}

if (isMain(import.meta.url)) await runHook('lesson-capture', handle);
