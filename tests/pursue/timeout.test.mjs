import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { runChecks } from '../../scripts/pursue/goal.mjs';
import { runCommand } from '../../scripts/pursue/run.mjs';
import { runWindowsCommand } from '../../scripts/pursue/windows-run.mjs';
import { NODE, REPLAY_DIR, cli, makeTmp, replay, rmTmp } from './helpers.mjs';

function goalFile(directory, checks) {
  const goal = { schema: 'doctrine-goal/1', id: 'lifecycle', text: 'Timeout lifecycle', checks };
  const file = path.join(directory, 'goal.md');
  const fence = String.fromCharCode(96).repeat(3);
  fs.writeFileSync(file, '# Goal\n\n' + fence + 'json\n' + JSON.stringify(goal) + '\n' + fence + '\n');
  return file;
}

function gone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

async function awaitRetirement(pids) {
  const deadline = Date.now() + 5500;
  while (pids.some((pid) => !gone(pid)) && Date.now() < deadline) await wait(50);
  assert.ok(pids.every(gone), 'owned fixture processes still present: ' + pids.join(', '));
}

function fakeWindowsLaunch(directory, mode, launched) {
  return () => {
    const executable = mode === 'spawn-error' ? path.join(directory, 'missing-supervisor.exe') : process.execPath;
    const script = path.join(REPLAY_DIR, 'fake-win-supervisor.mjs');
    const child = spawn(executable, [script, directory, mode], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    launched.push(child);
    return { child, directory };
  };
}

export const CASES = [
  replay('goal-timeout-lifecycle', async () => {
    const directory = makeTmp();
    const ready = path.join(directory, 'tree-ready.json');
    const unrelated = spawn(process.execPath, ['-e', 'process.stdin.resume(); setTimeout(() => process.exit(0), 6000);'], {
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    const unrelatedClosed = new Promise((resolve) => unrelated.once('close', resolve));
    unrelated.on('error', () => {});
    try {
      const tree = path.join(REPLAY_DIR, 'process-tree.mjs');
      const file = goalFile(directory, [
        { id: 'tree', cmd: NODE + ' "' + tree + '" "' + directory + '" && exit 0', timeoutSec: 1 },
        { id: 'after', cmd: NODE + ' -e "console.log(7)"', expect: { stdout: '7' } },
      ]);
      const start = Date.now();
      const checked = cli(['goal', 'check', '--file', file], directory);
      const elapsed = Date.now() - start;
      const owned = JSON.parse(fs.readFileSync(ready, 'utf8'));
      const pids = [owned.shell, owned.descendant];
      assert.ok(elapsed < 6500, 'goal check exceeded setup, execution and cleanup bounds: ' + elapsed + ' ms');
      assert.equal(checked.code, 1, checked.out);
      assert.match(checked.out, /^false tree: timeout .*ms\)$/m);
      assert.match(checked.out, /^true  after/m);
      assert.ok(pids.every(gone), 'reported cleanup while original fixture processes were present: ' + pids.join(', '));
      assert.equal(fs.existsSync(path.join(directory, 'watchdog-fired')), false);
      assert.equal(gone(unrelated.pid), false, 'an unrelated fixture was stopped');
      const status = cli(['goal', 'status', '--file', file], directory);
      assert.equal(status.code, 1, status.out);
      assert.match(status.out, /^false tree: timeout at/m);
      const recordFile = path.join(directory, 'pursue', 'goals', 'lifecycle', 'last-check.json');
      const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
      assert.equal(record.results[0].reason, 'timeout');
      assert.equal(record.done, false);
      const close = cli(['goal', 'close', '--file', file], directory);
      assert.equal(close.code, 1, close.out);
      assert.match(close.out, /^refused:/);
    } finally {
      try {
        if (fs.existsSync(ready)) {
          const owned = JSON.parse(fs.readFileSync(ready, 'utf8'));
          await awaitRetirement([owned.shell, owned.descendant]);
        }
      } finally {
        unrelated.kill();
        await unrelatedClosed;
        assert.ok(gone(unrelated.pid));
        rmTmp(directory);
      }
    }
  }),

  replay('goal-windows-exited-shell', async () => {
    if (process.platform !== 'win32') return;
    const directory = makeTmp();
    const ready = path.join(directory, 'tree-ready.json');
    try {
      const tree = path.join(REPLAY_DIR, 'process-tree.mjs');
      const cmd = 'start "" /b ' + NODE + ' "' + tree + '" "' + directory + '" watch-parent';
      const result = await runCommand(cmd, { timeoutMs: 1000 });
      assert.ok(fs.existsSync(path.join(directory, 'parent-exited')), 'the descendant did not observe its shell exit before cleanup');
      const owned = JSON.parse(fs.readFileSync(ready, 'utf8'));
      assert.equal(result.timedOut, true);
      assert.equal(result.cleanupError, null, result.cleanupError);
      assert.ok(gone(owned.shell) && gone(owned.descendant));
      assert.equal(fs.existsSync(path.join(directory, 'watchdog-fired')), false);
    } finally {
      try {
        if (fs.existsSync(ready)) {
          const owned = JSON.parse(fs.readFileSync(ready, 'utf8'));
          await awaitRetirement([owned.shell, owned.descendant]);
        }
      } finally {
        rmTmp(directory);
      }
    }
  }),

  replay('goal-timeout-unconfirmed', async () => {
    const calls = [];
    const checks = ['first', 'second'].map((id) => ({ id, cmd: id, timeoutSec: 1, expect: { exit: 0 } }));
    const results = await runChecks({ checks }, {
      run: async (cmd) => {
        calls.push(cmd);
        return { timedOut: true, exit: 0, cleanupError: 'test descendant still alive' };
      },
    });
    assert.deepEqual(calls, ['first']);
    assert.deepEqual(results.map(({ id, pass, reason }) => [id, pass, reason]), [
      ['first', false, 'timeout (cleanup unconfirmed: test descendant still alive)'],
      ['second', false, 'skipped after unconfirmed cleanup of first'],
    ]);
  }),

  replay('goal-windows-supervisor-failures', async () => {
    if (process.platform !== 'win32') return;
    for (const mode of ['spawn-error', 'denied', 'late-zero', 'missing-proof', 'kill-failure', 'hung', 'slow-setup']) {
      const directory = makeTmp();
      const launched = [];
      try {
        const start = Date.now();
        const outcome = await runWindowsCommand('exit 0', { timeoutMs: 150 }, fakeWindowsLaunch(directory, mode, launched));
        const limit = mode === 'slow-setup' ? 4500 : 2000;
        assert.ok(Date.now() - start < limit, 'unbounded fake supervisor: ' + mode);
        assert.ok(launched.every((child) => !child.pid || gone(child.pid)), 'fake supervisor still present: ' + mode);
        assert.equal(outcome.timedOut, !['spawn-error', 'denied', 'slow-setup'].includes(mode), mode);
        if (mode === 'late-zero') {
          assert.equal(outcome.exit, 0);
          assert.equal(outcome.cleanupError, null);
        } else if (mode === 'spawn-error') {
          assert.equal(outcome.startError, 'ENOENT');
          assert.equal(outcome.cleanupError, null);
        } else if (mode === 'denied') {
          assert.match(outcome.startError, /Windows error 5/);
          assert.equal(outcome.cleanupError, null);
        } else {
          assert.ok(outcome.cleanupError, mode);
        }
      } finally {
        try {
          await awaitRetirement(launched.map((child) => child.pid).filter(Boolean));
        } finally {
          if (fs.existsSync(directory)) rmTmp(directory);
        }
      }
    }
  }),

  replay('goal-native-command-semantics', async () => {
    const directory = makeTmp();
    try {
      const fixture = path.join(directory, 'space in script.js');
      fs.writeFileSync(fixture, "process.stdin.resume(); process.stdin.on('end', () => {"
        + "console.log(process.cwd()); console.log(process.argv[2]); console.log(process.env.CLAUDE_PLUGIN_DATA);"
        + "console.error('diagnostic'); process.exitCode = 7; });");
      const cmd = NODE + ' "' + fixture + '" "argument with spaces & a shell metacharacter"';
      const outcome = await runCommand(cmd, { timeoutMs: 3000, cwd: directory });
      assert.equal(outcome.startError, null, outcome.stderr);
      assert.equal(outcome.exit, 7, outcome.stderr);
      assert.equal(outcome.stderr.trim(), 'diagnostic');
      const [actualCwd, argument, inherited] = outcome.stdout.trimEnd().split(/\r?\n/);
      assert.equal(path.relative(actualCwd, directory), '');
      assert.equal(argument, 'argument with spaces & a shell metacharacter');
      assert.equal(inherited, String(process.env.CLAUDE_PLUGIN_DATA));
    } finally {
      rmTmp(directory);
    }
  }),
];
