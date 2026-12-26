import { lstatSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { render } from './events.mjs';

const ADAPTERS = {
  codex: () => import('../hosts/codex.mjs'),
  antigravity: () => import('../hosts/antigravity.mjs'),
  claude: () => import('../hosts/claude.mjs'),
};
const WORKER_URL = new URL('./guard-worker.mjs', import.meta.url);
const ANALYSIS_TIMEOUT_MS = 5000;
const FAULT = { decision: 'deny', reason: 'DOCTRINE-DENY:guard-error: Shell guard failed or timed out.' };

/** Render a portable guard denial even when its host adapter is unavailable. */
export function portableDenial(host, reason = FAULT.reason) {
  const decision = { ...FAULT, reason };
  return host === 'antigravity' ? decision : render(decision);
}

// The parser runs synchronously. A timer in its own thread could never interrupt a stalled parse.
async function runGuard(event, guard, timeoutMs) {
  const controller = guard ? new AbortController() : null;
  let worker;
  let timer;
  try {
    const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(FAULT), timeoutMs); });
    if (!guard) worker = new Worker(WORKER_URL, { workerData: event });
    const result = worker ? new Promise(resolve => {
      worker.once('message', resolve);
      worker.once('error', () => resolve(FAULT));
      worker.once('exit', () => resolve(FAULT));
    }) : guard(event, controller.signal);
    return await Promise.race([result, deadline]);
  } finally {
    clearTimeout(timer);
    controller?.abort();
    // Retain the error listener through shutdown. Worker exit clears its listeners.
    await worker?.terminate();
  }
}

/** Run a matched shell guard, retire its worker, and render the outcome in the host's protocol. */
export async function portableHook(host, input, guard, timeoutMs = ANALYSIS_TIMEOUT_MS) {
  try {
    if (!Object.hasOwn(ADAPTERS, host) || !input) return portableDenial(host);
    const adapter = await ADAPTERS[host]();
    const event = adapter.parse(input);
    if (!event.event && !(input.hook_event_name || input.hookEventName)) return portableDenial(host);
    if (event.event !== 'pre_tool') return null;
    if (event.tool !== 'shell') return event.tool ? null : portableDenial(host);
    if (!guard && lstatSync(WORKER_URL, { throwIfNoEntry: false }) === undefined) {
      if (typeof event.command !== 'string' || !event.command.trim()) return portableDenial(host);
      process.stderr.write('DOCTRINE-HOOK:missing-worker: Packaged shell guard worker is missing.\n');
      return adapter.render({ decision: 'allow' });
    }
    return adapter.render(await runGuard(event, guard, timeoutMs));
  } catch {
    return portableDenial(host);
  }
}
