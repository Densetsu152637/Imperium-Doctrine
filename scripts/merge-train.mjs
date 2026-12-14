#!/usr/bin/env node
// Merge train for repositories without GitHub's native merge queue (personal-account repositories).
// No dependencies; shells out to git and gh. See --help.
//
// A train merges several ready PR heads into one throwaway branch cut from the base, waits for CI on that one
// head, then squash-merges each PR. A red train is bisected by halves down to the culprit PR or PRs. The train's
// combined run is the freshness check, so PR branches are never updated.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HELP = `usage: node scripts/merge-train.mjs --repo <owner/name> --base <branch> --checkout <path> --prs <n,n,...> [options]
       node scripts/merge-train.mjs --repo <owner/name> --base <branch> --checkout <path> <n> <n> ...

Merges the listed PRs, in order, through a train branch and prints a JSON summary on stdout (progress goes to
stderr). Exit status: 0 nothing failed, 1 a culprit, a stopped run or any error after preflight, 2 usage or
preflight error.

  --repo <owner/name>   repository on GitHub (required)
  --base <branch>       branch the PRs target and the train is cut from (required)
  --checkout <path>     clean worktree of that repository; the script switches branches in it (required)
  --prs <list>          comma-separated PR numbers, in merge order (or give them as positional arguments)
  --remote <name>       git remote of the repository (default origin)
  --timeout-min <n>     minutes to wait for the checks of one train head (default 90)
  --poll-sec <n>        first poll interval in seconds; it backs off by 1.5x up to 120 (default 20)
  --grace-sec <n>       how long to wait for the first check run to appear (default 180)
  --require <name>      a check run that must be present and successful on the train head; repeatable
                        (for example --require "CI gate")
  --allow-author <login>  author whose PRs may join the train; repeatable (default: the repository owner)
  --allow-forks         also admit PRs from forks and from authors not allowed above; the summary then flags
                        that the train contains outside code
  --dry-run             build the train locally to find conflicts; no push, no merge, no remote change
  --help                this text

Provenance: by default only PRs from branches of the repository itself by an allowed author are admitted; others are
dropped as "refused: provenance". A train runs its PRs' code in CI, so use --allow-forks only on hosted runners.

