// A test command that passed without running a test proves nothing: recognise that in cargo, node and pytest output.
// As a program (`node zero-tests.mjs <program> [<arg> ...]`) it runs the command, streams its output unchanged, warns
// on stderr when no test ran, and exits with the command's exit code.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SELF = fileURLToPath(import.meta.url);
export const WARNING = 'warning: this command ran zero tests, so it proves nothing about the change; check the filter or path.';
const TAIL_CHARS = 64 * 1024;

const name = (program) => path.basename(program).toLowerCase().replace(/\.exe$/, '');

/** `node --test`, `pytest` or `python -m pytest`: commands whose output this module can read. */
export function testRunner([program, ...args]) {
  const base = name(program);
  if (base === 'node' && args.includes('--test')) return 'node';
  if (base === 'pytest') return 'pytest';
  return /^(?:python3?|py)$/.test(base) && args.some((a, i) => a === '-m' && args[i + 1] === 'pytest') ? 'pytest' : '';
}

/** True when the output of a `cargo`, `node` or `pytest` run says that no test ran. */
export function ranNoTests(runner, output) {
  const text = String(output).replace(/\x1b\[[0-9;]*m/g, '').replace(/\r\n/g, '\n');
  if (runner === 'node') return /^(?:ℹ|#) tests 0$/m.test(text);
  if (runner === 'pytest') return /\bno tests ran in \b|^=+ \d+ deselected in /m.test(text);
  if (runner !== 'cargo') return false;
  const results = [...text.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed/gm)];
  if (results.length) return results.every(([, passed, failed]) => passed === '0' && failed === '0');
  return /\b0 tests run\b/.test(text);
}

function main([program, ...args]) {
  const runner = testRunner([program, ...args]);
  const child = spawn(program, args, { stdio: ['inherit', 'pipe', 'pipe'] });
  let tail = '';
  for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    from.on('data', (chunk) => { to.write(chunk); tail = (tail + chunk).slice(-TAIL_CHARS); });
  }
  child.on('error', (error) => { console.error(error.message); process.exitCode = 127; });
  child.on('close', (code) => {
    if ((code === 0 || code === 5) && ranNoTests(runner, tail)) console.error(WARNING);
    process.exitCode ||= code ?? 1;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
