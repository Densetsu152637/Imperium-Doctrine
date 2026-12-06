// Best-effort git command analysis for the git guard. See hooks/README.md for the rule list.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { parseShell } from './shell-parse.mjs';

const MAX_DEPTH = 5;
const MAX_COMMAND_CHARS = 200000;

const SKIP_WORDS = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'time', 'exec', 'nohup', 'command', 'builtin', 'setsid', 'noglob', 'call']);
const POSIX_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash']);

export function baseName(word) {
  const w = String(word ?? '').replace(/^["']|["']$/g, '');
  const b = w.split(/[\\/]/).pop() ?? '';
  return b.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
}

function isLongPrefix(key, full, minLen) {
  return key.length >= minLen && full.startsWith(key);
}

/** Generic option scanner. spec: { shortValue: 'abc', longValue: Set }. */
function scanOptions(args, spec) {
  const longs = [];
  const shorts = new Set();
  const positionals = [];
  let afterDD = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (afterDD) {
      positionals.push(a);
    } else if (a === '--') {
      afterDD = true;
    } else if (a.startsWith('--')) {
      const body = a.slice(2);
      const eq = body.indexOf('=');
      const key = eq >= 0 ? body.slice(0, eq) : body;
      longs.push(key);
      if (eq < 0 && spec.longValue?.has(key)) k++;
    } else if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        shorts.add(ch);
        if (spec.shortValue?.includes(ch)) {
          if (j === a.length - 1) k++;
          break;
        }
      }
    } else {
      positionals.push(a);
    }
  }
  return { longs, shorts, positionals };
}

const hasLong = (o, full, minLen = full.length) => o.longs.some((k) => isLongPrefix(k, full, minLen));

const PUSH_SPEC = { shortValue: 'o', longValue: new Set(['repo', 'receive-pack', 'exec', 'push-option']) };
const COMMIT_SPEC = {
  shortValue: 'mFCct',
  longValue: new Set(['message', 'file', 'reuse-message', 'reedit-message', 'template', 'author', 'date', 'cleanup', 'trailer', 'pathspec-from-file', 'fixup', 'squash']),
};
const MERGE_SPEC = { shortValue: 'mFsX', longValue: new Set(['message', 'file', 'strategy', 'strategy-option', 'into-name', 'cleanup']) };
const REBASE_SPEC = { shortValue: 'sXx', longValue: new Set(['onto', 'exec', 'strategy', 'strategy-option', 'empty', 'whitespace']) };
const RESET_SPEC = { shortValue: '', longValue: new Set(['pathspec-from-file']) };

function parseGitGlobals(args) {
  const g = { dirs: [], gitDir: null, workTree: null, configKeys: [] };
  let i = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === '-C') {
      g.dirs.push(args[i + 1] ?? '');
      i += 2;
    } else if (a === '-c' || a === '--config-env') {
      g.configKeys.push(String(args[i + 1] ?? '').split('=')[0]);
      i += 2;
    } else if (a.startsWith('--config-env=')) {
      g.configKeys.push(a.slice('--config-env='.length).split('=')[0]);
      i++;
    } else if (a === '--git-dir') {
      g.gitDir = args[i + 1] ?? null;
      i += 2;
    } else if (a.startsWith('--git-dir=')) {
      g.gitDir = a.slice('--git-dir='.length);
      i++;
    } else if (a === '--work-tree') {
      g.workTree = args[i + 1] ?? null;
      i += 2;
    } else if (a.startsWith('--work-tree=')) {
      g.workTree = a.slice('--work-tree='.length);
      i++;
    } else if (a === '--namespace' || a === '--super-prefix') {
      i += 2;
    } else if (a.startsWith('-')) {
      i++;
    } else {
      break;
    }
  }
  return { globals: g, sub: args[i], rest: args.slice(i + 1) };
}

/** Default "is HEAD on a remote-tracking branch" check: `git branch -r --contains HEAD` non-empty. */
export function headIsPushed(globals, cwd) {
  try {
    let dir = cwd || process.cwd();
    for (const d of globals.dirs) if (d) dir = path.resolve(dir, d);
    const args = [];
    if (globals.gitDir) args.push('--git-dir', globals.gitDir);
    if (globals.workTree) args.push('--work-tree', globals.workTree);
    args.push('branch', '-r', '--contains', 'HEAD');
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true });
    return r.status === 0 && String(r.stdout ?? '').trim() !== '';
  } catch {
    return false;
  }
}

