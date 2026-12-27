import '../../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('adapter layer adds no network or child-process imports', () => {
  const files = [...readdirSync('scripts/hooks/hosts').map(name => 'hosts/' + name), 'lib/hook-io.mjs',
    'lib/events.mjs', 'lib/portable-hook.mjs', 'lib/guard-worker.mjs', 'lib/shell-guard.mjs', 'doctrine-check.mjs'];
  for (const file of files) {
    assert.doesNotMatch(readFileSync('scripts/hooks/' + file, 'utf8'), /['"](?:node:)?(?:net|https?|dgram|child_process)['"]|\bfetch\s*\(/);
  }
});

test('traces stay under the host data tree', t => {
  for (const host of ['claude', 'codex', 'antigravity']) {
    const home = mkdtempSync(join(tmpdir(), 'guard-trace-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const env = { ...process.env, HOME: home, USERPROFILE: home, DOCTRINE_HOST: host, DOCTRINE_HOOK_TRACE: '1' };
    delete env.CLAUDE_PLUGIN_DATA;
    delete env.DOCTRINE_DATA_DIR;
    const input = host === 'antigravity' ? { hookEventName: 'PreToolUse', toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } }
      : { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } };
    const r = spawnSync(process.execPath, ['scripts/hooks/git-guard.mjs'], { env, input: JSON.stringify(input) });
    assert.equal(r.status, 0);
    const data = host === 'claude' ? '.claude/plugins/data/doctrine-imperium-doctrine' : '.doctrine';
    assert.deepEqual(readdirSync(home), [data.split('/')[0]]);
    assert.deepEqual(readdirSync(join(home, data)), ['hook-trace.jsonl']);
  }
});
