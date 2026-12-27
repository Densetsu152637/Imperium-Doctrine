// What the markers of a run prove against Git after an interruption: the `resume` argument of swarm-roadmap. A marker is a
// claim; only what a branch, a repair branch or the train really holds counts, and a joined state counts as tested only
// when a finished run of suites says so.
import { join } from 'node:path';
import { unansweredFinding, unansweredOf } from './plan-kinds.mjs';
import { askedPaths } from './ask-path.mjs';
import { joinedForests, securityOf } from './security.mjs';
import { ageOf, changedFiles, gitIn, leftOpen, MOST_FILES, readEvents, readJson, readKind, sameCommit, SHA, slug } from './state.mjs';

export const numberOf = (entry) => Number(/-(\d+)$/.exec(entry.id)?.[1] || 0);
export const joinsOf = (state, name, damaged) => readKind(state, 'join', damaged)
  .filter((entry) => !name || slug(entry.repo ?? name) === slug(name)).sort((x, y) => numberOf(x) - numberOf(y));
/** A refused lease or a hand-over also leaves a marker; only a finished run of at least one suite tests a head. */
export const isTested = (entry) => entry.status === 'done' && (entry.compiles === false || Boolean(entry.ran?.length));

const unique = (list) => [...new Set(list)];

/**
 * The red tests of this computer that no later run showed green, each with its last red join: its suite, or without one
 * every suite that ran beside it, has to run again. The engine keeps the same rule while it runs. `joins` is one repository's, in order.
 */
export const redTests = (joins) => {
  const red = new Map();
  const same = (x, y) => x.trim().toLowerCase() === y.trim().toLowerCase();
  for (const entry of joins.filter(isTested)) {
    const ran = entry.ran || [];
    if (entry.compiles !== false) for (const [test, x] of red) if ((x.suite ? [x.suite] : x.among).every((name) => ran.some((other) => same(name, other)))) red.delete(test);
    for (const x of entry.failures || []) if (!x.remote) red.set(x.test, { ...x, among: ran, join: entry });
  }
  return [...red.values()];
};
/** The remote runs of a repository: `mark remote <repository>-<n>`. */
const repoOfId = (id) => slug(id).replace(/-\d+$/, '');
const remoteRunsOf = (state, name) => readKind(state, 'remote').filter((entry) => !name || repoOfId(entry.id) === slug(name));
/**
 * The runs a join may take: nobody took them, the same join did, or the join that took them never tested its head (a
 * refused lease, a hand-over, an interruption), so that what they reported is not lost with it.
 */
export function untakenRuns(state, name, id) {
  const tested = new Set(readKind(state, 'join').filter(isTested).map((entry) => slug(entry.id)));
  return remoteRunsOf(state, name).filter((entry) => !entry.join || entry.join === id || !tested.has(slug(entry.join)));
}
const saidOf = (joins, key) => unique(joins.flatMap((entry) => entry[key] || []));

