// What the markers of a run prove against Git after an interruption: the `resume` argument of swarm-roadmap. A marker is a
// claim; only what a branch, a repair branch or the train really holds counts, and a joined state counts as tested only
// when a finished run of suites says so.
import { join } from 'node:path';
import { unansweredFinding, unansweredOf } from './plan-kinds.mjs';
import { askedPaths } from './ask-path.mjs';
import { joinedForests } from './security.mjs';
import { ageOf, gitIn, readEvents, readJson, readKind, sameCommit, SHA, slug } from './state.mjs';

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
    const unmet = (mark.acceptance || []).filter((item) => item?.pass === false).map((item) => item.check);
    const left = [...mark.needsProof || [], ...unmet].map((check, i) => ({ id: `${mark.id}#${i + 1}`, check }))
      .filter(({ id }) => !proven.has(id) && !done.has(`acceptance-${slug(id)}`));
    const forest = forests[mark.id];
    const refused = asked.filter((row) => row.forest === mark.id && !row.granted);
    const needs = refused.length ? { needs: unique(refused.map((row) => row.owner).filter(Boolean)) } : {};
    const joined = last && last.compiles !== false && inRef(forest.sha, last.sha);
    if (mark.needsProof?.length && !joined) forest.prove = left;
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
  const remote = new Map(joins.filter(isTested).reverse().flatMap((entry) => (entry.failures || []).filter((x) => x.remote).map((x) => [x.test, { ...x, join: entry }])));
  for (const x of [...redTests(joins), ...remote.values()]) {
    const { join: from, ...failure } = x;
    findings.push({ ...failure, key: x.test, id: `${slug(from.id)}-${slug(x.test).slice(0, 40)}`, severity: 'high', where: x.test, scenario: `${x.cause}: ${x.test} fails with ${x.signature}`, fix: 'repair the cause', forest: x.forests?.[0] || '', repo: name, status: 'open', source: 'join' });
  }
  if (last && last.compiles === false) findings.push({ id: `${slug(last.id)}-compile`, key: 'compile', cause: 'the train does not compile', severity: 'critical', where: train, scenario: 'the train does not compile', fix: 'repair the cause', test: 'the compile', forest: '', repo: name, status: 'open', source: 'join' });
  const verdicts = new Map(read('verdict').map((value) => [slug(value.id), value.verdict]));
  for (const x of findings) {
    const fix = done.get(slug(x.id));
    // A joined repair of a red test is unproven until the suite runs again.
    if (fix) x.status = x.source === 'join' && !x.remote && x.key !== 'compile' && head && inRef(fix.sha, head) ? 'unproven' : 'fixed';
    else if (verdicts.get(slug(x.id)) === 'refuted' && x.source !== 'join') x.status = 'refuted';
    if (fix?.security === 'yes' && forests[x.forest]) forests[x.forest].securityTouched = true;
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
  const fixes = fixed.filter((value) => (head && inRef(value.sha, head)) || repairBranches.some((branch) => inRef(value.sha, branch)))
    .filter((value) => !branches.some((branch) => inRef(value.sha, branch)))
    .map((value) => { const x = origin.get(slug(value.id)); return { sha: value.sha, security: value.security || '', forest: x?.forest || '', where: x?.where || '', ...(x?.needs ? { needs: x.needs } : {}) }; });
  const touched = readings.filter((marker) => marker.securityTouched).map((marker) => ({ sha: marker.sha, forests: marker.securityForests || [] }));
  const mode = readJson(join(state, 'mode.json'))?.mode;
  const own = unique([...read('started'), ...readKind(state, 'claim'), ...marks].map((entry) => entry.id)).filter((id) => !/^repair-/.test(id));
  const ran = last?.ran || [];
  return {
    resume: {
      ...(mode ? { mode } : {}), own, asked, forests, findings: findings.filter((x) => ['open', 'unproven'].includes(x.status)), repairs: repairBranches.length,
      reads: Math.max(0, ...readKind(state, 'finding').map(numberOf)),
      trains: { [name.toLowerCase()]: { head, tested, ran, audits, joins: Math.max(0, ...joins.map(numberOf)), repairs, unread, fixes, touched, compiles: last ? last.compiles !== false : true,
        suites: unique([...saidOf(joins, 'suites'), ...saidOf(joins, 'ran')]), calls: saidOf(joins, 'calls'), unproven: saidOf(joins, 'unproven').filter((entry) => !ran.includes(entry)) } },
    },
    damaged, stale,
    claims: readKind(state, 'claim').map(({ id, holder, at }) => ({ id, runner: holder, at })),
    // Minutes of silence tell a stuck test run from a slow one.
    progressAgeSeconds: ageOf(join(state, 'progress.jsonl')),
  };
}

/**
 * What a following train builds on: the last joined state per repository of an earlier run, and the forests it holds.
 * Only a tested, green state may carry another train.
 */
export function earlierTrain(state) {
  const joins = readKind(state, 'join');
  if (!joins.length) throw new Error(`${state} holds no joined state`);
  const bases = {};
  for (const repo of unique(joins.map((entry) => entry.repo || ''))) {
    const all = joinsOf(state, repo);
    const last = all.at(-1);
    if (!isTested(last) || last.compiles === false || last.failures?.length || redTests(all).length) throw new Error(`the last joined state of ${repo || 'the earlier run'} is not green: finish that train first`);
    bases[repo] = last.sha;
  }
  return { bases, held: [...joinedForests(state, joins)] };
}

/** One `resume` for a train over several repositories: `repos` is name=checkout,name=checkout. A marker is stale only when no repository knows it. */
export function statusOfAll({ repos, ...options }) {
  const all = String(repos).split(',').filter(Boolean).map((entry) => {
    const at = entry.indexOf('=');
    if (at < 1) throw new Error('--repos needs name=checkout,name=checkout');
    return status({ ...options, name: entry.slice(0, at).trim(), repo: entry.slice(at + 1).trim() });
  });
  if (!all.length) throw new Error('--repos names no repository');
  const [first, ...others] = all;
  const parts = all.map((entry) => entry.resume);
  return { ...first,
    resume: { ...first.resume, forests: Object.assign({}, ...parts.map((part) => part.forests)), findings: parts.flatMap((part) => part.findings),
      repairs: Math.max(...parts.map((part) => part.repairs)), trains: Object.assign({}, ...parts.map((part) => part.trains)), own: unique(parts.flatMap((part) => part.own)) },
    stale: first.stale.filter((file) => others.every((entry) => entry.stale.includes(file))) };
}
