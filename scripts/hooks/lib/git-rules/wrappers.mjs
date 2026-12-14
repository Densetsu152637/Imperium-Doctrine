// Command wrappers and shells the git guard looks through (env, sudo, bash -c, powershell -Command, eval, python -m
// ...). Each handler either unwraps to the inner command words or ends the analysis with findings.
import { analyzeGit } from './git-subcommands.mjs';
import { analyzeTool } from './tools.mjs';

const MAX_DEPTH = 5;

const SKIP_WORDS = ['{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'time', 'exec', 'nohup', 'command', 'builtin', 'setsid', 'noglob', 'call'];
const POSIX_SHELLS = ['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash'];
const VALUE_WRAPPERS = ['nice', 'ionice', 'xargs', 'timeout', 'wsl', 'stdbuf'];
const PS_VALUE_OPTIONS = ['executionpolicy', 'ep', 'windowstyle', 'w', 'inputformat', 'outputformat', 'workingdirectory', 'wd', 'configurationname', 'config', 'version', 'psconsolefile'];
const ENV_VALUE_OPTIONS = ['-u', '-c', '-s', '--unset', '--chdir', '--split-string'];
const SUDO_VALUE_FLAGS = new Set(['-u', '-g', '-h', '-p', '-c', '-d', '-r', '-t', '-u']);
const WRAPPER_VALUE_FLAGS = new Set(['-n', '-c', '-p', '-i', '-l', '-d', '-s', '-e', '-o', '-u', '--distribution', '--user', '--exec', '-k', '--kill-after']);
const NO_FLAGS = new Set();
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Lower-case command name without directory or .exe/.cmd/.bat/.com extension. */
export function baseName(word) {
  const w = String(word ?? '').replace(/^["']|["']$/g, '');
  const b = w.split(/[\\/]/).pop() ?? '';
  return b.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
}

/** Index after the leading options of w from `from`; options in flagsWithValue also take the next word. */
function takeValues(w, from, flagsWithValue) {
  let i = from;
  while (i < w.length && w[i].startsWith('-')) {
    const f = w[i].toLowerCase();
    i += flagsWithValue.has(f) && !f.includes('=') ? 2 : 1;
  }
  return i;
}

function decodePsEncoded(b64) {
  try {
    return Buffer.from(String(b64), 'base64').toString('utf16le');
  } catch {
    return '';
  }
}

/**
 * The script of a `powershell`/`pwsh` command line (-Command text, -EncodedCommand payload or the first non-option
 * words), or null.
 */
function powershellScript(w) {
  for (let k = 1; k < w.length; k++) {
    const a = w[k].toLowerCase();
    if (!a.startsWith('-') && !a.startsWith('/')) return w.slice(k).join(' ');
    const name = a.replace(/^[-/]/, '');
    if ('command'.startsWith(name)) return w.slice(k + 1).join(' ');
    if ('encodedcommand'.startsWith(name) || name === 'ec') return decodePsEncoded(w[k + 1]);
    if (PS_VALUE_OPTIONS.includes(name)) k++;
    if (name === 'file' || name === 'f') break;
  }
  return null;
}

const unwrap = (words) => ({ words });
const found = (findings) => ({ findings });

/**
 * Handlers keyed by command name, built once: (w, head, ctx, shell, depth) => { words } | { findings }.
 * `analyzeString(src, ctx, shell, depth)` analyses a nested command string.
 */
function createHandlers(analyzeString) {
  const nested = (src, ctx, shell, depth) => (depth < MAX_DEPTH ? analyzeString(src, ctx, shell, depth + 1) : []);

  const skip = (w) => unwrap(w.slice(takeValues(w, 1, NO_FLAGS)));
  const env = (w) => {
    let i = 1;
    while (i < w.length && (w[i].startsWith('-') || ENV_ASSIGN.test(w[i]))) {
      i += ENV_VALUE_OPTIONS.includes(w[i]) ? 2 : 1;
    }
    return unwrap(w.slice(i));
  };
  const sudo = (w) => unwrap(w.slice(takeValues(w, 1, SUDO_VALUE_FLAGS)));
  const valueWrapper = (w, head) => {
    let i = takeValues(w, 1, WRAPPER_VALUE_FLAGS);
    if (head === 'timeout') i++;
    if (head === 'wsl' && w[i] === '--') i++;
    return unwrap(w.slice(i));
  };
  const posixShell = (w, head, ctx, shell, depth) => {
    for (let k = 1; k < w.length; k++) {
      const a = w[k];
      if (a.startsWith('-') && !a.startsWith('--') && a.includes('c')) {
        return found(w[k + 1] !== undefined ? nested(w[k + 1], ctx, 'bash', depth) : []);
      }
      if (!a.startsWith('-')) break;
    }
    return found([]);
  };
  const cmd = (w, head, ctx, shell, depth) => {
    const k = w.findIndex((a, idx) => idx > 0 && /^\/[ck]$/i.test(a));
    if (k <= 0) return found([]);
    return found(nested(w.slice(k + 1).join(' ').replace(/^"(.*)"$/s, '$1'), ctx, 'bash', depth));
  };
  const powershell = (w, head, ctx, shell, depth) => {
    const script = powershellScript(w);
    return found(script ? nested(script, ctx, 'powershell', depth) : []);
  };
  const evalLike = (w, head, ctx, shell, depth) => found(nested(w.slice(1).join(' '), ctx, shell, depth));
  const git = (w, head, ctx) => found(analyzeGit(w.slice(1), ctx));

  const handlers = new Map();
  for (const n of SKIP_WORDS) handlers.set(n, skip);
  for (const n of POSIX_SHELLS) handlers.set(n, posixShell);
  for (const n of VALUE_WRAPPERS) handlers.set(n, valueWrapper);
  for (const n of ['sudo', 'doas']) handlers.set(n, sudo);
  for (const n of ['powershell', 'pwsh']) handlers.set(n, powershell);
  for (const n of ['eval', 'invoke-expression', 'iex']) handlers.set(n, evalLike);
  handlers.set('env', env);
  handlers.set('cmd', cmd);
  handlers.set('git', git);
  return handlers;
}

// python -m twine upload ...: analyse the module as the command.
const PYTHON_RE = /^(python[0-9.]*|py)$/;
const python = (w) => {
  const m = w.indexOf('-m');
  return m > 0 && w[m + 1] ? unwrap(w.slice(m + 1)) : found([]);
};
const tool = (w, head) => found(analyzeTool(head, w.slice(1)));

/**
 * The command-word analyser, with its handler table built once.
 * @param {(src: string, ctx: object, shell: string, depth: number) => object[]} analyzeString nested-string analyser
 * @returns {(words: string[], ctx: object, shell: string, depth: number) => object[]} findings for one command's words
 */
export function createWordAnalyzer(analyzeString) {
  const handlers = createHandlers(analyzeString);
  const handlerFor = (head) => handlers.get(head) ?? (PYTHON_RE.test(head) ? python : tool);
  return (words, ctx, shell, depth) => {
    let w = [...words];
    for (let guard = 0; guard < 16 && w.length; guard++) {
      while (w.length && ENV_ASSIGN.test(w[0])) w.shift();
      if (!w.length) break;
      const head = baseName(w[0]);
      const step = handlerFor(head)(w, head, ctx, shell, depth);
      if (!step.words) return step.findings;
      w = step.words;
    }
    return [];
  };
}
