// Best-effort git, publish and infrastructure command analysis for the git guard. See hooks/README.md for the rule
// list.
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

// Long options per command (from `git <cmd> -h`, git 2.39). Git accepts any unambiguous prefix of a long
// option, and --no-<x> for most options, so keys are resolved against this list before the rules look at them.
const LONG_NAMES = {
  commit: 'ahead-behind all allow-empty allow-empty-message amend author branch cleanup date dry-run edit file fixup gpg-sign include interactive long message no-post-rewrite no-verify null only patch pathspec-file-nul pathspec-from-file porcelain quiet reedit-message reset-author reuse-message short signoff squash status template trailer untracked-files verbose',
  push: 'all atomic delete dry-run exec follow-tags force force-if-includes force-with-lease ipv4 ipv6 mirror no-verify porcelain progress prune push-option quiet receive-pack recurse-submodules repo set-upstream signed tags thin verbose',
  merge: 'abort allow-unrelated-histories autostash cleanup commit continue edit ff ff-only file gpg-sign into-name log message no-verify overwrite-ignore progress quiet quit rerere-autoupdate signoff squash stat strategy strategy-option summary verbose verify-signatures',
  rebase: 'abort apply autosquash autostash committer-date-is-author-date continue edit-todo empty exec force-rebase fork-point gpg-sign ignore-whitespace interactive keep-base merge no-ff no-stat no-verify onto quiet quit reapply-cherry-picks rebase-merges rerere-autoupdate reschedule-failed-exec reset-author-date root show-current-patch signoff skip strategy strategy-option update-refs verbose whitespace',
  pull: 'all allow-unrelated-histories append autostash cleanup commit deepen depth dry-run edit ff ff-only force gpg-sign ipv4 ipv6 jobs keep log negotiation-tip progress prune quiet rebase recurse-submodules refmap server-option set-upstream shallow-exclude shallow-since show-forced-updates signoff squash stat strategy strategy-option tags unshallow update-shallow upload-pack verbose verify verify-signatures',
  // git am has no --no-verify in git 2.39; newer versions do, so it is listed to be guarded early.
  am: 'abort allow-empty committer-date-is-author-date continue directory empty exclude gpg-sign ignore-date ignore-space-change ignore-whitespace include interactive keep keep-cr keep-non-patch message-id no-verify patch-format quiet quit quoted-cr reject rerere-autoupdate resolved resolvemsg scissors show-current-patch signoff skip utf8 whitespace',
  reset: 'hard intent-to-add keep merge mixed no-refresh patch pathspec-file-nul pathspec-from-file quiet recurse-submodules soft stdin',
};

function makeResolver(list) {
  const names = new Set();
  for (const x of list.split(' ')) {
    names.add(x);
    names.add(x.startsWith('no-') ? x.slice(3) : `no-${x}`);
  }
  const all = [...names];
  return (key) => {
    if (names.has(key)) return key;
    const c = key ? all.filter((n) => n.startsWith(key)) : [];
    return c.length === 1 ? c[0] : key;
  };
}
const RESOLVERS = Object.fromEntries(Object.entries(LONG_NAMES).map(([k, v]) => [k, makeResolver(v)]));

/**
 * Generic option scanner. spec: { resolve, shortValue: 'abc' (take a value), shortOptional: 'uS' (value only
 * attached), longValue: Set of full names }. `longs` holds resolved names, `rawLongs` the keys as typed.
 */
function scanOptions(args, spec) {
  const longs = [];
  const rawLongs = [];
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
      const full = spec.resolve ? spec.resolve(key) : key;
      longs.push(full);
      rawLongs.push(key);
      if (eq < 0 && spec.longValue?.has(full)) k++;
    } else if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        shorts.add(ch);
        if (spec.shortOptional?.includes(ch)) break;
        if (spec.shortValue?.includes(ch)) {
          if (j === a.length - 1) k++;
          break;
        }
      }
    } else {
      positionals.push(a);
    }
  }
  return { longs, rawLongs, shorts, positionals };
}

const hasLong = (o, full) => o.longs.includes(full);