/** The finding of a refused file; swarm-roadmap.js writes the same one from the builder's reply. */
const refusedFile = ({ id, forest, path, reason, owner, why }) => ({ id, severity: 'medium', where: path, scenario: `${forest} needs a change in ${path}, which it did not get (${why}): ${reason}`, fix: 'make this change there', test: 'the acceptance check that needs it', forest, needs: owner ? [owner] : [] });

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
  const joins = joinsOf(state, name, damaged).filter((entry) => known('join', entry, train));
  const head = joins.at(-1)?.sha || '';
  const last = joins.filter(isTested).at(-1);
  const tested = Boolean(last) && sameCommit(last.sha, head);

  const marks = read('built').filter((mark) => known('built', mark, mark.branch || `node/${slug(mark.id)}`, train));
  const branches = marks.map((mark) => mark.branch || `node/${slug(mark.id)}`);
  const fixed = read('fixed').filter((value) => known('fixed', value, train, ...branches, ...repairBranches));
  const done = new Map(fixed.map((value) => [slug(value.id), value]));
  const forests = {};
  for (const [i, mark] of marks.entries()) {
    // A repair on the forest's own branch is newer than its built mark, and is what has to be read and joined.
    const sha = fixed.map((value) => value.sha).filter((fix) => inRef(fix, branches[i]) && inRef(mark.sha, fix)).reduce((newest, fix) => (inRef(newest, fix) ? fix : newest), mark.sha);
    forests[mark.id] = { sha, branch: branches[i], worktree: worktrees.get(branches[i]) || '', merged: Boolean(head) && inRef(sha, head), reviewed: false };
  }
  const findings = [];
  const add = (list, key, forest) => (list || []).filter((x) => x?.scenario?.trim() && x.where)
    .forEach((x, i) => findings.push({ ...x, id: `${key}-${i + 1}`, forest: x.forest || forest, repo: name, status: 'open', source: key.split('-')[0] }));
  for (const review of [...read('review-before'), ...read('review')]) {
    const forest = forests[review.id];
    if (!forest || !known('review', review, forest.branch, train)) continue;
    // Commits after the reviewed one are read again.
    forest.reviewed = sameCommit(review.sha, forest.sha) && review.coveredAll !== false && !review.moreFindings;
    if (review.securityTouched) forest.securityTouched = true;
    add(review.findings, `critic-${slug(review.id)}-${slug(review.sha.slice(0, 7))}`, review.id);
  }
  // What a builder left open: a check that needed a run goes to the next join, any other unmet one is a finding.
  const proven = new Set(saidOf(joins, 'proven'));
  const asked = askedPaths(state);
  for (const mark of marks) {
    const { unmet, needsProof } = leftOpen(mark);
    const left = [...needsProof, ...unmet].map((check, i) => ({ id: `${mark.id}#${i + 1}`, check }))
      .filter(({ id }) => !proven.has(id) && !done.has(`acceptance-${slug(id)}`));
    const forest = forests[mark.id];
    const refused = asked.filter((row) => row.forest === mark.id && !row.granted);
    const needs = refused.length ? { needs: unique(refused.map((row) => row.owner).filter(Boolean)) } : {};
    const joined = last && last.compiles !== false && inRef(forest.sha, last.sha);
    if (needsProof.length && !joined) forest.prove = left;
    else for (const { id, check } of left) findings.push({ id: `acceptance-${slug(id)}`, severity: 'medium', where: forest.branch, scenario: `acceptance check not met: ${check}`, fix: 'meet it', test: check, forest: mark.id, repo: name, status: 'open', source: 'acceptance', ...needs });
    // A file it asked for and did not get is one open point, for a repair once the join holds the forest.
    for (const row of refused) findings.push({ ...refusedFile(row), repo: name, status: 'open', source: 'path' });
    for (const id of unansweredOf(state, mark.id)) findings.push({ ...unansweredFinding(id, mark.id, forest.branch), repo: name, status: 'open', source: 'remark' });
  }
  // A run may refuse what its builder recorded as built, for example when no commit names a node. Its last word counts.
  const words = new Map(readEvents(state).filter((event) => ['built', 'ended', 'released'].includes(event.kind)).map((event) => [event.id, event]));
  for (const id of Object.keys(forests)) {
    const word = words.get(id);
    if (word?.kind === 'ended' && !done.has(`ended-${slug(id)}-1`)) findings.push({ id: `ended-${slug(id)}-1`, severity: 'high', where: forests[id].branch, scenario: `run ${word.runner} ended ${id} as ${word.state} after its builder had recorded it as built: the forest is not complete`, fix: 'compare the branch with the brief and acceptance checks of every node, and finish it', test: 'the acceptance checks of the forest', forest: id, repo: name, status: 'open', source: 'ended' });
  }
  const audits = {};
  const readings = read('finding').filter((marker) => known('finding', marker, train, ...repairBranches));
  for (const marker of readings) {
    if (marker.area && marker.coveredAll !== false && (!audits[marker.area] || inRef(audits[marker.area], marker.sha))) audits[marker.area] = marker.sha;
    if (marker.securityTouched) for (const id of marker.securityForests || []) if (forests[id]) forests[id].securityTouched = true;
    add(marker.findings, marker.id, '');
  }
  // A join hears of a remote failure once, so it stays open until its repair is marked, whatever later joins say.
  // The first join that heard of it names it. A later run without it, on a commit that holds the failing ones, ends it.
  const remote = new Map();
  for (const entry of joins.filter(isTested)) for (const x of entry.failures || []) {
    const old = remote.get(x.test);
    if (x.remote) remote.set(x.test, { ...x, join: old?.join || entry, failedAt: [...old?.failedAt || [], x.remote] });
  }
  const runs = remoteRunsOf(state, name).filter((entry) => Array.isArray(entry.failures));
  const over = (x) => runs.some((entry) => !entry.partial && !entry.failures.some((other) => other.test === x.test) && x.failedAt.every((sha) => !sameCommit(sha, entry.sha) && inRef(sha, entry.sha)));
  const failedAt = new Map();
  for (const x of [...redTests(joins), ...[...remote.values()].filter((entry) => !over(entry))]) {
    const { join: from, failedAt: shas = [], ...failure } = x;
    failedAt.set(`${slug(from.id)}-${slug(x.test).slice(0, 40)}`, shas);
    findings.push({ ...failure, key: x.test, id: `${slug(from.id)}-${slug(x.test).slice(0, 40)}`, severity: 'high', where: x.test, scenario: `${x.cause}: ${x.test} fails with ${x.signature}`, fix: 'repair the cause', forest: x.forests?.[0] || '', repo: name, status: 'open', source: 'join' });
  }
  if (last && last.compiles === false) findings.push({ id: `${slug(last.id)}-compile`, key: 'compile', cause: 'the train does not compile', severity: 'critical', where: train, scenario: 'the train does not compile', fix: 'repair the cause', test: 'the compile', forest: '', repo: name, status: 'open', source: 'join' });
  const verdicts = new Map(read('verdict').map((value) => [slug(value.id), value.verdict]));
  for (const x of findings) {
    let fix = done.get(slug(x.id));
    // A remote run that already held the repair and failed again shows that it repaired nothing.
    if (fix && x.remote && (failedAt.get(x.id) || []).some((sha) => inRef(fix.sha, sha))) fix = undefined;
    // A joined repair of a red test is unproven until the suite runs again.
    if (fix) x.status = x.source === 'join' && !x.remote && x.key !== 'compile' && head && inRef(fix.sha, head) ? 'unproven' : 'fixed';
    else if (verdicts.get(slug(x.id)) === 'refuted' && x.source !== 'join') x.status = 'refuted';
    if (fix && fix.security !== 'no' && forests[x.forest]) forests[x.forest].securityTouched = true;
  }
  // A finished repair that no join holds yet joins next.
  const repairs = repairBranches.flatMap((branch) => {
    const own = fixed.filter((value) => inRef(value.sha, branch) && !(head && inRef(value.sha, head)) && !branches.some((other) => inRef(value.sha, other)));
    return own.length ? [{ branch, commit: git('rev-parse', branch).trim(), ids: own.map((value) => value.id) }] : [];
  });
  // Repairs on a repair branch that no reading of whole repairs has seen.
  const readers = readings.filter((marker) => marker.coveredAll !== false && /^(delta-|seam-.*-(all|between-areas)-\d+$)/.test(marker.id));
  const unread = unique(fixed.map((value) => value.sha).filter((sha) => repairBranches.some((branch) => inRef(sha, branch)) &&
    !branches.some((branch) => inRef(sha, branch)) && !readers.some((marker) => inRef(sha, marker.sha))));
  // What the workflow needs to know which repairs and readings changed security code that no joined forest answers for.
  const origin = new Map(findings.map((x) => [slug(x.id), x]));
  // Its files come from Git: since the built commit on the branch of its forest, else since the joined state it was cut from.
  const fixes = fixed.map((value) => {
    const x = origin.get(slug(value.id));
    const own = Boolean(forests[x?.forest]) && inRef(value.sha, forests[x.forest].branch);
    const from = (own ? marks.filter((mark) => mark.id === x.forest) : joins).filter((entry) => !sameCommit(entry.sha, value.sha) && inRef(entry.sha, value.sha)).at(-1)?.sha || `${value.sha}^`;
    let files = [];
    try { files = changedFiles(repo, from, value.sha); } catch { files = null; }
    // Without a list the change counts as one of security files.
    return { sha: value.sha, security: value.security || 'yes', forest: x?.forest || '', where: x?.where || '', ...(x?.needs ? { needs: x.needs } : {}), ...(own ? { own } : {}), from, ...(files && files.length <= MOST_FILES ? { files } : {}) };
  });
  const touched = readings.filter((marker) => marker.securityTouched).map((marker) => ({ sha: marker.sha, forests: marker.securityForests || [] }));
  const mode = readJson(join(state, 'mode.json'))?.mode;
  const own = unique([...read('started'), ...readKind(state, 'claim'), ...marks].map((entry) => entry.id)).filter((id) => !/^repair-/.test(id));
  const ran = last?.ran || [];
  return {
    resume: {
      // A repaired remote failure that no later run showed green still needs that run.
      ...(mode ? { mode } : {}), own, asked, forests, findings: findings.filter((x) => ['open', 'unproven'].includes(x.status) || (x.remote && x.status === 'fixed')).map((x) => (x.status === 'fixed' ? { ...x, seenGreen: false } : x)), repairs: repairBranches.length,
      reads: Math.max(0, ...readKind(state, 'finding').map(numberOf)),
      trains: { [name.toLowerCase()]: { head, tested, ran, audits, joins: Math.max(0, ...joins.map(numberOf)), repairs, unread, fixes, touched, compiles: last ? last.compiles !== false : true,
        suites: unique([...saidOf(joins, 'suites'), ...saidOf(joins, 'ran')]), calls: saidOf(joins, 'calls'), cannot: saidOf(joins, 'cannot'), unproven: saidOf(joins, 'unproven').filter((entry) => !ran.includes(entry)) } },
    },
    damaged, stale,
    claims: readKind(state, 'claim').map(({ id, holder, at }) => ({ id, runner: holder, at })),
    // Minutes of silence tell a stuck test run from a slow one.
    progressAgeSeconds: ageOf(join(state, 'progress.jsonl')),
  };
}

