#!/usr/bin/env node
// State of a swarm train run (skill swarm, train.md): markers that agents write, what they prove against Git after an
// interruption, and what several runs of one train share. Every command takes --state <dir>, or --state-of <checkout>
// with --run <name> for doctrine-swarm/<name> in the Git common folder.
//   mark <kind> <id> --sha <sha> [--file <json>] [--mode m] [--branch b] [--worktree w] [--repo-name r] [--area a] [--security yes|no]
//   status --repo <checkout> --train <branch> [--name <repository>]    prints the `resume` argument of swarm-roadmap
//   take --want a,b --count n --since n [--wait s] [--ended a=state] [--min-free GB] [--max-worktrees n]
//        [--plan-tool <file> --plan <plan> --checkout <dir> --into <dir>]
//   target take|release --holder <id> --dir <folder>...      one shared build folder per holder
//   release --runner <n>          give back the claims of a run that is gone
//   clean --repo <checkout> --train <branch>     remove this run's worktrees whose forest is in the joined train
//   show <kind> [<id>] | notices --for a,b | progress "<text>" | next-join --after <n> [--wait s] | report | dir
//   nodes <plan> [--state <dir>]  the `nodes` and `planReview` arguments from a plan folder, or a JSON file with nodes
//   launch <plan> --script <swarm-roadmap.js> --out <file>     a copy of the script that carries both, for a large plan
//   plan-review close <plan> [--only a,b] [--max n]   the nodes without a passed review, as plan-check's `close` argument
//   plan-review record <file>     store the verdicts of a plan-check result
//   plan-review waive <plan> <node> --words <the owner's words> --reason <why>     root only
//   admit <plan> --forests a,b    let corrected and newly reviewed forests join the running train
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { clean, releaseTargets, take, takeTarget } from './swarm-train/hand-out.mjs';
import { admit, closeReview, launchScript, loadPlan, recordReview, reviewsOf, waiveReview } from './swarm-train/plan-review.mjs';
import { report } from './swarm-train/report.mjs';
import { ageOf, gitIn, logEvent, readJson, readKind, release, SHA, slug, stateFolder, writeJson } from './swarm-train/state.mjs';

export { slug };
const KINDS = ['started', 'built', 'reading', 'review', 'finding', 'verdict', 'fixed', 'join', 'notice', 'remote'];

export function mark({ state, kind, id, sha, file, mode, branch, worktree, runner, ...more }) {
  if (!KINDS.includes(kind)) throw new Error(`unknown kind ${kind}: ${KINDS.join(', ')}`);
  if (!isAbsolute(state)) throw new Error('the state folder must be absolute');
  if (!id) throw new Error('mark needs an id');
  if (!SHA.test(sha || '')) throw new Error('mark needs --sha, a commit id');
  const reply = file ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const by = String(runner || 1);
  mkdirSync(join(state, kind), { recursive: true });
  const extra = { ...(branch ? { branch } : {}), ...(worktree ? { worktree: resolve(worktree) } : {}), ...(more['repo-name'] ? { repo: more['repo-name'] } : {}), ...(more.area ? { area: more.area } : {}), ...(more.security ? { security: more.security } : {}), ...(more['security-pending'] ? { securityPending: true } : {}) };
  writeJson(join(state, kind, `${slug(id)}.json`), { ...reply, ...extra, id, sha, at: new Date().toISOString(), runner: by });
  logEvent(state, { kind, id, sha, runner: by, ...(branch ? { branch } : {}), ...(worktree ? { worktree } : {}) });
  if (kind === 'built') releaseTargets(state, id);
  if (mode) writeJson(join(state, 'mode.json'), { mode });
}

const numberOf = (entry) => Number(/-(\d+)$/.exec(entry.id)?.[1] || 0);
const joinsOf = (state, name, damaged) => readKind(state, 'join', damaged)
  .filter((entry) => !name || slug(entry.repo ?? name) === slug(name)).sort((x, y) => numberOf(x) - numberOf(y));

