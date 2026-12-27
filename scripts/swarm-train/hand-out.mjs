// Handing out forests, build folders and disk space to several runs of one train, and removing finished worktrees.
// The project's plan tool (0.6.0 or later) decides what may start when it is given; what it cannot offer yet, a forest
// whose parents are built but not merged, is claimed by marker. Replace `claimForest` when the plan tool learns that.
import { spawnSync } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { listWorktrees, samePath } from '../retire/inspect.mjs';
import { retireWorktree } from '../retire/retire.mjs';
import { askedPaths } from './ask-path.mjs';
import { unansweredOf } from './plan-kinds.mjs';
import { admitted } from './plan-review.mjs';
import { claim, logEvent, readEvents, readJson, readKind, release, slug, writeJson } from './state.mjs';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const list = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
const run = (command, args, { cwd } = {}) => {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true });
  return { ok: r.status === 0, status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, stdout: r.stdout || '' };
};

export function freeGB(path) {
  let folder = path;
  while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
  const { bavail, bsize } = statfsSync(folder);
  return Math.floor((bavail * bsize) / 1024 ** 3);
}

const plan = (options, args) => {
  const r = run(process.execPath, [options['plan-tool'], '--plan', options.plan, '--json', ...args]);
  try { return { ...r, data: JSON.parse(r.stdout) }; } catch { return { ...r, data: null }; }
};

/**
 * One forest for one runner: { claimed }, { taken: true } when somebody else has it, { waiting: why } when a decision
 * comes first, or { later: true } when a writer of the same file has to finish.
 */
function claimForest(state, id, runner, options) {
  if (claim(state, 'claim', id, runner) !== runner) return { taken: true };
  if (!options['plan-tool']) return { claimed: { id } };
  // This run had it before an interruption: the plan still names us, and asking again would answer `running`.
  const path = join(state, 'claim', `${slug(id)}.json`);
  const before = readJson(path);
  if (before.handed) return { claimed: before.handed };
  const handed = (claimed) => { writeJson(path, { ...before, handed: claimed }); return { claimed }; };
  const r = plan(options, ['next', '--only', id, '--checkout', options.checkout, '--into', options.into, '--holder', `swarm-${runner}`]);
  const row = r.data?.claimed?.find((entry) => entry.id === id);
  if (row) return handed({ id, branch: row.branch, worktree: row.worktree });
  const why = r.data?.waiting?.find((entry) => entry.id === id);
  // No tool offers a forest above an unmerged parent yet: the marker decides.
  if (['dependency', 'not-contained'].includes(why?.code)) return handed({ id });
  release(state, 'claim', id);
  // Without its answer somebody else may hold the forest in the plan, so an old or failing tool stops the run.
  if (!why) throw new Error(`the plan tool did not hand out ${id}${r.status === 2 ? ' (it has no `next`: leave planTool out)' : ''}: ${r.out.trim().slice(0, 300)}`);
  if (why.code === 'running') return { taken: true };
  return ['file-limit', 'slots'].includes(why.code) ? { later: true } : { waiting: why.why || why.code };
}

/**
 * Claim up to `count` of the wanted forests, and return the news of the other runs since `since`. With `wait`, sleep
 * until there is something to say or the time is up.
 */
