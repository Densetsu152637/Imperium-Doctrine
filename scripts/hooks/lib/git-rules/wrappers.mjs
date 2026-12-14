// Command wrappers and shells the git guard looks through (env, sudo, bash -c, powershell -Command, eval, python -m
// ...). Each handler either unwraps to the inner command words or ends the analysis with findings.
import { analyzeGit } from './git-subcommands.mjs';
import { analyzeTool } from './tools.mjs';
import {
  CASE_FOLDED, COMMAND_OPTIONS, FIND_EXEC, PROGRAM_OPTIONS, PS_VALUE_OPTIONS, SHELL_VALUE_OPTIONS, VALUE_OPTIONS, skipOptions,
} from './wrapper-options.mjs';

const MAX_DEPTH = 5;

const SKIP_WORDS = ['{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'nohup', 'command', 'builtin', 'setsid', 'noglob', 'call', 'busybox'];
const POSIX_SHELLS = ['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'fish', 'csh', 'tcsh'];
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Lower-case command name without directory or .exe/.cmd/.bat/.com extension. */
export function baseName(word) {
  const w = String(word ?? '').replace(/^["']|["']$/g, '');
  const b = w.split(/[\\/]/).pop() ?? '';
  return b.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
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
    if (name && PS_VALUE_OPTIONS.some((o) => o.startsWith(name))) k++;
    if (name === 'file' || name === 'f') break;
  }
  return null;
}

const unwrap = (words) => ({ words });
const found = (findings) => ({ findings });

/**
 * Handlers keyed by command name, built once: (w, head, ctx, shell, depth) => { words } | { findings }.
 * `analyzeString(src, ctx, shell, depth)` analyses a nested command string and `analyzeWords(words, ctx, shell, depth)`
 * a nested command given as words.
 */
function createHandlers(analyzeString, analyzeWords) {
  const nested = (src, ctx, shell, depth) => (depth < MAX_DEPTH ? analyzeString(src, ctx, shell, depth + 1) : []);
  const nestedWords = (words, ctx, shell, depth) => (depth < MAX_DEPTH ? analyzeWords(words, ctx, shell, depth + 1) : []);
  /** Unwrap a wrapper whose options come first and whose value-taking options are listed in VALUE_OPTIONS[key]. */
  const optioned = (key, extra = 0) => (w) => unwrap(w.slice(skipOptions(w, 1, VALUE_OPTIONS[key], CASE_FOLDED.has(key)) + extra));

  const skip = optioned('none');
  const env = (w, head, ctx, shell, depth) => {
    let i = 1;
    while (i < w.length && (w[i].startsWith('-') || ENV_ASSIGN.test(w[i]))) {
      const a = w[i];
      // env -S "cmd args": the value is a command line.
      if (a === '--split-string') return found(nested(w.slice(i + 1).join(' '), ctx, shell, depth));
      if (a.startsWith('--split-string=')) return found(nested([a.slice('--split-string='.length), ...w.slice(i + 1)].join(' '), ctx, shell, depth));
      // -S, also clustered with flags that take no value (-vS, -iS) and with the value attached (-Sgit).
      const split = /^-[iv0]*S(.*)$/s.exec(a);
      if (split) return found(nested([split[1], ...w.slice(i + 1)].join(' ').trim(), ctx, shell, depth));
      i += VALUE_OPTIONS.env.has(a) ? 2 : 1;
    }
    return unwrap(w.slice(i));
  };
  const posixShell = (w, head, ctx, shell, depth) => {
    for (let k = 1; k < w.length; k++) {
      const a = w[k];
      if (SHELL_VALUE_OPTIONS.has(a)) { k++; continue; }
      if (a.startsWith('-') && !a.startsWith('--') && a.includes('c')) {
        return found(w[k + 1] !== undefined ? nested(w[k + 1], ctx, 'bash', depth) : []);
      }
      if (!a.startsWith('-') && !a.startsWith('+')) break;
    }
    return found([]);
  };
  // su/script/flock: a command line given as the value of -c (also clustered, `--command=...`, `--command ...`).
  const commandOption = (key) => (w, head, ctx, shell, depth) => {
    const { shorts, longs } = COMMAND_OPTIONS[key];
    for (let k = 1; k < w.length; k++) {
      const a = w[k];
      if (longs.includes(a)) return found(w[k + 1] !== undefined ? nested(w[k + 1], ctx, 'bash', depth) : []);
      const eq = longs.find((l) => a.startsWith(`${l}=`));
      if (eq) return found(nested(a.slice(eq.length + 1), ctx, 'bash', depth));
      if (a.startsWith('-') && !a.startsWith('--') && [...shorts].some((c) => a.includes(c))) {
        return found(w[k + 1] !== undefined ? nested(w[k + 1], ctx, 'bash', depth) : []);
      }
    }
    return found([]);
  };
  // sudo [-s|-i|--shell|--login] 'command line': sudo runs the rest through the shell, so the rest is analysed both as
  // words (as for plain sudo) and as one command line.
  const sudo = (w, head, ctx, shell, depth) => {
    const i = skipOptions(w, 1, VALUE_OPTIONS.sudo);
    const opts = w.slice(1, i);
    const viaShell = opts.some((o) => o === '--shell' || o === '--login' || (/^-[^-]/.test(o) && /[si]/.test(o)));
    if (!viaShell) return unwrap(w.slice(i));
    const rest = w.slice(i);
    return found([...analyzeWords(rest, ctx, shell, depth), ...nested(rest.join(' '), ctx, 'bash', depth)]);
  };
  // flock [options] FILE command... (or FILE -c 'command line'); chroot [options] NEWROOT command...
  const programAfter = (key) => (w, head, ctx, shell, depth) => {
    const i = skipOptions(w, 1, PROGRAM_OPTIONS[key]) + 1;
    return unwrap(w.slice(i));
  };
  const flock = (w, ...rest) => (w.some((a) => COMMAND_OPTIONS.flock.longs.some((l) => a === l || a.startsWith(`${l}=`)) || /^-[^-]*c/.test(a)) ? commandOption('flock') : programAfter('flock'))(w, ...rest);
  // watch [options] command...: run through sh -c.
  const watch = (w, head, ctx, shell, depth) => found(nested(w.slice(skipOptions(w, 1, PROGRAM_OPTIONS.watch)).join(' '), ctx, 'bash', depth));
  // Invoke-Command [-ScriptBlock] { script }: the script block is a command line.
  const invokeCommand = (w, head, ctx, shell, depth) => {
    const text = w.slice(1).join(' ');
    const open = text.indexOf('{');
    return found(open < 0 ? [] : nested(text.slice(open + 1).replace(/\}\s*$/, ''), ctx, 'powershell', depth));
  };
  const cmd = (w, head, ctx, shell, depth) => {
    // /c or /k, with the command attached (/cgit push -f) or in the following words.
    const k = w.findIndex((a, idx) => idx > 0 && /^\/[ck]/i.test(a));
    if (k <= 0) return found([]);
    const line = [w[k].slice(2), ...w.slice(k + 1)].filter(Boolean).join(' ');
    return found(nested(line.replace(/^"(.*)"$/s, '$1'), ctx, 'bash', depth));
  };
  // runas [/options] "command line"
  const runas = (w, head, ctx, shell, depth) => {
    const k = w.findIndex((a, idx) => idx > 0 && !a.startsWith('/'));
    return found(k > 0 ? nested(w.slice(k).join(' '), ctx, 'bash', depth) : []);
  };
  // find ... -exec command args ; (or +): each command is analysed as its own command.
  const find = (w, head, ctx, shell, depth) => {
    const out = [];
    for (let k = 1; k < w.length; k++) {
      if (!FIND_EXEC.has(w[k])) continue;
      let e = k + 1;
      while (e < w.length && w[e] !== ';' && w[e] !== '+') e++;
      out.push(...nestedWords(w.slice(k + 1, e), ctx, shell, depth));
      k = e;
    }
    return found(out);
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
  for (const n of ['nice', 'ionice', 'xargs', 'stdbuf', 'wsl']) handlers.set(n, optioned(n));
  handlers.set('timeout', optioned('timeout', 1));
  for (const n of ['sudo', 'doas']) handlers.set(n, sudo);
  for (const n of ['time', 'exec']) handlers.set(n, optioned(n));
  for (const n of ['powershell', 'pwsh']) handlers.set(n, powershell);
  for (const n of ['eval', 'invoke-expression', 'iex']) handlers.set(n, evalLike);
  handlers.set('env', env);
  for (const n of ['su', 'script']) handlers.set(n, commandOption(n));
  handlers.set('flock', flock);
  handlers.set('chroot', programAfter('chroot'));
  handlers.set('watch', watch);
  for (const n of ['invoke-command', 'icm']) handlers.set(n, invokeCommand);
  handlers.set('runas', runas);
  handlers.set('find', find);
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
  let analyzeWords = null;
  const handlers = createHandlers(analyzeString, (...a) => analyzeWords(...a));
  const handlerFor = (head) => handlers.get(head) ?? (PYTHON_RE.test(head) ? python : tool);
  analyzeWords = (words, ctx, shell, depth) => {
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
  return analyzeWords;
}
