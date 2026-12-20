// Per-subcommand rules of the git guard. SUBCOMMANDS maps a git subcommand to its handler; the map is built once at
// module load, so the dispatch is a single lookup.
import { A, D, publishAsk } from './findings.mjs';
import {
  AM_SPEC, COMMIT_SPEC, MERGE_SPEC, PULL_SPEC, PUSH_SPEC, REBASE_SPEC, RESET_SPEC, hasLong, scanOptions,
} from './specs.mjs';
import { headIsAncestorOf, headIsPushed, parseGitGlobals, refIsTag } from './git-state.mjs';

/**
 * What a handler receives: `rest` (arguments after the subcommand), `sub`, and the repository queries bound to this
 * command (`pushed()`, `ffTo(target)`, `isTag(name)`), plus `ctx` (isLeaf, cwd and the injected overrides).
 * @typedef {{ rest: string[], sub: string, ctx: object, pushed: () => boolean, ffTo: (target: string) => boolean, isTag: (name: string) => boolean }} GitCall
 */

const rewriteDeny = (what) => D('rewrite-pushed', `${what} would rewrite history that is already on a remote branch (git branch -r --contains HEAD is non-empty). Add a new commit instead, or ask the user.`);

/** Whether a push refspec (or `tag <name>` argument) names a tag: refs/tags/*, a version-like name or a local tag. */
function isTagSource(p, isTag) {
  const src = p.replace(/^\+/, '').split(':')[0];
  if (/(^|:)refs\/tags\//.test(p.replace(/^\+/, ''))) return true;
  if (!src || src === 'HEAD' || src.startsWith('refs/')) return false;
  return /^v?\d+(\.\d+)+([-+][0-9A-Za-z.-]+)?$/.test(src) || isTag(src);
}

/** git push: force, mirror, --no-verify, leaf pushes, remote deletes and tag publication. */
function push({ rest, ctx, isTag }) {
  const out = [];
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
  const tags = hasLong(o, 'tags') || hasLong(o, 'follow-tags') || o.positionals.includes('tag') || o.positionals.slice(1).some((p) => isTagSource(p, isTag));
  if (tags && !hasLong(o, 'dry-run') && !o.shorts.has('n')) out.push(publishAsk('This tag push'));
  return out;
}

const leafPushDeny = (what) => D('leaf-push', `Workflow subagents never push (${what} pushes to a remote). Commit in your worktree and report the SHA to root, which publishes.`);

/**
 * git send-pack / git http-push: low-level pushes. For a leaf each is a push; --force / +refspec is a force push and
 * --mirror a mirror push.
 */
const lowLevelPush = (name) => ({ rest, ctx }) => {
  const out = [];
  if (rest.some((a) => a === '--force' || a === '-f' || /^\+./.test(a))) out.push(D('force-push', `Force pushes (${name} --force, +refspec) are blocked. Use a normal push, or ask the user.`));
  if (rest.includes('--mirror')) out.push(D('mirror-push', `Mirror pushes (${name} --mirror) overwrite every remote ref and are blocked. Push named branches, or ask the user.`));
  if (ctx.isLeaf) out.push(leafPushDeny(name));
  return out;
};

/** git subtree push: a push of a subtree split; for a leaf it is a push. The subtree command is the first non-option word. */
function subtree({ rest, ctx }) {
  let k = 0;
  while (k < rest.length && rest[k].startsWith('-')) k += ['-P', '--prefix', '-m', '--message'].includes(rest[k]) ? 2 : 1;
  return ctx.isLeaf && rest[k] === 'push' ? [leafPushDeny('git subtree push')] : [];
}

/** git commit: --no-verify / -n, and --amend of a commit already on a remote branch. */
function commit({ rest, pushed }) {
  const out = [];
  const o = scanOptions(rest, COMMIT_SPEC);
  if (hasLong(o, 'no-verify') || o.shorts.has('n')) out.push(D('no-verify', 'commit --no-verify / -n skips the repository hooks and is blocked. Fix the hook failure instead.'));
  if (hasLong(o, 'amend') && pushed()) out.push(rewriteDeny('commit --amend'));
  return out;
}

/** git merge: --no-verify. */
function merge({ rest }) {
  const o = scanOptions(rest, MERGE_SPEC);
  return hasLong(o, 'no-verify') ? [D('no-verify', 'merge --no-verify skips the repository hooks and is blocked.')] : [];
}

/** git pull and git am: --no-verify (for pull, -n is --no-stat, so only the long form skips hooks). */
function pullOrAm({ rest, sub }) {
  const o = scanOptions(rest, sub === 'pull' ? PULL_SPEC : AM_SPEC);
  return hasLong(o, 'no-verify') ? [D('no-verify', `${sub} --no-verify skips the repository hooks and is blocked.`)] : [];
}

const REBASE_RESUME = ['continue', 'abort', 'skip', 'quit', 'edit-todo', 'show-current-patch'];
const REBASE_PLAIN_LONGS = ['autostash', 'no-autostash', 'quiet', 'verbose', 'no-stat', 'stat', 'no-verify'];

/** git rebase: --no-verify, and a rebase of pushed history that is not a fast-forward or a resume. */
function rebase({ rest, pushed, ffTo }) {
  const out = [];
  const o = scanOptions(rest, REBASE_SPEC);
  if (hasLong(o, 'no-verify')) out.push(D('no-verify', 'rebase --no-verify skips the repository hooks and is blocked.'));
  const resume = REBASE_RESUME.some((f) => o.longs.includes(f));
  // `git rebase <upstream>` where HEAD is an ancestor of upstream only fast-forwards.
  const plain = o.longs.every((l) => REBASE_PLAIN_LONGS.includes(l)) && [...o.shorts].every((c) => 'qv'.includes(c));
  // With no positional the upstream is the branch's configured upstream (@{u}).
  const target = o.positionals.length === 0 ? '@{u}' : o.positionals.length === 1 && !o.positionals[0].startsWith('-') ? o.positionals[0] : null;
  const ff = plain && target !== null && ffTo(target);
  if (!resume && pushed() && !ff) out.push(rewriteDeny('rebase'));
  return out;
}

/** git reset to another commit while HEAD is on a remote branch, unless it only fast-forwards. */
function reset({ rest, pushed, ffTo }) {
  const o = scanOptions(rest, RESET_SPEC);
  const mode = ['hard', 'soft', 'mixed', 'merge', 'keep'].some((m) => o.longs.includes(m));
  const refs = o.positionals.filter((p) => p !== 'HEAD' && p !== '@');
  const candidate = mode ? refs.length > 0 : refs.some((r) => /[~^]|@\{/.test(r));
  const ff = mode && refs.length === 1 && ffTo(refs[0]);
  return candidate && pushed() && !ff ? [rewriteDeny('reset to another commit')] : [];
}

/** git filter-branch and git filter-repo (except `filter-repo --analyze`) while HEAD is on a remote branch. */
function filterHistory({ rest, sub, pushed }) {
  const readOnly = sub === 'filter-repo' && rest.includes('--analyze');
  return !readOnly && pushed() ? [rewriteDeny(sub)] : [];
}

/** Subcommand name to handler: (call) => findings. */
const SUBCOMMANDS = new Map([
  ['push', push],
  ['commit', commit],
  ['merge', merge],
  ['pull', pullOrAm],
  ['am', pullOrAm],
  ['rebase', rebase],
  ['reset', reset],
  ['filter-branch', filterHistory],
  ['filter-repo', filterHistory],
  ['send-pack', lowLevelPush('git send-pack')],
  ['http-push', lowLevelPush('git http-push')],
  ['subtree', subtree],
]);

/**
 * Findings for one git invocation (`git <args>`): global-option checks, the subcommand's rules and the root intake gate.
 * @param {string[]} args words after `git`
 * @param {{ isLeaf?: boolean, cwd?: string, intakeMessage?: string, headIsPushed?: Function, headIsAncestorOf?: Function, refIsTag?: Function }} ctx
 *   the evaluation context; the repository queries may be overridden for tests
 * @returns {{ level: 'deny' | 'ask', rule: string, message: string }[]}
 */
export function analyzeGit(args, ctx) {
  const parsed = parseGitGlobals(args);
  const { globals } = parsed;
  // The parser keeps a backslash before an ordinary character (Windows paths); bash drops it (`pu\sh`, `--for\ce`).
  // A subcommand or option never holds one, so it is dropped there; option values (`--repo=C:\x`) keep theirs.
  const sub = parsed.sub && parsed.sub.replace(/\\/g, '');
  const rest = parsed.rest.map((a) => (a.startsWith('-') && !a.includes('=') ? a.replace(/\\/g, '') : a));
  const out = [];
  if (globals.configKeys.some((k) => k.toLowerCase() === 'core.hookspath')) {
    out.push(D('hooks-path', 'Overriding core.hooksPath bypasses repository hooks. Run git without -c core.hooksPath.'));
  }
  if (!sub) return out;
  const call = {
    rest,
    sub,
    ctx,
    pushed: () => (ctx.headIsPushed ?? headIsPushed)(globals, ctx.cwd),
    ffTo: (target) => (ctx.headIsAncestorOf ?? headIsAncestorOf)(globals, ctx.cwd, target),
    isTag: (name) => (ctx.refIsTag ?? refIsTag)(globals, ctx.cwd, name),
  };
  out.push(...(SUBCOMMANDS.get(sub)?.(call) ?? []));
  // Root intake gate: ctx.intakeMessage is set only for root without the intake marker.
  if (ctx.intakeMessage && (sub === 'commit' || sub === 'push')) out.push(D('intake', ctx.intakeMessage));
  return out;
}
