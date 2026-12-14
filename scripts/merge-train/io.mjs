// Process and logging seams of the merge train. The real implementations; tests inject stubs through run's `deps`.
import { execFileSync } from 'node:child_process';

export const log = (...a) => console.error('[merge-train]', ...a);
export const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function realSh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  }).trim();
}
export function realTryRun(cmd, args, opts) {
  try {
    return { ok: true, out: realSh(cmd, args, opts) };
  } catch (e) {
    return { ok: false, out: String(e.stderr || e.stdout || e.message).trim() };
  }
}
