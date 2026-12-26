import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const names = ['RUSTC_WRAPPER', 'CARGO_BUILD_RUSTC_WRAPPER'];
const workspaceNames = ['RUSTC_WORKSPACE_WRAPPER', 'CARGO_BUILD_RUSTC_WORKSPACE_WRAPPER'];

export const programName = (file) => path.basename(file).toLowerCase().replace(/\.exe$/, '');
export const rustRoute = ([file]) => /^(cargo|rustc)$/.test(programName(file));

export function executable(file, cwd, env) {
  const name = process.platform === 'win32' && !path.extname(file) ? file + '.exe' : file;
  const directories = file === path.basename(file) ? (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean) : [cwd];
  for (const directory of directories) {
    const candidate = path.resolve(cwd, directory.replace(/^"|"$/g, ''), name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return fs.realpathSync(candidate);
    } catch { /* try the next PATH entry */ }
  }
  return null;
}

const sameFile = (left, right) => process.platform === 'win32'
  ? left?.toLowerCase() === right.toLowerCase() : left === right;

function checkWrapper(value, directory, env, cache, workspace) {
  if (value === '') return;
  if (workspace || !sameFile(executable(value, directory, env), cache)) {
    throw Error('a conflicting Cargo wrapper is configured');
  }
}

function cargoConfigFiles(cwd, env) {
  const directories = new Set([path.resolve(cwd, env.CARGO_HOME || path.join(os.homedir(), '.cargo'))]);
  for (let directory = cwd; ; directory = path.dirname(directory)) {
    directories.add(path.join(directory, '.cargo'));
    if (directory === path.dirname(directory)) break;
  }
  return [...directories].flatMap((directory) => ['config', 'config.toml'].map((file) => path.join(directory, file)));
}

function checkConfig(file, env, cache) {
  if (!fs.existsSync(file)) return;
  const config = fs.readFileSync(file, 'utf8');
  // Be conservative with wrapper declarations. Unsupported syntax cannot establish equivalence.
  for (const line of config.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || !/rustc-(?:workspace-)?wrapper/.test(line)) continue;
    const entry = /^\s*(?:build\.)?["']?(rustc-(?:workspace-)?wrapper)["']?\s*=\s*(?:"([^"\\]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    if (!entry) throw Error('an unsupported Cargo wrapper configuration prevents verification');
    checkWrapper(entry[2] ?? entry[3], path.dirname(path.dirname(file)), env, cache, entry[1].includes('workspace'));
  }
}

export function preflight(cwd, command, env, cache) {
  const args = command.slice(1);
  if (args.some((arg) => /^(-C.*|--config(?:=|$)|--message-format(?:=|$))/.test(arg)) && programName(command[0]) === 'cargo') {
    throw Error('Cargo working-directory, configuration or message-format overrides prevent verification');
  }
  for (const name of names) checkWrapper(env[name] || '', cwd, env, cache, false);
  for (const name of workspaceNames) checkWrapper(env[name] || '', cwd, env, cache, true);
  for (const file of cargoConfigFiles(cwd, env)) checkConfig(file, env, cache);
  if (/\bincremental\b/.test([env.RUSTFLAGS, env.CARGO_ENCODED_RUSTFLAGS, ...args].join(' '))) {
    throw Error('an incremental compiler flag prevents verification');
  }
}

export function installedCache(cwd, env) {
  const cache = executable('sccache', cwd, env);
  if (!cache || spawnSync(cache, ['--version'], { cwd, env, stdio: 'ignore' }).status !== 0) {
    throw Error('installed sccache is missing or unusable in the job environment');
  }
  return cache;
}

export function cacheStats(cache, cwd, env) {
  const result = spawnSync(cache, ['--show-stats'], { cwd, env, encoding: 'utf8' });
  if (result.status !== 0) return null;
  const count = (name) => {
    const match = new RegExp('^' + name + '\\s+(\\d+)\\s*$', 'im').exec(result.stdout);
    return match ? Number(match[1]) : null;
  };
  const stats = {
    requests: count('Compile requests'),
    hits: count('Cache hits'),
    misses: count('Cache misses'),
    nonCacheable: count('Non-cacheable calls'),
  };
  if (Object.values(stats).some((value) => !Number.isSafeInteger(value))) return null;
  return stats;
}

export function startCommand([program, ...args], cwd, env = process.env, stdio = 'inherit') {
  const npm = process.platform === 'win32' && /^(npm|npx)$/.exec(program)?.[1];
  const argv = npm ? [path.join(path.dirname(process.execPath), 'node_modules/npm/bin', npm + '-cli.js'), ...args] : args;
  return spawnSync(npm ? process.execPath : program, argv, {
    cwd, env, stdio, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
}
