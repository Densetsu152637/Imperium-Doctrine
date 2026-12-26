// The Windows launcher receives command and cancellation on its own stdin.
// Its private directory reports lifecycle status separately from command output.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureOutput, releaseCommand } from './command-output.mjs';

const SETUP_MS = 3000;
const CLEANUP_MS = 1000;
const EXIT_GRACE_MS = 250;
const STATUS_POLL_MS = 20;
const SOURCE = fileURLToPath(new URL('./windows-job.cs', import.meta.url));
const POWERSHELL_COMMAND = '$ErrorActionPreference = "Stop"; '
  + 'Add-Type -LiteralPath $env:DOCTRINE_PUR_JOB_SOURCE; '
  + 'exit [PursueWindowsJob]::Run($env:DOCTRINE_PUR_JOB_STATE)';

function quoteWindowsArgument(text) {
  if (text.length && !/[\s"]/.test(text)) return text;
  const escaped = text.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&');
  return '"' + escaped + '"';
}

function commandPayload(cmd, env) {
  const shell = env.ComSpec || path.join(env.SystemRoot, 'System32', 'cmd.exe');
  // Match Node's shell:true: cmd.exe receives a verbatim argument after /s /c.
  const command = /^(?:.*\\)?cmd(?:\.exe)?$/i.test(shell)
    ? quoteWindowsArgument(shell) + ' /d /s /c "' + cmd + '"'
    : quoteWindowsArgument(shell) + ' -c ' + quoteWindowsArgument(cmd);
  const names = Object.keys(env).sort((a, b) => {
    const left = a.toUpperCase();
    const right = b.toUpperCase();
    return left === right ? 0 : left < right ? -1 : 1;
  });
  const environment = names.map((name) => name + '=' + env[name]).join('\0') + '\0\0';
  return Buffer.from(command, 'utf16le').toString('base64') + '\n'
    + Buffer.from(environment, 'utf16le').toString('base64') + '\n';
}

function readStatus(dir, name) {
  try {
    return readFileSync(path.join(dir, name), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    return 'read-error ' + (error.code ?? 'unknown');
  }
}

function prepareLauncher(cwd) {
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !path.win32.isAbsolute(systemRoot)) {
    return { startError: 'cannot locate Windows PowerShell' };
  }
  let directory;
  try {
    directory = mkdtempSync(path.join(tmpdir(), 'doctrine-pursue-run-'));
    const executable = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', POWERSHELL_COMMAND], {
      cwd,
      env: { ...process.env, DOCTRINE_PUR_JOB_SOURCE: SOURCE, DOCTRINE_PUR_JOB_STATE: directory },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return { child, directory };
  } catch (error) {
    return { directory, startError: error.code ?? 'cannot start Windows job supervisor' };
  }
}

function removeStatusFiles(dir) {
  if (!dir) return;
  // Delete only paths this invocation can create.
  for (const name of ['ready', 'ready.tmp', 'result', 'result.tmp']) {
    rmSync(path.join(dir, name), { force: true });
  }
  rmdirSync(dir);
}

function launcherResult(directory, commandSent, code, signal) {
  const message = readStatus(directory, 'result');
  if (code === 0 && /^exit -?\d+$/.test(message)) return { exit: Number(message.slice(5)) };
  if (code === 0 && message === 'stopped') return {};
  if (message.startsWith('error ')) return { startError: message.slice(6) };
  const failure = 'Windows job supervisor ended before reporting the check result (exit ' + (code ?? signal ?? 'unknown') + ')';
  if (!commandSent) return { startError: failure };
  const cleanupError = message.startsWith('unknown ') ? message.slice(8) : 'Windows job termination was not confirmed';
  return { startError: failure, cleanupError };
}

/** Run one Windows check inside a private Job Object and return its observed outcome. */
export function runWindowsCommand(cmd, { timeoutMs, cwd }, launch = prepareLauncher) {
  if (cmd.includes('\0')) {
    return Promise.resolve({ stdout: '', stderr: '', exit: null, startError: 'check command contains a null character',
      timedOut: false, cleanupError: null });
  }
  const launcher = launch(cwd);
  const { child, directory } = launcher;
  return new Promise((resolve) => {
    const output = child ? captureOutput(child) : () => ({ stdout: '', stderr: '' });
    let startError = launcher.startError ?? null;
    let setupPoll;
    let deadline;
    let forceStop;
    let cleanupDeadline;
    let commandSent = false;
    let timedOut = false;
    let stoppingSetup = false;
    let settled = false;

    function finish(result = {}) {
      if (settled) return;
      settled = true;
      clearInterval(setupPoll);
      clearTimeout(deadline);
      clearTimeout(forceStop);
      clearTimeout(cleanupDeadline);
      child?.stdin.destroy();
      releaseCommand(child);
      let cleanupError = result.cleanupError ?? null;
      try {
        removeStatusFiles(directory);
      } catch (error) {
        cleanupError ??= 'could not remove Windows job status files (' + (error.code ?? 'unknown error') + ')';
      }
      resolve({ ...output(), exit: result.exit ?? null, startError: startError ?? result.startError ?? null, timedOut, cleanupError });
    }

    function stop(reason) {
      clearInterval(setupPoll);
      clearTimeout(deadline);
      timedOut = reason === null;
      stoppingSetup = !commandSent;
      startError = reason;
      if (commandSent) child.stdin.end('stop\n');
      else child.kill();
      forceStop = setTimeout(() => child.kill(), CLEANUP_MS - EXIT_GRACE_MS);
      cleanupDeadline = setTimeout(() => finish({
        cleanupError: commandSent ? 'Windows job termination was not confirmed' : 'Windows job supervisor exit was not observed',
      }), CLEANUP_MS);
    }

    if (!child) {
      finish();
      return;
    }
    child.stdin.on('error', () => {}); // Exit or the cleanup deadline settles failed writes.
    child.on('error', (error) => { startError ??= error.code ?? 'cannot operate Windows job supervisor'; });
    child.once('close', (code, signal) => {
      if (stoppingSetup) {
        finish({ cleanupError: 'Windows job supervisor setup cleanup was not confirmed' });
        return;
      }
      finish(launcherResult(directory, commandSent, code, signal));
    });

    deadline = setTimeout(() => stop('Windows job supervisor setup timed out'), SETUP_MS);
    setupPoll = setInterval(() => {
      const status = readStatus(directory, 'ready');
      if (!status) return;
      if (status !== 'ready') {
        stop('cannot read Windows job supervisor readiness');
        return;
      }
      clearTimeout(deadline);
      clearInterval(setupPoll);
      deadline = setTimeout(() => stop(null), timeoutMs);
      commandSent = true;
      child.stdin.write(commandPayload(cmd, process.env));
    }, STATUS_POLL_MS);
  });
}