const PUSH_SPEC = { resolve: RESOLVERS.push, shortValue: 'o', longValue: new Set(['repo', 'receive-pack', 'exec', 'push-option']) };
const COMMIT_SPEC = {
  resolve: RESOLVERS.commit,
  shortValue: 'mFCct',
  shortOptional: 'uS',
  longValue: new Set(['message', 'file', 'reuse-message', 'reedit-message', 'template', 'author', 'date', 'cleanup', 'trailer', 'pathspec-from-file', 'fixup', 'squash']),
};
const MERGE_SPEC = { resolve: RESOLVERS.merge, shortOptional: 'S', shortValue: 'mFsX', longValue: new Set(['message', 'file', 'strategy', 'strategy-option', 'into-name', 'cleanup']) };
const REBASE_SPEC = { resolve: RESOLVERS.rebase, shortOptional: 'SC', shortValue: 'sXx', longValue: new Set(['onto', 'exec', 'strategy', 'strategy-option', 'empty', 'whitespace']) };
const PULL_SPEC = {
  resolve: RESOLVERS.pull,
  shortOptional: 'S',
  shortValue: 'sXjo',
  longValue: new Set(['strategy', 'strategy-option', 'depth', 'deepen', 'jobs', 'server-option', 'upload-pack', 'refmap', 'shallow-since', 'shallow-exclude', 'negotiation-tip', 'cleanup']),
};
const AM_SPEC = { resolve: RESOLVERS.am, shortOptional: 'SCp', shortValue: '', longValue: new Set(['directory', 'exclude', 'include', 'whitespace', 'patch-format', 'resolvemsg', 'empty']) };
const RESET_SPEC = { resolve: RESOLVERS.reset, shortValue: '', longValue: new Set(['pathspec-from-file']) };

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

/**
 * True when HEAD is an ancestor of target (moving there is a fast-forward and rewrites nothing).
 * Unknown (git error, unresolvable target) counts as true: the guard fails open.
 */
export function headIsAncestorOf(globals, cwd, target) {
  try {
    let dir = cwd || process.cwd();
    for (const d of globals.dirs) if (d) dir = path.resolve(dir, d);
    const args = [];
    if (globals.gitDir) args.push('--git-dir', globals.gitDir);
    if (globals.workTree) args.push('--work-tree', globals.workTree);
    args.push('merge-base', '--is-ancestor', 'HEAD', target);
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true });
    return r.status !== 1;
  } catch {
    return true;
  }
}

