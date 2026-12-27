import '../sandbox-home.mjs';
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
    const child = spawn(executable, [script, mode], {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    });
    launched.push(child);
    return { child };
  };
}

export const CASES = [
  replay('goal-timeout-lifecycle', async () => {
    const directory = makeTmp();
    const ready = path.join(directory, 'tree-ready.json');
    const ping = "process.stdin.once('data', () => console.log('alive')); setTimeout(() => process.exit(0), 9000);";
    const unrelated = spawn(process.execPath, ['-e', ping], {
      stdio: ['pipe', 'pipe', 'ignore'],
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
      const acknowledgement = new Promise((resolve) => {
        unrelated.stdout.once('data', (data) => resolve(data.toString().trim()));
      });
      unrelated.stdin.on('error', () => {});
      unrelated.stdin.write('ping');
      const watch = new AbortController();
      const noAcknowledgement = wait(1250, 'no acknowledgement', { signal: watch.signal }).catch(() => null);
      try {
        assert.equal(await Promise.race([acknowledgement, noAcknowledgement, unrelatedClosed]), 'alive');
      } finally {
        watch.abort();
      }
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

  replay('goal-posix-exited-shell', async () => {
    if (process.platform === 'win32') return;
    const directory = makeTmp();
    const ready = path.join(directory, 'tree-ready.json');
    try {
      const tree = path.join(REPLAY_DIR, 'process-tree.mjs');
      const command = NODE + ' "' + tree + '" "' + directory + '" posix-background "$$" & exit 0';
      const result = await runCommand(command, { timeoutMs: 1000 });
      const owned = JSON.parse(fs.readFileSync(ready, 'utf8'));
      assert.equal(result.timedOut, true);
      assert.match(result.cleanupError, /ownership of the check process group was lost/);
      assert.ok(gone(owned.shell), 'the original unowned shell was still present');
      // No signal is sent to a possibly reused group. The fixture ends on its own.
      const watchdog = path.join(directory, 'watchdog-fired');
      const limit = Date.now() + 5000;
      while (!fs.existsSync(watchdog) && Date.now() < limit) await wait(50);
      assert.ok(fs.existsSync(watchdog), 'the background fixture did not reach its own watchdog');
      await awaitRetirement([owned.descendant]);
    } finally {
      rmTmp(directory);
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
    const cases = [
      ['spawn-error', false, /^ENOENT$/, null],
      ['denied', false, /Windows error 5/, null],
      ['silent-denial', false, /PowerShell could not initialize/, null],
      ['invalid-setup', false, /invalid Windows job status frame/, null],
      ['late-zero', true, null, null],
      ['missing-proof', true, null, /not confirmed/],
      ['kill-failure', true, null, /termination denied/],
      ['hung', true, null, /not confirmed/],
      ['slow-setup', false, /setup timed out/, null],
      ['oversized', false, /invalid Windows job status size/, /invalid Windows job status size/],
      ['invalid-result', false, /invalid Windows job status frame/, /invalid Windows job status frame/],
      ['torn-frame', false, /incomplete Windows job status frame/, /incomplete Windows job status frame/],
      ['spoofed-stdout', true, null, /not confirmed/],
      ['retired-hung', false, null, null],
      ['stopped-hung', true, null, null],
    ];
    for (const [mode, timedOut, startError, cleanupError] of cases) {
      const directory = makeTmp();
      const launched = [];
      try {
        const start = Date.now();
        const outcome = await runWindowsCommand('exit 0', { timeoutMs: 200 }, fakeWindowsLaunch(directory, mode, launched));
        const limit = mode === 'slow-setup' ? 16500 : 2000;
        assert.ok(Date.now() - start < limit, 'unbounded fake supervisor: ' + mode);
        assert.ok(launched.every((child) => !child.pid || gone(child.pid)), 'fake supervisor still present: ' + mode);
        assert.equal(outcome.timedOut, timedOut, mode);
        if (startError) assert.match(outcome.startError, startError, mode);
        else assert.equal(outcome.startError, null, mode);
        if (cleanupError) assert.match(outcome.cleanupError, cleanupError, mode);
        else assert.equal(outcome.cleanupError, null, mode);
        if (mode === 'late-zero' || mode === 'retired-hung') assert.equal(outcome.exit, 0, mode);
        if (mode === 'spoofed-stdout') assert.equal(outcome.stdout, 'exit 0\n');
      } finally {
        try {
          await awaitRetirement(launched.map((child) => child.pid).filter(Boolean));
        } finally {
          rmTmp(directory);
        }
      }
    }
  }),

  replay('goal-windows-nested-timeouts', async () => {
    if (process.platform !== 'win32') return;
    const tree = path.join(REPLAY_DIR, 'process-tree.mjs');
    const runner = new URL('../../scripts/pursue/run.mjs', import.meta.url).href;
    for (const [outerDeadline, innerDeadline] of [[5000, 1000], [2000, 6000]]) {
      const directory = makeTmp();
      const ready = path.join(directory, 'tree-ready.json');
      try {
        const script = path.join(directory, 'nested.mjs');
        fs.writeFileSync(script, 'import { runCommand } from ' + JSON.stringify(runner) + ';\n'
          + 'const [tree, directory, deadline] = process.argv.slice(2);\n'
          + 'const quote = String.fromCharCode(34);\n'
          + 'const command = [process.execPath, tree, directory].map((part) => quote + part + quote).join(" ");\n'
          + 'const shell = command + " && exit 0";\n'
          + 'console.log(JSON.stringify(await runCommand(shell, { timeoutMs: Number(deadline) })));\n');
        const cmd = NODE + ' "' + script + '" "' + tree + '" "' + directory + '" ' + innerDeadline;
        const result = await runCommand(cmd, { timeoutMs: outerDeadline });
        assert.equal(result.startError, null, result.stderr);
        assert.equal(result.cleanupError, null, result.cleanupError);
        const owned = JSON.parse(fs.readFileSync(ready, 'utf8'));
        assert.ok(gone(owned.shell) && gone(owned.descendant));
        assert.equal(fs.existsSync(path.join(directory, 'watchdog-fired')), false);
        if (outerDeadline > innerDeadline) {
          assert.equal(result.exit, 0, result.stderr);
          assert.equal(result.timedOut, false);
          const inner = JSON.parse(result.stdout);
          assert.equal(inner.timedOut, true);
          assert.equal(inner.cleanupError, null, inner.stderr);
        } else {
          assert.equal(result.timedOut, true);
        }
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
    }
  }),

  replay('goal-windows-command-length', async () => {
    if (process.platform !== 'win32') return;
    const directory = makeTmp();
    const previousShell = process.env.ComSpec;
    const options = { timeoutMs: 1000 };
    const launch = () => assert.fail('launcher started for an unsupported command line');

    try {
      process.env.ComSpec = path.join(process.env.SystemRoot, 'System32', 'cmd.exe');
      const longCommand = 'rem '.padEnd(8191 - process.env.ComSpec.length, 'x');
      const result = await runWindowsCommand(longCommand, options, launch);
      assert.match(result.startError, /exceeds 8191 UTF-16 code units including the shell wrapper/);
      assert.equal(result.timedOut, false);
      assert.equal(result.cleanupError, null);

      const file = goalFile(directory, [{ id: 'long', cmd: longCommand }]);
      const checked = cli(['goal', 'check', '--file', file], directory);
      assert.equal(checked.code, 1, checked.out);
      assert.match(checked.out, /^false long: cannot start: Windows command line exceeds 8191/m);
      const recorded = cli(['goal', 'status', '--file', file], directory);
      assert.equal(recorded.code, 1, recorded.out);
      assert.match(recorded.out, /^false long: cannot start: Windows command line exceeds 8191/m);
      const record = JSON.parse(fs.readFileSync(path.join(directory, 'pursue', 'goals', 'lifecycle', 'last-check.json')));
      assert.equal(record.results[0].reason, 'cannot start: ' + result.startError);

      process.env.ComSpec = process.execPath;
      const native = await runWindowsCommand('x'.repeat(32766 - process.execPath.length), options, launch);
      assert.match(native.startError, /exceeds 32766 UTF-16 code units including the shell wrapper/);
    } finally {
      if (previousShell === undefined) delete process.env.ComSpec;
      else process.env.ComSpec = previousShell;
      rmTmp(directory);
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