export function status({ state, repo, train, name = '' }) {
  const git = gitIn(repo);
  const inRef = (sha, ref) => {
    if (!SHA.test(sha || '')) return false;
    try { git('merge-base', '--is-ancestor', sha, ref); return true; } catch { return false; }
  };
  const damaged = [];
  const stale = [];
  const read = (kind) => readKind(state, kind, damaged).filter((entry) => {
    if (typeof entry.sha === 'string') return true;
    damaged.push(`${kind}/${slug(entry.id)}.json`);
    return false;
  });
  const known = (kind, value, ...refs) => {
    if (refs.some((ref) => inRef(value.sha, ref))) return true;
    stale.push(`${kind}/${slug(value.id)}.json`);
    return false;
  };
  const worktrees = new Map();
  let folder = '';
  for (const line of git('worktree', 'list', '--porcelain').split('\n').map((text) => text.trim())) {
    if (line.startsWith('worktree ')) folder = line.slice(9);
    if (line.startsWith('branch refs/heads/')) worktrees.set(line.slice(18), folder);
  }
  const repairBranches = git('for-each-ref', '--format=%(refname:short)', 'refs/heads/repair').split('\n').map((text) => text.trim()).filter(Boolean);
  // Only a commit of the last tested head counts as merged: a merger may have died before its test run.
  const joins = joinsOf(state, name, damaged);
  const last = joins.filter((entry) => known('join', entry, train)).at(-1);
  const head = last?.sha || '';

  const forests = {};
  for (const built of read('built')) {
    const branch = built.branch || `node/${slug(built.id)}`;
    if (!known('built', built, branch, train)) continue;
    forests[built.id] = { sha: built.sha, branch, worktree: worktrees.get(branch) || '', merged: Boolean(head) && inRef(built.sha, head), reviewed: false };
  }
  const findings = [];
  const add = (list, key, forest) => (list || []).filter((x) => x?.scenario?.trim() && x.where)
    .forEach((x, i) => findings.push({ ...x, id: `${key}-${i + 1}`, forest: x.forest || forest, repo: name, status: 'open', source: key.split('-')[0] }));
  for (const review of read('review')) {
    const forest = forests[review.id];
    if (!forest || !known('review', review, forest.branch, train)) continue;
    // Commits after the reviewed one are read again.
    forest.reviewed = review.sha === forest.sha && review.coveredAll !== false && !review.moreFindings;
    if (review.securityTouched) forest.securityTouched = true;
    add(review.findings, `critic-${slug(review.id)}`, review.id);
  }
  const audits = {};
  for (const marker of read('finding')) {
    if (!known('finding', marker, train, ...repairBranches)) continue;
    if (marker.area && marker.coveredAll !== false && (!audits[marker.area] || inRef(audits[marker.area], marker.sha))) audits[marker.area] = marker.sha;
    add(marker.findings, marker.id, '');
  }
  for (const x of last?.failures || []) {
    const key = `${x.test}|${x.signature}`;
    findings.push({ ...x, key, id: `${slug(last.id)}-${slug(key).slice(0, 40)}`, severity: 'high', where: x.test, scenario: `${x.cause}: ${x.test} fails with ${x.signature}`, fix: 'repair the cause', forest: x.forests?.[0] || '', repo: name, status: 'open', source: 'join' });
  }
  if (last && last.compiles === false) findings.push({ id: `${slug(last.id)}-compile`, key: 'compile', cause: 'the train does not compile', severity: 'critical', where: train, scenario: 'the train does not compile', fix: 'repair the cause', test: 'the compile', forest: '', repo: name, status: 'open', source: 'join' });
  const branches = Object.values(forests).map((f) => f.branch);
  const fixed = read('fixed').filter((value) => known('fixed', value, train, ...branches, ...repairBranches));
  const done = new Set(fixed.map((value) => slug(value.id)));
  const verdicts = new Map(read('verdict').map((value) => [slug(value.id), value.verdict]));
  for (const x of findings) {
    if (done.has(slug(x.id))) x.status = 'fixed';
    else if (verdicts.get(slug(x.id)) === 'refuted' && x.source !== 'join') x.status = 'refuted';
  }
  // A finished repair that no join holds yet joins next.
  const repairs = repairBranches.flatMap((branch) => {
    const own = fixed.filter((value) => inRef(value.sha, branch) && !(head && inRef(value.sha, head)));
    return own.length ? [{ branch, commit: git('rev-parse', branch).trim(), ids: own.map((value) => value.id) }] : [];
  });
  const mode = readJson(join(state, 'mode.json'))?.mode;
  return {
    resume: {
      ...(mode ? { mode } : {}), forests, findings: findings.filter((x) => x.status === 'open'), repairs: repairBranches.length,
      trains: { [name.toLowerCase()]: { head, audits, joins: joins.length, repairs, compiles: last ? last.compiles !== false : true } },
    },
    damaged, stale,
    claims: readKind(state, 'claim').map(({ id, holder, at }) => ({ id, runner: holder, at })),
    // Minutes of silence tell a stuck test run from a slow one.
    progressAgeSeconds: ageOf(join(state, 'progress.jsonl')),
  };
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** The first joined state after `after`, for root to publish; null when none came in time. */
export function nextJoin(state, { after = 0, name = '', wait = 0 }) {
  const until = Date.now() + Number(wait) * 1000;
  for (;;) {
    const found = joinsOf(state, name).find((entry) => numberOf(entry) > Number(after));
    if (found || Date.now() >= until) return found ? { number: numberOf(found), sha: found.sha, compiles: found.compiles !== false, failures: (found.failures || []).length, securityPending: Boolean(found.securityPending) } : null;
    pause(Math.min(5000, Math.max(50, until - Date.now())));
  }
}

const COMMANDS = {
  mark: (state, words, options) => mark({ ...options, state, kind: words[0], id: words[1] }),
  status: (state, _, options) => {
    if (!options.repo || !options.train) throw new Error('status needs --repo and --train');
    return status({ ...options, state });
  },
  take: (state, _, options) => take(state, options),
  target: (state, [action], options) => {
    if (action === 'take') return takeTarget(state, options);
    if (action !== 'release' || !options.holder) throw new Error('target take|release --holder <id>');
    return void releaseTargets(state, options.holder);
  },
  release: (state, _, options) => {
    const mine = readKind(state, 'claim').filter((entry) => entry.holder === String(options.runner));
    for (const entry of mine) release(state, 'claim', entry.id);
    return { released: mine.map((entry) => entry.id) };
  },
  clean: (state, _, options) => clean(state, { ...options, head: status({ ...options, state }).resume.trains[''].head }),
  show: (state, [kind, id]) => {
    const all = readKind(state, kind);
    if (kind === 'remote') return all.sort((x, y) => (x.at < y.at ? -1 : 1)).at(-1)?.failures || [];
    return id ? all.find((entry) => entry.id === id) : all;
  },
  notices: (state, _, options) => {
    const wanted = String(options.for || '').split(',');
    return readKind(state, 'notice').filter((entry) => wanted.includes(entry.id)).map(({ id, sha, text }) => ({ forest: id, commit: sha, text }));
  },
  progress: (state, [text]) => {
    mkdirSync(state, { recursive: true });
    appendFileSync(join(state, 'progress.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), text })}\n`);
  },
  'next-join': (state, _, options) => nextJoin(state, options),
  'plan-review': (state, [action, ...rest], options) => {
    if (action === 'close') return closeReview(state, rest[0], options);
    if (action === 'record') return recordReview(state, rest[0]);
    if (action === 'waive') return void waiveReview(state, rest[0], rest[1], options);
    throw new Error('plan-review close <plan> | record <file> | waive <plan> <node>');
  },
  launch: (state, [source], options) => launchScript(state, source, options),
  admit: (state, [source], options) => admit(state, source, options),
  report: (state) => report(state),
  dir: (state) => { mkdirSync(join(state, 'logs'), { recursive: true }); return state; },
};

function main(argv) {
  const [command, ...rest] = argv;
  const options = {};
  const words = [];
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) words.push(rest[i]);
    else {
      const key = rest[i].slice(2);
      const value = rest[++i];
      options[key] = key === 'dir' ? [...options.dir || [], value] : value;
    }
  }
  if (command === 'nodes') {
    const plan = loadPlan(words[0]);
    const nodes = reviewsOf(options.state || options['state-of'] ? stateFolder(options) : '', plan);
    return { nodes: plan.nodes, unflagged: plan.unflagged, planReview: { nodes } };
  }
  if (!Object.hasOwn(COMMANDS, command)) throw new Error(`usage: swarm-train.mjs <${[...Object.keys(COMMANDS), 'nodes'].join('|')}> ...; see the head of this file`);
  return COMMANDS[command](stateFolder(options), words, options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const value = main(process.argv.slice(2));
    if (value !== undefined && value !== null) process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`);
  } catch (error) {
    process.stderr.write(`swarm-train: ${error.message}\n`);
    process.exitCode = 1;
  }
}
