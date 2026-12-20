// Shared helpers for the pursue replays (not a test file): case selection, temp data folders and child-process runs.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REPLAY_DIR = path.join(REPO_ROOT, 'tests', 'pursue', 'replay');
const SELECTED = process.argv.slice(2);

/** Register a replay case; skipped when other cases were named on the command line. Returns its name. */
export function replay(name, fn) {
  if (SELECTED.length === 0 || SELECTED.includes(name)) test(name, fn);
  return name;
}

export function makeTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'doctrine-pursue-'));
}

export function rmTmp(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** A replay fixture from tests/pursue/replay. */
export const fixture = (name) => JSON.parse(fs.readFileSync(path.join(REPLAY_DIR, name), 'utf8'));

/** The quoted path of this Node binary, for check commands. */
export const NODE = `"${process.execPath}"`;

/** Run scripts/pursue.mjs with arguments and a data folder. */
export function cli(args, dataDir, input) {
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'pursue.mjs'), ...args], {
    input, encoding: 'utf8', timeout: 60000, env: { ...process.env, CLAUDE_PLUGIN_DATA: dataDir },
  });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr };
}

/** Run scripts/hooks/<name>.mjs with a JSON input object and a data folder; returns { status, stdout, json }. */
export function hook(name, input, dataDir, env = {}) {
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'hooks', `${name}.mjs`)], {
    input: JSON.stringify(input), encoding: 'utf8', timeout: 20000,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: REPO_ROOT, CLAUDE_PLUGIN_DATA: dataDir, DOCTRINE_HOOK_TRACE: '', ...env },
  });
  const json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
  return { status: r.status, stdout: r.stdout, json };
}
