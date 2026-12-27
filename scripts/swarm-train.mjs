#!/usr/bin/env node
// Markers of a swarm train run, so a lost session or a changed prompt redoes no finished work. Agents write one small
// JSON file per event under --state; `status` checks each against Git and prints the `resume` argument of swarm-roadmap.
//   swarm-train.mjs mark <built|review|finding|verdict|fixed|green> <id> --state <dir> --sha <sha> [--file <json>] [--mode <mode>]
//   swarm-train.mjs status --state <dir> --repo <checkout> --train <branch> [--name <repository name in trains>]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const KINDS = ['built', 'review', 'finding', 'verdict', 'fixed', 'green'];
// The same names as the workflow's, so ids and branches match.
export const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const SHA = /^[0-9a-f]{7,64}$/i;

const write = (path, value) => {
  writeFileSync(`${path}.${process.pid}.tmp`, `${JSON.stringify(value)}\n`);
  renameSync(`${path}.${process.pid}.tmp`, path);
};

export function mark({ state, kind, id, sha, file, mode }) {
  if (!KINDS.includes(kind)) throw new Error(`unknown kind ${kind}: ${KINDS.join(', ')}`);
  if (!id || !state || !isAbsolute(state)) throw new Error('mark needs an id and an absolute --state folder');
  if (!SHA.test(sha || '')) throw new Error('mark needs --sha, a commit id');
  const reply = file ? JSON.parse(readFileSync(file, 'utf8')) : {};
  mkdirSync(join(state, kind), { recursive: true });
  write(join(state, kind, `${slug(id)}.json`), { ...reply, id, sha });
  if (mode) write(join(state, 'mode.json'), { mode });
}

export function status({ state, repo, train, name }) {
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const inRef = (sha, ref) => {
    if (!SHA.test(sha)) return false;
    try { git('merge-base', '--is-ancestor', sha, ref); return true; } catch { return false; }
  };
  const damaged = [];
  const stale = [];
  const read = (kind) => {
    const dir = join(state, kind);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((file) => file.endsWith('.json')).sort().flatMap((file) => {
      try {
        const value = JSON.parse(readFileSync(join(dir, file), 'utf8'));
        if (typeof value.id !== 'string' || typeof value.sha !== 'string') throw new Error('no id or sha');
        return [value];
      } catch {
        damaged.push(`${kind}/${file}`);
        return [];
      }
    });
  };
  const worktrees = new Map();
  let folder = '';
  for (const line of git('worktree', 'list', '--porcelain').split('\n')) {
    if (line.startsWith('worktree ')) folder = line.slice(9);
    if (line.startsWith('branch refs/heads/')) worktrees.set(line.slice(18), folder);
  }
  const repairs = git('for-each-ref', '--format=%(refname:short)', 'refs/heads/repair').split('\n').filter(Boolean);
  // Only a commit of the last tested head counts as merged: a merger may have died before its test run.
  const green = read('green').find((value) => !name || slug(value.id) === slug(name));
  const head = green && inRef(green.sha, train) ? green.sha : '';
  if (green && !head) stale.push(`green/${slug(green.id)}.json`);
  const known = (kind, value, ...refs) => {
    if (refs.some((ref) => inRef(value.sha, ref))) return true;
    stale.push(`${kind}/${slug(value.id)}.json`);
    return false;
  };

  const forests = {};
  for (const built of read('built')) {
    const branch = `node/${slug(built.id)}`;
    if (!known('built', built, branch, train)) continue;
    forests[built.id] = { sha: built.sha, branch, worktree: worktrees.get(branch) || '', merged: Boolean(head) && inRef(built.sha, head), reviewed: false };
  }
  const findings = [];
  const add = (list, key, forest) => (list || []).filter((x) => x?.scenario?.trim() && x.where)
    .forEach((x, i) => findings.push({ ...x, id: `${key}-${i + 1}`, forest: x.forest || forest, repo: name || '', status: 'open', source: key.split('-')[0] }));
  for (const review of read('review')) {
    const forest = forests[review.id];
    if (!forest || !known('review', review, forest.branch, train)) continue;
    // Commits after the reviewed one are read again.
    forest.reviewed = review.sha === forest.sha && review.coveredAll !== false;
    add(review.findings, `critic-${slug(review.id)}`, review.id);
  }
  let audited = '';
  for (const marker of read('finding')) {
    if (!known('finding', marker, train)) continue;
    if (marker.id.startsWith('audit-') && marker.coveredAll !== false) audited = marker.sha;
    add(marker.findings, marker.id, '');
  }
  const fixed = new Set(read('fixed').filter((value) => known('fixed', value, train, ...Object.values(forests).map((f) => f.branch))).map((value) => slug(value.id)));
  const verdicts = new Map(read('verdict').map((value) => [slug(value.id), value.verdict]));
  for (const x of findings) {
    if (fixed.has(slug(x.id))) x.status = 'fixed';
    else if (verdicts.get(slug(x.id)) === 'refuted') x.status = 'refuted';
  }
  const carried = head ? (green.failures || []) : [];

  let mode;
  try { mode = JSON.parse(readFileSync(join(state, 'mode.json'), 'utf8')).mode; } catch { /* a first start */ }
  const progress = join(state, 'progress.jsonl');
  return {
    resume: {
      ...(mode ? { mode } : {}), forests, findings: findings.filter((x) => x.status === 'open'), repairs: repairs.length,
      trains: { [(name || '').toLowerCase()]: { head, audited, carried } },
    },
    damaged, stale,
    // Minutes of silence tell a stuck test run from a slow one.
    progressAgeSeconds: existsSync(progress) ? Math.round((Date.now() - statSync(progress).mtimeMs) / 1000) : null,
  };
}

function main(argv) {
  const [command, ...rest] = argv;
  const options = {};
  const words = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) options[rest[i].slice(2)] = rest[++i];
    else words.push(rest[i]);
  }
  if (command === 'mark') mark({ ...options, kind: words[0], id: words[1] });
  else if (command === 'status' && options.state && options.repo && options.train) process.stdout.write(`${JSON.stringify(status(options))}\n`);
  else throw new Error('usage: swarm-train.mjs mark <kind> <id> --state <dir> --sha <sha> | status --state <dir> --repo <path> --train <branch> [--name <repo>]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(process.argv.slice(2)); } catch (error) {
    process.stderr.write(`swarm-train: ${error.message}\n`);
    process.exitCode = 1;
  }
}