export function take(state, options) {
  const runner = String(options.runner || 1);
  const want = list(options.want);
  for (const entry of list(options.ended)) {
    const [id, value] = entry.split('=');
    logEvent(state, { kind: 'ended', id, state: value, runner });
    if (options['plan-tool']) plan(options, ['requeue', id, '--note', `swarm train: ${value}`]);
  }
  const until = Date.now() + Number(options.wait || 0) * 1000;
  for (;;) {
    const result = { claimed: [], taken: [], built: [], reviews: [], ended: [], fixed: [], admitted: [], released: [], low: '', cursor: Number(options.since || 0) };
    if (options['min-free'] && freeGB(state) < Number(options['min-free'])) result.low = `less than ${options['min-free']} GB free (${freeGB(state)} GB)`;
    const kept = readKind(state, 'started').filter((entry) => entry.worktree && existsSync(entry.worktree)).length;
    const room = options['max-worktrees'] ? Number(options['max-worktrees']) - kept : Infinity;
    if (!result.low && room <= 0) result.low = `${kept} worktrees, the limit`;
    for (const id of want) {
      if (result.low || result.claimed.length >= Math.min(Number(options.count || 0), room)) break;
      let answer = {};
      // What was claimed before a failure is still handed over; the failure ends the handing out.
      try { answer = claimForest(state, id, runner, options); } catch (error) { result.low = error.message; }
      if (answer.claimed) result.claimed.push(answer.claimed);
      else if (answer.taken) result.taken.push(id);
      else if (answer.waiting) result.ended.push({ id, state: 'blocked', because: answer.waiting });
    }
    const events = readEvents(state);
    // After a resume the log is read from its start: an end that root took back is no news.
    const released = new Map(events.map((event, i) => [event.kind === 'released' ? event.id : '', i]));
    for (const [i, event] of [...events.entries()].slice(result.cursor).filter(([, entry]) => entry.runner !== runner)) {
      if (event.kind === 'built') {
        // The lead knows of this forest only what is told here, so what its builder left open comes with it.
        const marker = readJson(join(state, 'built', `${slug(event.id)}.json`));
        result.built.push({ id: event.id, sha: event.sha, branch: event.branch || `node/${slug(event.id)}`, worktree: event.worktree || '', askedPaths: askedPaths(state, { for: event.id }),
          unmet: (marker?.acceptance || []).filter((item) => item?.pass === false).map((item) => String(item.check)), needsProof: (marker?.needsProof || []).map(String) });
      }
      if (event.kind === 'review') {
        const marker = readKind(state, 'review').find((entry) => entry.id === event.id);
        if (marker) result.reviews.push({ id: marker.id, sha: marker.sha, findings: marker.findings || [], coveredAll: marker.coveredAll !== false, moreFindings: Boolean(marker.moreFindings), securityTouched: Boolean(marker.securityTouched) });
      }
      if (event.kind === 'admitted' && !result.admitted.some((entry) => entry.id === event.id)) result.admitted.push(...admitted(state, event));
      if (event.kind === 'released') result.released.push(event.id);
      if (event.kind === 'fixed') result.fixed.push(event.id);
      if (event.kind === 'ended' && !(released.get(event.id) > i)) result.ended.push({ id: event.id, state: event.state, because: `run ${event.runner}` });
    }
    result.cursor = events.length;
    for (const entry of result.built) entry.unanswered = unansweredOf(state, entry.id);
    const news = ['claimed', 'taken', 'built', 'reviews', 'ended', 'fixed', 'admitted', 'released'].some((key) => result[key].length);
    if (news || Date.now() >= until) return result;
    pause(Math.min(5000, Math.max(50, until - Date.now())));
  }
}

/** Give back what a run that is gone had claimed and not built, and tell the runs that go on. */
export function releaseClaims(state, options) {
  const built = readKind(state, 'built').map((entry) => entry.id);
  const mine = readKind(state, 'claim').filter((entry) => entry.holder === String(options.runner) && !built.includes(entry.id));
  for (const entry of mine) {
    if (options['plan-tool'] && entry.handed) plan(options, ['requeue', entry.id, '--note', 'swarm train: its run is gone']);
    release(state, 'claim', entry.id);
    logEvent(state, { kind: 'released', id: entry.id, runner: 'root' });
  }
  return mine.map((entry) => entry.id);
}

/** A shared build folder for one holder at a time; the holder gets its own again. Returns { folder } or { folder: '' }. */
export function takeTarget(state, { holder, dir, ...options }) {
  const folders = [dir].flat().filter(Boolean);
  if (!holder || !folders.length) throw new Error('target take needs --holder and at least one --dir');
  const own = readKind(state, 'target').find((entry) => entry.holder === holder);
  if (own) return { folder: own.id };
  for (const folder of folders) {
    if (options['min-free'] && freeGB(folder) < Number(options['min-free'])) continue;
    if (claim(state, 'target', folder, holder) === holder) return { folder };
  }
  return { folder: '' };
}

export function releaseTargets(state, holder) {
  for (const entry of readKind(state, 'target')) if (entry.holder === holder) release(state, 'target', entry.id);
}

/**
 * Remove the worktrees this run recorded as made by itself whose head is in the joined train. The retire step refuses
 * anything with uncommitted work and never forces; branches stay.
 */
export function clean(state, { repo, train, head }) {
  const made = readKind(state, 'started').filter((entry) => entry.worktree && entry.branch && entry.branch !== train);
  const inspect = (command, args, options) => run(command, args, options);
  const found = head ? listWorktrees(inspect, repo) : { ok: false };
  const trees = Array.isArray(found) ? found : found.value || [];
  return trees.flatMap((tree) => {
    const entry = made.find((item) => samePath(item.worktree, tree.path) && item.branch === tree.branch);
    if (!entry) return [];
    const { status, reason } = retireWorktree(inspect, { ...tree, branch: null }, { repo, cwd: process.cwd(), integration: head, dryRun: false });
    return [{ id: entry.id, worktree: tree.path, status, ...(reason ? { reason } : {}) }];
  });
}