Guards: the base branch is never pushed to or force-pushed; only refs/heads/train/* are pushed or deleted;
--admin is never used; a dirty checkout is refused; a squash merge is pinned to the head that was tested
(--match-head-commit), so a PR pushed to after the train was cut is not merged; a PR that is not open, is a
draft or targets another base is dropped before the train is built; nothing is merged if the base moved since the
train was cut. Repositories using the train must not require branches to be up to date before merging.`;

export function parseArgs(argv) {
  const o = { remote: 'origin', timeoutMin: 90, pollSec: 20, graceSec: 180, dryRun: false, prs: [], require: [], allowAuthors: [], allowForks: false };
  const num = (flag, v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} needs a positive number`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') o.help = true;
    else if (a === '--repo') o.repo = val();
    else if (a === '--base') o.base = val();
    else if (a === '--checkout') o.checkout = val();
    else if (a === '--remote') o.remote = val();
    else if (a === '--timeout-min') o.timeoutMin = num(a, val());
    else if (a === '--poll-sec') o.pollSec = num(a, val());
    else if (a === '--grace-sec') o.graceSec = num(a, val());
    else if (a === '--require') o.require.push(val());
    else if (a === '--allow-author') o.allowAuthors.push(val());
    else if (a === '--allow-forks') o.allowForks = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--prs') o.prs.push(...val().split(',').filter(Boolean));
    else if (/^\d+$/.test(a)) o.prs.push(a);
    else throw new Error(`unknown argument: ${a}`);
  }
  o.prs = o.prs.map((p) => {
    if (!/^\d+$/.test(p)) throw new Error(`not a PR number: ${p}`);
    return Number(p);
  });
  if (new Set(o.prs).size !== o.prs.length) throw new Error('duplicate PR number');
  if (o.help) return o;
  if (!o.repo || !/^[\w.-]+\/[\w.-]+$/.test(o.repo)) throw new Error('--repo <owner/name> is required');
  if (!o.base) throw new Error('--base is required');
  if (/^(train\/|-)/.test(o.base) || o.base.includes(':')) throw new Error('--base must be a real base branch (no leading -, no :, not train/)');
  if (/^-/.test(o.remote) || o.remote.includes(':')) throw new Error('--remote must be a remote name (no leading -, no :)');
  if (!o.checkout) throw new Error('--checkout is required');
  if (!o.prs.length) throw new Error('give at least one PR number');
  return o;
}

// Splits an ordered list into halves for bisection; the first half is the larger on an odd count.
export function halves(list) {
  const mid = Math.ceil(list.length / 2);
  return [list.slice(0, mid), list.slice(mid)];
}

// Classifies the check runs and workflow runs of one train head.
// Returns { state, failed, reason? } with state one of:
//   none     no run seen yet
//   pending  something incomplete, or a --require check not reported yet
//   green    at least one success, no failure, no infrastructure result, every required check successful
//   red      a check run failed (the only state that may trigger bisection)
//   stopped  cancelled, action_required, stale, timed_out or startup_failure, or no success at all: an infrastructure
//            problem, never red, never bisected
// `runs` and `wfRuns` entries are { name, status, conclusion }.
export const INFRA = ['cancelled', 'action_required', 'stale', 'timed_out', 'startup_failure'];
export function classify(runs, required = [], wfRuns = []) {
  if (!runs.length && !wfRuns.length) return { state: 'none', failed: [] };
  // A completed failure is red at once, even while other runs are still going.
  const early = runs.filter((r) => r.status === 'completed' && r.conclusion === 'failure').map((r) => r.name);
  if (early.length) return { state: 'red', failed: [...new Set(early)] };
  if ([...runs, ...wfRuns].some((r) => r.status !== 'completed')) return { state: 'pending', failed: [] };
  const missing = required.filter((n) => !runs.some((r) => r.name === n));
  if (missing.length) return { state: 'pending', failed: [], reason: `required check not reported: ${missing.join(', ')}` };
  const all = [...runs, ...wfRuns];
  const failed = runs.filter((r) => r.conclusion === 'failure').map((r) => r.name);
  const reqBad = required.filter((n) => !runs.some((r) => r.name === n && r.conclusion === 'success'));
  if (failed.length || reqBad.some((n) => runs.find((r) => r.name === n)?.conclusion === 'failure')) {
    return { state: 'red', failed: [...new Set([...failed, ...reqBad.filter((n) => runs.find((r) => r.name === n)?.conclusion === 'failure')])] };
  }
  const infra = all.filter((r) => INFRA.includes(r.conclusion)).map((r) => `${r.name}: ${r.conclusion}`);
  if (infra.length) return { state: 'stopped', failed: [], reason: `infrastructure result: ${infra.join(', ')}` };
  if (reqBad.length) return { state: 'stopped', failed: [], reason: `required check not successful: ${reqBad.join(', ')}` };
  if (!runs.some((r) => r.conclusion === 'success')) return { state: 'stopped', failed: [], reason: 'no check run succeeded (neutral or skipped only)' };
  const odd = all.filter((r) => !['success', 'neutral', 'skipped'].includes(r.conclusion)).map((r) => `${r.name}: ${r.conclusion}`);
  if (odd.length) return { state: 'stopped', failed: [], reason: `unrecognised result: ${odd.join(', ')}` };
  return { state: 'green', failed: [] };
}

// Provenance filter. `info` is { isCrossRepository, author: { login } } from gh. Returns null when the PR may join the
// train, else the refusal reason. Default: same-repository head and an author in o.allowAuthors (default: the owner).
export function provenance(info, o) {
  if (o.allowForks) return null;
  if (info.isCrossRepository) return 'refused: provenance (head is in a fork)';
  const allowed = (o.allowAuthors.length ? o.allowAuthors : [o.repo.split('/')[0]]).map((a) => a.toLowerCase());
  const author = String(info.author?.login || '').toLowerCase();
  if (!allowed.includes(author)) return `refused: provenance (author ${info.author?.login || 'unknown'} is not allowed)`;
  return null;
}

// Squash-merges a green train's PRs in order. `d` supplies tryRun, sleep, log, summary and the options, so tests can
// stub gh and git. Before the first merge, and after every merge, the remote base must be exactly where it should be:
// the SHA the train was cut from, then each PR's own merge commit. Anything else means someone else merged, so the
// tested train no longer describes the base: stop and merge nothing more.
export function makeMerger(d) {
  const { o, tryRun, sleep, log, summary } = d;
  const remoteBase = () => {
    const r = tryRun('git', ['ls-remote', o.remote, `refs/heads/${o.base}`], { cwd: o.checkout });
    return r.ok ? r.out.split(/\s+/)[0] : null;
  };
  const stop = (n, status, reason, rest) => {
    summary.stopped = { status, pr: n, reason, notMerged: rest };
    log(`stopping at PR #${n}: ${status}: ${reason}`);
    return false;
  };
  return async function mergeAll(res) {
    let expected = res.baseSha;
    for (let i = 0; i < res.mergedPrs.length; i++) {
      const n = res.mergedPrs[i];
      const rest = res.mergedPrs.slice(i);
      const cur = remoteBase();
      if (cur !== expected) return stop(n, 'base moved', `${o.base} is ${cur}, expected ${expected}`, rest);
      let r;
      for (let attempt = 0; attempt < 4; attempt++) {
        r = tryRun('gh', ['pr', 'merge', String(n), '--repo', o.repo, '--squash', '--match-head-commit', res.heads[n]]);
        if (r.ok || !/Base branch was modified/i.test(r.out) || attempt === 3) break;
        await sleep(5000 * (attempt + 1));
        const again = remoteBase();
        if (again !== expected) return stop(n, 'base moved', `${o.base} is ${again} before a retry, expected ${expected}`, rest);
      }
      if (!r.ok) return stop(n, 'merge failed', r.out.split('\n')[0], rest);
      let oid = null;
      for (let t = 0; t < 4 && !oid; t++) {
        const v = tryRun('gh', ['pr', 'view', String(n), '--repo', o.repo, '--json', 'mergeCommit']);
        try { oid = JSON.parse(v.out).mergeCommit?.oid || null; } catch { oid = null; }
        if (!oid) await sleep(2000);
      }
      summary.merged.push(n);
      log(`merged PR #${n}`);
      if (!oid) return stop(n, 'base moved', 'merge commit not reported; cannot confirm the base', rest.slice(1));
      // Our squash must sit directly on the base we tested against: a foreign commit that landed between the check
      // above and the merge would make the tip equal our merge commit while the combination went untested.
      const parent = tryRun('gh', ['api', `repos/${o.repo}/commits/${oid}`, '--jq', '.parents[0].sha']);
      if (!parent.ok || parent.out.trim() !== expected) {
        return stop(n, 'base moved', `merge commit ${oid} has parent ${parent.ok ? parent.out.trim() : 'unknown'}, expected ${expected}`, rest.slice(1));
      }
      let now = null;
      for (let t = 0; t < 4; t++) {
        now = remoteBase();
        if (now === oid) break;
        await sleep(2000);
      }
      if (now !== oid) return stop(n, 'base moved', `${o.base} is ${now} after the merge, expected ${oid}`, rest.slice(1));
      expected = oid;
    }
    return true;
  };
}

const log = (...a) => console.error('[merge-train]', ...a);
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function realSh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  }).trim();
}
function realTryRun(cmd, args, opts) {
  try {
    return { ok: true, out: realSh(cmd, args, opts) };
  } catch (e) {
    return { ok: false, out: String(e.stderr || e.stdout || e.message).trim() };
  }
}

// `deps` ({ sh, tryRun, sleep }) defaults to the real ones; tests inject stubs.
export async function run(o, deps = {}) {
  const sh = deps.sh || realSh;
  const tryRun = deps.tryRun || realTryRun;
  const sleep = deps.sleep || realSleep;
  const git = (...a) => sh('git', a, { cwd: o.checkout });
  const gitTry = (...a) => tryRun('git', a, { cwd: o.checkout });
  const gh = (...a) => sh('gh', a);
  const baseRef = `${o.remote}/${o.base}`;
  const summary = {
    repo: o.repo, base: o.base, dryRun: o.dryRun, merged: [], wouldMerge: [], dropped: [], culprits: [], notRun: [],
    stopped: null, error: null, outsideCode: o.allowForks ? 'train may contain code from forks or non-allowed authors (--allow-forks)' : null,
    trains: [],
  };

  // Preflight.
  if (git('rev-parse', '--is-inside-work-tree') !== 'true') throw new Error('--checkout is not a git worktree');
  if (git('status', '--porcelain')) throw new Error('refusing to run: the checkout is dirty');
  const remoteUrl = git('remote', 'get-url', o.remote);
  if (!remoteUrl.toLowerCase().includes(o.repo.toLowerCase())) {
    throw new Error(`remote ${o.remote} (${remoteUrl}) does not match --repo ${o.repo}`);
  }
  git('fetch', '--quiet', o.remote, o.base);

  const startRef = git('rev-parse', 'HEAD');
  const startBranch = gitTry('symbolic-ref', '--short', '-q', 'HEAD').out;
  const created = new Set(); // train branches this run made; only these are ever cleaned up
  let seq = 0;
  const admitted = [];

  const deleteTrain = (name) => {
    if (!name.startsWith('train/') || !created.has(name)) throw new Error(`refusing to delete ${name}: not a train branch made by this run`);
    gitTry('switch', '--detach', baseRef);
    gitTry('branch', '-D', name);
    if (!o.dryRun) gitTry('push', o.remote, '--delete', `refs/heads/${name}`);
    created.delete(name);
  };
  const cleanup = () => {
    for (const b of [...created]) deleteTrain(b);
    if (startBranch) gitTry('switch', startBranch);
    else gitTry('switch', '--detach', startRef);
  };
  const finish = () => {
    const done = new Set([...summary.merged, ...summary.wouldMerge, ...summary.culprits.map((c) => c.pr), ...summary.dropped.map((d) => d.pr)]);
    summary.notRun = o.prs.filter((n) => !done.has(n));
  };

  // Builds, pushes and waits on one train. Returns { state, name, mergedPrs, heads, baseSha, failed, reason }.
  async function runTrain(list) {
    git('fetch', '--quiet', o.remote, o.base);
    const baseSha = git('rev-parse', baseRef);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
    const name = `train/${stamp}-${++seq}`;
    git('switch', '-C', name, baseRef);
    created.add(name);
    const mergedPrs = [];
    const heads = {};
    for (const n of list) {
      // Re-read the head: a PR may have moved since admission.
      const info = JSON.parse(gh('pr', 'view', String(n), '--repo', o.repo, '--json', 'state,isDraft,headRefOid'));
      if (info.state !== 'OPEN' || info.isDraft) {
        summary.dropped.push({ pr: n, reason: info.state !== 'OPEN' ? `state ${info.state}` : 'draft' });
        continue;
      }
      git('fetch', '--quiet', o.remote, `refs/pull/${n}/head`);
      const sha = git('rev-parse', 'FETCH_HEAD');
      if (sha !== info.headRefOid) {
        summary.dropped.push({ pr: n, reason: 'head moved while the train was built' });
        continue;
      }
      const m = gitTry('merge', '--no-ff', '--no-edit', '-m', `train: merge PR #${n}`, sha);
      if (!m.ok) {
        gitTry('merge', '--abort');
        if (git('status', '--porcelain')) git('reset', '--hard', 'HEAD');
        summary.dropped.push({ pr: n, reason: 'merge conflict with the base or an earlier PR in the train' });
        log(`PR #${n} conflicts; dropped from the train`);
        continue;
      }
      mergedPrs.push(n);
      heads[n] = sha;
    }
    if (!mergedPrs.length) {
      deleteTrain(name);
      return { state: 'empty', name, mergedPrs, heads, baseSha, failed: [] };
    }
    const trainHead = git('rev-parse', 'HEAD');
    summary.trains.push({ branch: name, head: trainHead, base: baseSha, prs: mergedPrs });
    if (o.dryRun) {
      log(`dry run: train ${name} built locally with PRs ${mergedPrs.join(', ')}; not pushed`);
      deleteTrain(name);
      return { state: 'dry', name, mergedPrs, heads, baseSha, failed: [] };
    }
    git('push', o.remote, `refs/heads/${name}:refs/heads/${name}`);
    log(`pushed ${name} at ${trainHead.slice(0, 10)} with PRs ${mergedPrs.join(', ')}`);
    const res = await waitForChecks(trainHead);
    deleteTrain(name);
    return { ...res, name, mergedPrs, heads, baseSha };
  }

  const jsonLines = (r) => (r.ok && r.out ? r.out.split('\n').filter(Boolean).map((l) => JSON.parse(l)) : null);

  async function waitForChecks(sha) {
    const started = Date.now();
    let poll = o.pollSec * 1000;
    let lastKey = null;
    let stable = 0;
    for (;;) {
      const runs = jsonLines(tryRun('gh', ['api', `repos/${o.repo}/commits/${sha}/check-runs?per_page=100`, '--paginate', '--jq', '.check_runs[] | {name, status, conclusion}'])) || [];
      // Every workflow run for the head must be complete too, so a partial set of check runs never passes.
      const wfRuns = jsonLines(tryRun('gh', ['api', `repos/${o.repo}/actions/runs?head_sha=${sha}&per_page=100`, '--paginate', '--jq', '.workflow_runs[] | {id, name, status, conclusion}'])) || [];
      const c = classify(runs, o.require, wfRuns);
      if (c.state === 'red') {
        // Early red: stop the head's unfinished workflow runs before bisecting. A failed cancel is only logged.
        for (const w of wfRuns.filter((x) => x.status !== 'completed' && x.id != null)) {
          const r = tryRun('gh', ['run', 'cancel', String(w.id), '--repo', o.repo]);
          if (!r.ok) log(`could not cancel run ${w.id}: ${r.out.split('\n')[0]}`);
        }
        return { state: 'red', failed: c.failed };
      }
      if (c.state === 'stopped') return { state: 'stopped', failed: [], reason: c.reason };
      if (c.state === 'green') {
        // Require the same green picture on two polls so a late-registered job cannot slip past.
        const key = JSON.stringify([...runs, ...wfRuns].map((r) => r.name).sort());
        stable = key === lastKey ? stable + 1 : 1;
        lastKey = key;
        if (stable >= 2) return { state: 'green', failed: [] };
      } else {
        stable = 0;
        lastKey = null;
        if (c.state === 'none' && Date.now() - started > o.graceSec * 1000) return { state: 'nochecks', failed: [] };
      }
      if (Date.now() - started > o.timeoutMin * 60 * 1000) return { state: 'timeout', failed: [], reason: c.reason };
      await sleep(poll);
      poll = Math.min(Math.round(poll * 1.5), 120000);
    }
  }

  const mergeAll = makeMerger({ o: { ...o, checkout: o.checkout }, tryRun, sleep, log, summary });

  // Runs a list: train, merge on green, bisect on red. Anything other than red stops the run.
  async function processList(list) {
    if (!list.length || summary.stopped) return;
    const res = await runTrain(list);
    if (res.state === 'empty') return;
    if (res.state === 'dry') {
      summary.wouldMerge.push(...res.mergedPrs);
      return;
    }
    if (res.state === 'green') {
      await mergeAll(res);
      return;
    }
    if (res.state === 'red') {
      log(`train ${res.name} is red (${res.failed.join(', ')})`);
      if (res.mergedPrs.length === 1) {
        summary.culprits.push({ pr: res.mergedPrs[0], failedChecks: res.failed });
        return;
      }
      const [left, right] = halves(res.mergedPrs);
      await processList(left);
      await processList(right);
      return;
    }
    const why = { stopped: res.reason, timeout: `checks did not finish in time${res.reason ? ` (${res.reason})` : ''}`, nochecks: 'no check runs appeared' }[res.state];
    summary.stopped = { status: res.state === 'stopped' ? 'infrastructure' : res.state, train: res.name, reason: why, notMerged: res.mergedPrs };
  }

  const onSignal = (sig) => {
    log(`${sig}: cleaning up`);
    try { cleanup(); } catch { /* best effort */ }
    summary.error = `interrupted by ${sig}`;
    finish();
    console.log(JSON.stringify(summary, null, 2));
    process.exit(1);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  // Preflight has passed: from here an error is recorded in the summary (exit 1), never thrown (exit 2).
  try {
    // Admit PRs.
    for (const n of o.prs) {
      const info = JSON.parse(gh('pr', 'view', String(n), '--repo', o.repo, '--json', 'number,state,isDraft,baseRefName,headRefOid,isCrossRepository,author'));
      const why = info.state !== 'OPEN' ? `state ${info.state}` : info.isDraft ? 'draft' : info.baseRefName !== o.base ? `targets ${info.baseRefName}` : provenance(info, o);
      if (why) summary.dropped.push({ pr: n, reason: why });
      else admitted.push(n);
    }
    await processList(admitted);
  } catch (e) {
    summary.error = e.message;
  } finally {
    try { cleanup(); } catch { /* best effort */ }
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    finish();
  }
  return summary;
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`error: ${e.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (o.help) {
    console.log(HELP);
    return;
  }
  let summary;
  try {
    summary = await run(o); // throws only for preflight errors
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(2);
  }
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.culprits.length || summary.stopped || summary.error ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
