// Hosted only: the real setup from the lock, real calls and their times. It downloads.
import { ORIGINAL_HOME } from '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { answer } from '../../plugins/imperium-cas/tools/cas/node/hook.mjs';
import { mark } from '../../plugins/imperium-cas/tools/cas/node/main.mjs';

const TOOLS = fileURLToPath(new URL('../../plugins/imperium-cas/tools/', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'cas-real-'));
const env = {
  ...process.env,
  LOCALAPPDATA: join(work, 'data'),
  XDG_DATA_HOME: join(work, 'data'),
  UV_PYTHON_INSTALL_DIR: join(work, 'uv-python-dir'),
  UV_CACHE_DIR: join(work, 'uv-cache'),
  UV_PYTHON_PREFERENCE: 'only-managed',
};
if (process.platform === 'darwin') env.HOME = join(work, 'home');

const cas = (argv, entry = join(TOOLS, 'cas.mjs'), given = env) =>
  spawnSync(process.execPath, [entry, ...argv], { env: given, cwd: work, encoding: 'utf8', timeout: 600_000 });

const externalPython = join(ORIGINAL_HOME, '.local', 'bin', 'python3.12');
const snapshotFile = (path) => {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const link = stat.isSymbolicLink() ? readlinkSync(path) : null;
  let bytes = null;
  if (!stat.isDirectory()) {
    try {
      bytes = readFileSync(path);
    } catch (error) {
      if (!stat.isSymbolicLink() || error.code !== 'ENOENT') throw error;
    }
  }
  return {
    directory: stat.isDirectory(),
    link,
    mode: stat.mode,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
    ino: stat.ino,
    sha256: bytes ? createHash('sha256').update(bytes).digest('hex') : null,
  };
};
const pythonBefore = snapshotFile(externalPython);
const registryBefore = process.platform === 'win32'
  ? (() => {
      const { status, stdout, stderr } = spawnSync('reg', ['query', 'HKCU\\Software\\Python\\Astral'], { encoding: 'utf8' });
      return { status, stdout, stderr };
    })()
  : null;

const expect = (done, status) => (assert.equal(done.status, status, `${done.stdout}\n${done.stderr}`), done);

// A changed hash in the lock: setup fails and leaves no environment.
cpSync(TOOLS, join(work, 'changed'), { recursive: true });
const lockFile = join(work, 'changed', 'cas', 'uv.lock');
writeFileSync(lockFile, readFileSync(lockFile, 'utf8').replace(/sha256:[0-9a-f]{64}/g, `sha256:${'0'.repeat(64)}`));
const other = { ...env, LOCALAPPDATA: join(work, 'other'), XDG_DATA_HOME: join(work, 'other'), ...(env.HOME === process.env.HOME ? {} : { HOME: join(work, 'other') }) };
expect(cas(['setup', '--yes'], join(work, 'changed', 'cas.mjs'), other), 3);
assert.ok(!readdirSync(work, { recursive: true }).some((path) => path.startsWith('other') && path.endsWith('setup.json')));

expect(cas(['setup', '--yes']), 0);
expect(cas(['status']), 0);
assert.deepEqual(snapshotFile(externalPython), pythonBefore, 'CAS setup changed the preinstalled Python outside its temp folder');
if (process.platform === 'win32') {
  const { status, stdout, stderr } = spawnSync('reg', ['query', 'HKCU\\Software\\Python\\Astral'], { encoding: 'utf8' });
  assert.deepEqual({ status, stdout, stderr }, registryBefore, 'CAS setup changed the preinstalled Python registry state');
}

// Compare the hook's advice with the Python function schemas exposed to callers.
const { functions } = JSON.parse(expect(cas(['functions', '--json']), 0).stdout);
const schemas = new Map(functions.map(({ name, input_schema }) => [name, input_schema]));
for (const [name, option] of [['differentiate', 'order'], ['series', 'order'], ['evaluate', 'digits']]) {
  const { minimum, maximum } = schemas.get(name).properties[option];
  for (const value of [minimum - 1, minimum, maximum, maximum + 1]) {
    const command = `node '${join(TOOLS, 'cas.mjs')}' ${name} '1' --${option} '${value}' --typo`;
    const refused = answer({ tool_name: 'Bash', tool_input: { command }, cwd: work }, { env });
    assert.equal(refused?.permissionDecision, 'deny', command);
    const message = refused.permissionDecisionReason;
    if (value < minimum || value > maximum) {
      assert.ok(message.includes(`--${option} must be between ${minimum} and ${maximum}.`), message);
      assert.match(message, /\nExample: node /, message);
    } else {
      assert.match(message, /\nSuggested syntax /, message);
      assert.ok(message.endsWith(`--${option} '${value}'`), message);
    }
  }
}