/** Default "is <name> a local tag" check: `git show-ref --verify --quiet refs/tags/<name>`. An error counts as false. */
export function refIsTag(globals, cwd, name) {
  try {
    let dir = cwd || process.cwd();
    for (const d of globals.dirs) if (d) dir = path.resolve(dir, d);
    const args = [];
    if (globals.gitDir) args.push('--git-dir', globals.gitDir);
    args.push('show-ref', '--verify', '--quiet', `refs/tags/${name}`);
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 5000, windowsHide: true });
    return r.status === 0;
  } catch {
    return false;
  }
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
  const ffTo = (target) => (ctx.headIsAncestorOf ?? headIsAncestorOf)(globals, ctx.cwd, target);
  const rewriteDeny = (what) => D('rewrite-pushed', `${what} would rewrite history that is already on a remote branch (git branch -r --contains HEAD is non-empty). Add a new commit instead, or ask the user.`);

  if (sub === 'push') {
    const o = scanOptions(rest, PUSH_SPEC);
    const force = o.rawLongs.some((k) => k.length >= 2 && ('force'.startsWith(k) || k.startsWith('force'))) || o.shorts.has('f') || o.positionals.some((p) => p.startsWith('+'));
    if (force) out.push(D('force-push', 'Force pushes (-f, --force, --force-with-lease, --force-if-includes, +refspec) are blocked. Use a normal push, or ask the user.'));
    if (hasLong(o, 'mirror')) out.push(D('mirror-push', 'git push --mirror can delete or overwrite remote refs and is blocked.'));
    if (hasLong(o, 'no-verify')) out.push(D('no-verify', '--no-verify skips the repository hooks and is blocked. Fix the hook failure instead.'));
    if (ctx.isLeaf) out.push(D('leaf-push', 'Workflow subagents never push. Commit in your worktree and report the SHA to root, which publishes.'));
    const del = hasLong(o, 'delete') || o.shorts.has('d') || o.positionals.some((p) => p.length > 1 && p.startsWith(':'));
    if (del) out.push(A('delete-ref', 'This push deletes a remote branch or tag. Only root deletes remote refs; report the ref instead.'));
    // Tag pushes: --tags, --follow-tags, `tag <name>`, or a refspec source after the remote that is refs/tags/*,
    // version-like (v1.2.3) or a local tag.
    const isTag = (name) => (ctx.refIsTag ?? refIsTag)(globals, ctx.cwd, name);
    const tagSource = (p) => {
      const src = p.replace(/^\+/, '').split(':')[0];
      if (/(^|:)refs\/tags\//.test(p.replace(/^\+/, ''))) return true;
      if (!src || src === 'HEAD' || src.startsWith('refs/')) return false;
      return /^v?\d+(\.\d+)+([-+][0-9A-Za-z.-]+)?$/.test(src) || isTag(src);
    };
    const tags = hasLong(o, 'tags') || hasLong(o, 'follow-tags') || o.positionals.includes('tag') || o.positionals.slice(1).some(tagSource);
    if (tags && !hasLong(o, 'dry-run') && !o.shorts.has('n')) out.push(publishAsk('This tag push'));
  } else if (sub === 'commit') {
    const o = scanOptions(rest, COMMIT_SPEC);
    if (hasLong(o, 'no-verify') || o.shorts.has('n')) out.push(D('no-verify', 'commit --no-verify / -n skips the repository hooks and is blocked. Fix the hook failure instead.'));
    if (hasLong(o, 'amend') && pushed()) out.push(rewriteDeny('commit --amend'));
  } else if (sub === 'merge') {
    const o = scanOptions(rest, MERGE_SPEC);
    if (hasLong(o, 'no-verify')) out.push(D('no-verify', 'merge --no-verify skips the repository hooks and is blocked.'));
  } else if (sub === 'pull' || sub === 'am') {
    // For pull, -n is --no-stat; only the long form skips hooks.
    const o = scanOptions(rest, sub === 'pull' ? PULL_SPEC : AM_SPEC);
    if (hasLong(o, 'no-verify')) out.push(D('no-verify', `${sub} --no-verify skips the repository hooks and is blocked.`));
  } else if (sub === 'rebase') {
    const o = scanOptions(rest, REBASE_SPEC);
    if (hasLong(o, 'no-verify')) out.push(D('no-verify', 'rebase --no-verify skips the repository hooks and is blocked.'));
    const resume = ['continue', 'abort', 'skip', 'quit', 'edit-todo', 'show-current-patch'].some((f) => o.longs.includes(f));
    // `git rebase <upstream>` where HEAD is an ancestor of upstream only fast-forwards.
    const plain = o.longs.every((l) => ['autostash', 'no-autostash', 'quiet', 'verbose', 'no-stat', 'stat', 'no-verify'].includes(l)) && [...o.shorts].every((c) => 'qv'.includes(c));
    // With no positional the upstream is the branch's configured upstream (@{u}).
    const target = o.positionals.length === 0 ? '@{u}' : o.positionals.length === 1 && !o.positionals[0].startsWith('-') ? o.positionals[0] : null;
    const ff = plain && target !== null && ffTo(target);
    if (!resume && pushed() && !ff) out.push(rewriteDeny('rebase'));
  } else if (sub === 'reset') {
    const o = scanOptions(rest, RESET_SPEC);
    const mode = ['hard', 'soft', 'mixed', 'merge', 'keep'].some((m) => o.longs.includes(m));
    const refs = o.positionals.filter((p) => p !== 'HEAD' && p !== '@');
    const candidate = mode ? refs.length > 0 : refs.some((r) => /[~^]|@\{/.test(r));
    const ff = mode && refs.length === 1 && ffTo(refs[0]);
    if (candidate && pushed() && !ff) out.push(rewriteDeny('reset to another commit'));
  } else if (sub === 'filter-branch' || sub === 'filter-repo') {
    const readOnly = sub === 'filter-repo' && rest.includes('--analyze');
    if (!readOnly && pushed()) out.push(rewriteDeny(sub));
  }
  // Root intake gate: ctx.intakeMessage is set only for root without the intake marker.
  if (ctx.intakeMessage && (sub === 'commit' || sub === 'push')) out.push(D('intake', ctx.intakeMessage));
  return out;
}

const publishAsk = (what) => A('publish', `${what} publishes a release, which cannot be undone. Only root publishes, with the user's authorization (skill doctrine:operations, release); report the prepared release instead.`);
const infraAsk = (what) => A('infra-apply', `${what} changes real infrastructure; the guard cannot tell a local target from a shared one. Only root applies, with the user's authorization (skill doctrine:operations, infrastructure); report the plan or diff instead.`);

/** First positional word (lower-cased) and the words after it; options in valueFlags take the next word. */
function verbOf(args, valueFlags = new Set()) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return { verb: String(args[i + 1] ?? '').toLowerCase() || null, rest: args.slice(i + 2) };
    if (a.startsWith('-') || a.startsWith('+')) {
      if (valueFlags.has(a)) i++;
      continue;
    }
    return { verb: a.toLowerCase(), rest: args.slice(i + 1) };
  }
  return { verb: null, rest: [] };
}

