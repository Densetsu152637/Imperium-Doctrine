// Imported by every suite's entry point and by the shared helpers, before any hook runs: a hook that a test starts
// without its own data folder writes into a throwaway home, never into the real plugin data of whoever runs the tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ORIGINAL_HOME = os.homedir();
export const SANDBOX_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'doctrine-test-home-'));
export const SANDBOX_DATA = path.join(SANDBOX_HOME, '.claude', 'plugins', 'data', 'doctrine-imperium-doctrine');

for (const name of ['CLAUDE_PLUGIN_DATA', 'DOCTRINE_DATA_DIR', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME']) delete process.env[name];
process.env.HOME = SANDBOX_HOME;
process.env.USERPROFILE = SANDBOX_HOME;
process.on('exit', () => {
  try {
    fs.rmSync(SANDBOX_HOME, { recursive: true, force: true });
  } catch { /* the temporary folder is cleaned by the system */ }
});