/**
 * Whether a joined state must stay on this machine: it holds a forest whose critic has not finished, security code or a
 * security repair without an audit of this very state, or a hole an auditor found that is neither fixed nor refuted. From
 * the markers as they are now, because a reader may find a security boundary after the join. With `latest`, a forest that
 * was repaired on its own branch also owes a reading of that repair: `latest.sha(id)` is its newest commit.
 */
export function owesReading(state, joined, upTo, latest) {
  const { secure, areaOf, covers, openAudits, loose } = securityOf(state, upTo.at);
  const covered = covers(upTo.sha);
  const reviews = readKind(state, 'review');
  const built = readKind(state, 'built');
  const late = readKind(state, 'finding').filter((entry) => entry.coveredAll !== false);
  const joins = joined.filter((entry) => numberOf(entry) <= numberOf(upTo));
  const ids = joinedForests(state, joins);
  // What no critic of its own read, the seam review of its area reads after the join, or its audit.
  const scoped = (entry, id, seams) => (entry.area ? secure.has(id) && entry.area === areaOf(id)
    : entry.id.startsWith('seam-') && seams.some((name) => name && new RegExp(`-${name}-\\d+$`).test(entry.id)));
  const readLate = (id) => {
    const since = (joins.find((entry) => entry.merged?.includes(id)) || upTo).at;
    return late.some((entry) => entry.at >= since && scoped(entry, id, ['all', areaOf(id)]));
  };
  // The repair is newer than what the critic read. The seam between areas reads whole repairs, so it counts here.
  const unreadRepair = (id, mark, review) => {
    const sha = latest?.sha(id);
    if (!sha || sameCommit(sha, mark.sha)) return false;
    const critic = review && review.coveredAll !== false && !review.moreFindings && latest.holds(sha, review.sha);
    return !critic && !late.some((entry) => scoped(entry, id, ['all', 'between-areas', areaOf(id)]) && latest.holds(sha, entry.sha));
  };
  return openAudits.length > 0 || (loose(ids).length > 0 && !covered('loose-repairs')) || [...ids].filter((id) => !id.startsWith('repair/')).some((id) => {
    const mark = built.find((entry) => entry.id === id);
    const review = reviews.find((entry) => entry.id === id);
    if (!mark) return true;
    if ((!review || review.coveredAll === false || review.moreFindings || (!sameCommit(review.sha, mark.sha) && review.at < mark.at)) && !readLate(id)) return true;
    return unreadRepair(id, mark, review) || (secure.has(id) && !covered(areaOf(id)));
  });
}