// A dry run publishes or applies nothing. --dry-run=none, =false and =0 are real runs.
const isDryRun = (args) => args.some((a) => /^--dry-run(=(?!(none|false|0)$).+)?$/i.test(a));

const NPM_VALUE = new Set(['-w', '--workspace', '--prefix', '-C', '--dir', '--filter', '--registry', '--userconfig', '--cwd']);
const CARGO_VALUE = new Set(['-Z', '-C', '--config', '--manifest-path', '-p', '--package']);
const PULUMI_VALUE = new Set(['-C', '--cwd', '-s', '--stack']);
const KUBECTL_VALUE = new Set(['-n', '--namespace', '--context', '--kubeconfig', '--cluster', '--user', '-s', '--server', '--token', '--as']);
const GH_VALUE = new Set(['-R', '--repo']);
const HELM_VALUE = new Set(['-n', '--namespace', '--kube-context', '--kubeconfig']);

/** Publish and infrastructure commands other than git (hooks/README.md rules `publish` and `infra-apply`). */
function analyzeTool(head, args) {
  if (head === 'npm' || head === 'pnpm' || head === 'yarn') {
    let { verb, rest } = verbOf(args, NPM_VALUE);
    if (head === 'yarn' && verb === 'npm') ({ verb, rest } = verbOf(rest, NPM_VALUE));
    if (verb === 'publish' && !isDryRun(rest)) return [publishAsk(`${head} publish`)];
  } else if (head === 'cargo') {
    const { verb, rest } = verbOf(args, CARGO_VALUE);
    if (verb === 'publish' && !isDryRun(rest) && !rest.includes('-n')) return [publishAsk('cargo publish')];
  } else if (head === 'twine') {
    if (verbOf(args).verb === 'upload') return [publishAsk('twine upload')];
  } else if (head === 'gh') {
    const { verb, rest } = verbOf(args, GH_VALUE);
    const sub = verb === 'release' ? verbOf(rest, GH_VALUE) : { verb: null, rest: [] };
    if (sub.verb === 'create') return [publishAsk('gh release create')];
    const undraft = sub.rest.some((a, i) => /^--draft=(false|0)$/i.test(a) || (a === '--draft' && /^(false|0)$/i.test(sub.rest[i + 1] ?? '')));
    if (sub.verb === 'edit' && undraft) return [publishAsk('gh release edit --draft=false')];
  } else if (head === 'terraform' || head === 'tofu') {
    const { verb } = verbOf(args);
    if (verb === 'apply' || verb === 'destroy') return [infraAsk(`${head} ${verb}`)];
  } else if (head === 'pulumi') {
    const { verb } = verbOf(args, PULUMI_VALUE);
    if (verb === 'up' || verb === 'update' || verb === 'destroy') return [infraAsk(`pulumi ${verb}`)];
  } else if (head === 'kubectl') {
    const { verb, rest } = verbOf(args, KUBECTL_VALUE);
    if (['apply', 'delete', 'replace', 'create', 'patch'].includes(verb) && !isDryRun(rest)) return [infraAsk(`kubectl ${verb}`)];
  } else if (head === 'helm') {
    const { verb, rest } = verbOf(args, HELM_VALUE);
    if (['install', 'upgrade', 'uninstall', 'delete', 'rollback'].includes(verb) && !isDryRun(rest)) return [infraAsk(`helm ${verb}`)];
  }
  return [];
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
    if (/^(python[0-9.]*|py)$/.test(head)) {
      // python -m twine upload ...: analyse the module as the command.
      const m = w.indexOf('-m');
      if (m > 0 && w[m + 1]) {
        w = w.slice(m + 1);
        continue;
      }
      break;
    }
    out.push(...analyzeTool(head, w.slice(1)));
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
 * Evaluate a shell command line. ctx: { shell: 'bash'|'powershell', isLeaf, cwd, headIsPushed?, intakeMessage? }.
 * Returns the strongest finding { level: 'deny'|'ask', rule, message } or null.
 */
export function evaluateGitCommand(command, ctx = {}) {
  const text = String(command ?? '');
  if (!text || text.length > MAX_COMMAND_CHARS) return null;
  const findings = analyzeString(text, ctx, ctx.shell === 'powershell' ? 'powershell' : 'bash', 0);
  return findings.find((f) => f.level === 'deny') ?? findings.find((f) => f.level === 'ask') ?? null;
}