const D = (rule, message) => ({ level: 'deny', rule, message });
const A = (rule, message) => ({ level: 'ask', rule, message });

function analyzeGit(args, ctx) {
  const { globals, sub, rest } = parseGitGlobals(args);
  const out = [];
  if (globals.configKeys.some((k) => k.toLowerCase() === 'core.hookspath')) {
    out.push(D('hooks-path', 'Overriding core.hooksPath bypasses repository hooks. Run git without -c core.hooksPath.'));
  }
  if (!sub) return out;
  const pushed = () => (ctx.headIsPushed ?? headIsPushed)(globals, ctx.cwd);
  const rewriteDeny = (what) => D('rewrite-pushed', `${what} would rewrite history that is already on a remote branch (git branch -r --contains HEAD is non-empty). Add a new commit instead, or ask the user.`);

  if (sub === 'push') {
    const o = scanOptions(rest, PUSH_SPEC);
    const force = o.longs.some((k) => k.startsWith('force')) || o.shorts.has('f') || o.positionals.some((p) => p.startsWith('+'));
    if (force) out.push(D('force-push', 'Force pushes (-f, --force, --force-with-lease, --force-if-includes, +refspec) are blocked. Use a normal push, or ask the user.'));
    if (hasLong(o, 'mirror', 2)) out.push(D('mirror-push', 'git push --mirror can delete or overwrite remote refs and is blocked.'));
    if (hasLong(o, 'no-verify', 4)) out.push(D('no-verify', '--no-verify skips the repository hooks and is blocked. Fix the hook failure instead.'));
    if (ctx.isLeaf) out.push(D('leaf-push', 'Workflow subagents never push. Commit in your worktree and report the SHA to root, which publishes.'));
    const del = hasLong(o, 'delete', 3) || o.shorts.has('d') || o.positionals.some((p) => p.length > 1 && p.startsWith(':'));
    if (del) out.push(A('delete-ref', 'This push deletes a remote branch or tag. Confirm with the user first.'));
  } else if (sub === 'commit') {
    const o = scanOptions(rest, COMMIT_SPEC);
    if (hasLong(o, 'no-verify', 4) || o.shorts.has('n')) out.push(D('no-verify', 'commit --no-verify / -n skips the repository hooks and is blocked. Fix the hook failure instead.'));
    if (o.longs.includes('amend') && pushed()) out.push(rewriteDeny('commit --amend'));
  } else if (sub === 'merge') {
    const o = scanOptions(rest, MERGE_SPEC);
    if (hasLong(o, 'no-verify', 4)) out.push(D('no-verify', 'merge --no-verify skips the repository hooks and is blocked.'));
  } else if (sub === 'rebase') {
    const o = scanOptions(rest, REBASE_SPEC);
    if (hasLong(o, 'no-verify', 4)) out.push(D('no-verify', 'rebase --no-verify skips the repository hooks and is blocked.'));
    const resume = ['continue', 'abort', 'skip', 'quit', 'edit-todo', 'show-current-patch'].some((f) => o.longs.includes(f));
    if (!resume && pushed()) out.push(rewriteDeny('rebase'));
  } else if (sub === 'reset') {
    const o = scanOptions(rest, RESET_SPEC);
    const mode = ['hard', 'soft', 'mixed', 'merge', 'keep'].some((m) => o.longs.includes(m));
    const refs = o.positionals.filter((p) => p !== 'HEAD' && p !== '@');
    const candidate = mode ? refs.length > 0 : refs.some((r) => /[~^]|@\{/.test(r));
    if (candidate && pushed()) out.push(rewriteDeny('reset to another commit'));
  } else if (sub === 'filter-branch' || sub === 'filter-repo') {
    const readOnly = sub === 'filter-repo' && rest.includes('--analyze');
    if (!readOnly && pushed()) out.push(rewriteDeny(sub));
  }
  return out;
}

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

function analyzeWords(words, ctx, shell, depth) {
  const out = [];
  let w = [...words];
  for (let guard = 0; guard < 16 && w.length; guard++) {
    while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w.shift();
    if (!w.length) break;
    const head = baseName(w[0]);

    if (SKIP_WORDS.has(head)) {
      w = w.slice(takeValues(w, 1, new Set()));
      continue;
    }
    if (head === 'env') {
      let i = 1;
      while (i < w.length && (w[i].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]))) {
        i += ['-u', '-c', '-s', '--unset', '--chdir', '--split-string'].includes(w[i]) ? 2 : 1;
      }
      w = w.slice(i);
      continue;
    }
    if (head === 'sudo' || head === 'doas') {
      w = w.slice(takeValues(w, 1, new Set(['-u', '-g', '-h', '-p', '-c', '-d', '-r', '-t', '-u'])));
      continue;
    }
    if (head === 'nice' || head === 'ionice' || head === 'xargs' || head === 'timeout' || head === 'wsl' || head === 'stdbuf') {
      let i = takeValues(w, 1, new Set(['-n', '-c', '-p', '-i', '-l', '-d', '-s', '-e', '-o', '-u', '--distribution', '--user', '--exec', '-k', '--kill-after']));
      if (head === 'timeout') i++;
      if (head === 'wsl' && w[i] === '--') i++;
      w = w.slice(i);
      continue;
    }
    if (POSIX_SHELLS.has(head)) {
      for (let k = 1; k < w.length; k++) {
        const a = w[k];
        if (a.startsWith('-') && !a.startsWith('--') && a.includes('c')) {
          if (w[k + 1] !== undefined && depth < MAX_DEPTH) out.push(...analyzeString(w[k + 1], ctx, 'bash', depth + 1));
          break;
        }
        if (!a.startsWith('-')) break;
      }
      break;
    }
    if (head === 'cmd') {
      const k = w.findIndex((a, idx) => idx > 0 && /^\/[ck]$/i.test(a));
      if (k > 0 && depth < MAX_DEPTH) {
        const joined = w.slice(k + 1).join(' ').replace(/^"(.*)"$/s, '$1');
        out.push(...analyzeString(joined, ctx, 'bash', depth + 1));
      }
      break;
    }
    if (head === 'powershell' || head === 'pwsh') {
      let script = null;
      for (let k = 1; k < w.length; k++) {
        const a = w[k].toLowerCase();
        if (!a.startsWith('-') && !a.startsWith('/')) {
          script = w.slice(k).join(' ');
          break;
        }
        const name = a.replace(/^[-/]/, '');
        if ('command'.startsWith(name)) {
          script = w.slice(k + 1).join(' ');
          break;
        }
        if ('encodedcommand'.startsWith(name) || name === 'ec') {
          script = decodePsEncoded(w[k + 1]);
          break;
        }
        if (['executionpolicy', 'ep', 'windowstyle', 'w', 'inputformat', 'outputformat', 'workingdirectory', 'wd', 'configurationname', 'config', 'version', 'psconsolefile'].includes(name)) k++;
        if (name === 'file' || name === 'f') break;
      }
      if (script && depth < MAX_DEPTH) out.push(...analyzeString(script, ctx, 'powershell', depth + 1));
      break;
    }
    if (head === 'eval' || head === 'invoke-expression' || head === 'iex') {
      if (depth < MAX_DEPTH) out.push(...analyzeString(w.slice(1).join(' '), ctx, shell, depth + 1));
      break;
    }
    if (head === 'git') {
      out.push(...analyzeGit(w.slice(1), ctx));
      break;
    }
    break;
  }
  return out;
}

function analyzeString(src, ctx, shell, depth) {
  const out = [];
  for (const words of parseShell(src, { shell })) out.push(...analyzeWords(words, ctx, shell, depth));
  return out;
}

/**
 * Evaluate a shell command line. ctx: { shell: 'bash'|'powershell', isLeaf, cwd, headIsPushed? }.
 * Returns the strongest finding { level: 'deny'|'ask', rule, message } or null.
 */
export function evaluateGitCommand(command, ctx = {}) {
  const text = String(command ?? '');
  if (!text || text.length > MAX_COMMAND_CHARS) return null;
  const findings = analyzeString(text, ctx, ctx.shell === 'powershell' ? 'powershell' : 'bash', 0);
  return findings.find((f) => f.level === 'deny') ?? findings.find((f) => f.level === 'ask') ?? null;
}