/** Whether commit `sha` is part of commit `ref`. */
const ancestorIn = (repo) => {
  const git = gitIn(repo);
  return (sha, ref) => {
    try { git('merge-base', '--is-ancestor', sha, ref); return true; } catch { return false; }
  };
};

/** What keeps an earlier train from being finished: nobody may build on it and publish the later train in its place. */
function openIn(state, last, joins, { repo, name }) {
  const { resume } = status({ state, repo, train: last.sha, name });
  const train = resume.trains[name.toLowerCase()];
  const findings = resume.findings.filter((x) => x.severity !== 'low' && x.status !== 'fixed').map((x) => x.id);
  const unheard = untakenRuns(state, name).filter((entry) => entry.failures?.length).map((entry) => entry.id);
  return [findings.length && `open findings: ${findings.join(', ')}`, train.repairs.length && `repairs no join holds: ${train.repairs.map((entry) => entry.branch).join(', ')}`,
    train.unread.length && `repairs nobody read: ${train.unread.join(', ')}`, unheard.length && `remote failures no join heard of: ${unheard.join(', ')}`,
    owesReading(state, joins, last, { sha: (id) => resume.forests[id]?.sha, holds: ancestorIn(repo) }) && 'a forest without a finished critic or reading of its repair, or security code without an audit',
    owesSeam(state, joins, { repo, name, forests: resume.forests }) && 'no seam review read all of it'].filter(Boolean);
}