const single = () => expect(cas(['simplify', ' (x^2 - 1)/(x - 1)', '--check', mark('simplify', ['(x^2 - 1)/(x - 1)'], {}, [])]), 0);
assert.match(single().stdout, /x \+ 1/);
// Copied text through the hook and then each real shell: the right answer, and what was changed.
const windows = process.platform === 'win32';
const pasted = `node '${join(TOOLS, 'cas.mjs')}' simplify '(x\u00b2 \u2212\n 1)/(x \u2212 1)'`;
const matrix = '[[2,1,0],[1,3,1],[0,1,4]]';
const determinant = join(work, 'determinant.json');
writeFileSync(determinant, JSON.stringify({
  schema: 'cas-request/1',
  calculations: [{ id: 'a', function: 'matrix', args: { matrix, operation: 'det' } }],
}));
const fileResult = expect(cas(['run', '--file', determinant]), 0).stdout;
assert.match(fileResult, /^a: 18$/m);
const rectangle = '[[1,2,3],[4,5,6]]';
for (const [tool, shell, args] of [
  ['Bash', windows ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash', ['-c']],
  ['PowerShell', windows ? 'powershell.exe' : 'pwsh', ['-NoProfile', '-NonInteractive', '-Command']],
]) {
  const { updatedInput } = answer({ tool_name: tool, tool_input: { command: pasted }, cwd: work }, { env });
  const done = expect(spawnSync(shell, [...args, updatedInput.command], { env, cwd: work, encoding: 'utf8', timeout: 600_000 }), 0);
  assert.match(done.stdout, /changed: [a-z, ]*minus/);
  assert.match(done.stdout, /x \+ 1/);

  const bare = `node '${join(TOOLS, 'cas.mjs')}' matrix '${matrix}' det`;
  const { permissionDecision, permissionDecisionReason } = answer({ tool_name: tool, tool_input: { command: bare }, cwd: work }, { env });
  assert.equal(permissionDecision, 'deny');
  const corrected = permissionDecisionReason.split('\n').at(-1);
  const rewritten = answer({ tool_name: tool, tool_input: { command: corrected }, cwd: work }, { env });
  const direct = expect(spawnSync(shell, [...args, rewritten.updatedInput.command], { env, cwd: work, encoding: 'utf8', timeout: 600_000 }), 0);
  assert.equal(direct.stdout, fileResult);

  for (const [invalid, expected, example] of [
    [`matrix 'Matrix(${rectangle})' --operation 'transpose' --json`, '[[1, 4], [2, 5], [3, 6]]', false],
    ["limit 'sin(x)/x' --variables 'x'", '1', true],
    ["matrix 'Matrix([[1]])'", '5', true],
    ["matrix '[[1]]' --typo 'x'", '5', true],
    ["differentiate 'x' --order '0' --typo 'x'", '6*x', true],
  ]) {
    const raw = `node '${join(TOOLS, 'cas.mjs')}' ${invalid}`;
    const refused = answer({ tool_name: tool, tool_input: { command: raw }, cwd: work }, { env });
    assert.equal(refused.permissionDecision, 'deny');
    const advice = refused.permissionDecisionReason.split('\n').at(-1);
    assert.equal(advice.startsWith('Example: '), example);
    const command = advice.replace(/^Example: /, '');
    const checked = answer({ tool_name: tool, tool_input: { command }, cwd: work }, { env });
    const result = expect(spawnSync(shell, [...args, checked.updatedInput.command], { env, cwd: work, encoding: 'utf8', timeout: 600_000 }), 0).stdout;
    if (example) assert.equal(result.split(/\r?\n/)[0], `a: ${expected}`);
    else assert.equal(JSON.parse(result).results[0].text, expected);
  }
}
const batch = join(work, 'batch.json');
const calculations = Array.from({ length: 10 }, (_, index) => ({ id: `c${index}`, function: 'expand', args: { expression: `(x + ${index})^3` } }));
writeFileSync(batch, JSON.stringify({ schema: 'cas-request/1', calculations }));

const median = (run) => {
  const times = Array.from({ length: 10 }, () => {
    const before = Date.now();
    run();
    return Date.now() - before;
  }).sort((a, b) => a - b);
  return ((times[4] + times[5]) / 2000).toFixed(1);
};
console.log(`median single call: ${median(single)} s`);
console.log(`median batch of 10: ${median(() => expect(cas(['run', '--file', batch]), 0))} s`);
expect(cas(['remove']), 0);
