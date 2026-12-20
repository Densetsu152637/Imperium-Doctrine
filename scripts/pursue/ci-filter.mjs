// The CI classification step shared by the pursue-ci hook and output-trim: applies the signature register to a
// Bash or PowerShell tool response. Returns a Result: null when nothing matched (or the input is not a command
// response), else the updated response with what was classified. Any error is a Result error; callers then leave the
// output unchanged, so the failure text reaches the model.
import { ok } from './result.mjs';
import { classifyText, readRegister } from './signatures.mjs';

const TOOLS = new Set(['Bash', 'PowerShell']);

/** True when the input is a PostToolUse response of a command tool with text streams. */
export function isCommandResponse(input) {
  if (input?.hook_event_name && input.hook_event_name !== 'PostToolUse') return false;
  if (!TOOLS.has(input?.tool_name)) return false;
  const r = input.tool_response;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.isImage === true) return false;
  return typeof r.stdout === 'string' || typeof r.stderr === 'string';
}

/** Classify a command response against the register (deps.readRegister for tests). */
export function filterResponse(input, env = process.env, deps = {}) {
  if (!isCommandResponse(input)) return ok(null);
  const reg = (deps.readRegister ?? readRegister)(env);
  if (!reg.ok) return reg;
  if (reg.value.length === 0) return ok(null);
  const resp = input.tool_response;
  const streams = ['stdout', 'stderr'].filter((k) => typeof resp[k] === 'string');
  const results = Object.fromEntries(streams.map((k) => [k, classifyText(resp[k], reg.value)]));
  const classified = streams.flatMap((k) => results[k].classified);
  const rechecks = streams.flatMap((k) => results[k].rechecks);
  if (classified.length === 0 && rechecks.length === 0) return ok(null);
  const updated = { ...resp, ...Object.fromEntries(streams.map((k) => [k, results[k].text])) };
  return ok({ resp: updated, classified, rechecks });
}