/**
 * The rule of seamAreas in swarm-roadmap.js, over the forests these joins hold: forests that share a path or build on each
 * other, above 12 every area with two of them. A built marker without these flags counts as sharing.
 */
function owesSeam(state, joins, { repo, name, forests }) {
  const marks = new Map(readKind(state, 'built').map((entry) => [entry.id, entry]));
  const ids = [...joinedForests(state, joins)].filter((id) => marks.has(id) && forests[id]);
  if (ids.length < 2) return false;
  const ancestor = ancestorIn(repo);
  const holds = (entry, id) => ancestor(forests[id].sha, entry.sha);
  const readings = readKind(state, 'finding').filter((entry) => entry.coveredAll !== false && slug(entry.id).startsWith(name ? `seam-${slug(name)}-` : 'seam-'));
  const unreadIn = (area, members) => !readings.some((entry) => new RegExp(`-${area}-\\d+$`).test(entry.id) && members.every((id) => holds(entry, id)));
  const listed = (text, id) => String(text || '').split(',').some((other) => other !== id && ids.includes(other));
  const near = (id) => { const { deps, shares } = marks.get(id); return !shares || shares === '*' || listed(shares, id) || listed(deps, id); };
  if (ids.length <= 12) return ids.some(near) && unreadIn('all', ids);
  const areaOf = (id) => marks.get(id).area || '';
  const areas = unique(ids.map(areaOf)).filter((area) => ids.filter((id) => areaOf(id) === area).length > 1);
  const crosses = ids.filter((id) => String(marks.get(id).deps || '').split(',').some((other) => ids.includes(other) && areaOf(other) !== areaOf(id)));
  return areas.some((area) => unreadIn(area, ids.filter((id) => areaOf(id) === area))) || (crosses.length > 0 && unreadIn('between-areas', crosses));
}

/**
 * What a following train builds on: the last joined state per repository of an earlier run, and the forests it holds.
 * Only a finished train may carry another one: green, every finding closed, everything read. Git answers for the markers,
 * so `repo`, or `repos` as name=checkout,name=checkout, names the checkouts.
 */
export function earlierTrain(state, { repo, repos } = {}) {
  const joins = readKind(state, 'join');
  if (!joins.length) throw new Error(`${state} holds no joined state`);
  const names = unique(joins.map((entry) => entry.repo || ''));
  const checkouts = new Map(pairsOf(repos).map(([name, path]) => [name.toLowerCase(), path]));
  const bases = {};
  for (const name of names) {
    const all = joinsOf(state, name);
    const last = all.at(-1);
    const title = name || 'the earlier run';
    if (!isTested(last) || last.compiles === false || last.failures?.length || redTests(all).length) throw new Error(`the last joined state of ${title} is not green: finish that train first`);
    const checkout = checkouts.get(name.toLowerCase()) || (names.length === 1 ? repo || (checkouts.size === 1 ? [...checkouts.values()][0] : '') : '');
    if (!checkout) throw new Error(`name the checkout of ${title} with --repo or --repos: Git has to show that the earlier train is finished`);
    const open = openIn(state, last, all, { repo: checkout, name });
    if (open.length) throw new Error(`the train of ${title} is green but not finished; ${open.join('; ')}: finish that train first`);
    bases[name] = last.sha;
  }
  return { bases, held: [...joinedForests(state, joins)] };
}

/** [name, checkout] of name=checkout,name=checkout. */
const pairsOf = (repos) => String(repos || '').split(',').filter(Boolean).map((entry) => {
  const at = entry.indexOf('=');
  if (at < 1) throw new Error('--repos needs name=checkout,name=checkout');
  return [entry.slice(0, at).trim(), entry.slice(at + 1).trim()];
});

/** One `resume` for a train over several repositories: `repos` is name=checkout,name=checkout. A marker is stale only when no repository knows it. */
export function statusOfAll({ repos, ...options }) {
  const all = pairsOf(repos).map(([name, repo]) => status({ ...options, name, repo }));
  if (!all.length) throw new Error('--repos names no repository');
  const [first, ...others] = all;
  const parts = all.map((entry) => entry.resume);
  return { ...first,
    resume: { ...first.resume, forests: Object.assign({}, ...parts.map((part) => part.forests)), findings: parts.flatMap((part) => part.findings),
      repairs: Math.max(...parts.map((part) => part.repairs)), trains: Object.assign({}, ...parts.map((part) => part.trains)), own: unique(parts.flatMap((part) => part.own)) },
    stale: first.stale.filter((file) => others.every((entry) => entry.stale.includes(file))) };
}
