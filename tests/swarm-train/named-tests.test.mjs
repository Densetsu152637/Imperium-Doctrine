// Named tests: one rule in one text, the ways in which a test was lost before, and random runs in which nothing ends
// finished while a named test lacks its pass, with the engine and `status` agreeing before every join.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { exemptTest, mark, renameSuite } from '../../scripts/swarm-train.mjs';
import { readKind, writeJson } from '../../scripts/swarm-train/state.mjs';
import { addReply, lackingOf, namedRows, namedStates, reportOf } from '../../scripts/swarm-train/named-tests.mjs';
import { contentOf } from '../../scripts/swarm-train/plan-review.mjs';
import { report as report_ } from '../../scripts/swarm-train/report.mjs';
import { status } from '../../scripts/swarm-train/status.mjs';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const source = read('workflows/swarm-roadmap.js');
const engine = new Function('args', 'agent', 'parallel', 'pipeline', 'phase', 'log', 'budget', 'workflow', `return (async () => {${source.replace('export const meta', 'const meta')}})()`);
const base = mkdtempSync(join(tmpdir(), 'named-tests-'));
after(() => rmSync(base, { recursive: true, force: true }));

test('the workflow holds the text of the rule', () => {
  const body = (text) => text.match(/\/\/ swarm-train:named:begin.*\n([\s\S]*?)\/\/ swarm-train:named:end/)[1].replace(/^export |;$/gm, '');
  assert.equal(body(source), body(read('scripts/swarm-train/named-tests.mjs')));
});

const row = (id, result = 'passed', more = {}) => ({ id, result, suite: 'unit', ...more });
const report = (head, tests, more = {}) => reportOf({ compiles: true, ran: ['unit'], tests, ...more }, head, more.away || []);
const named = (by, name, from = 0, { guard, ...more } = {}) => namedRows(by, [{ name, item: 'i', ...more }], `c${from}`, { security: guard ? 'yes' : 'no', boundary: 'no' }).map((x) => ({ ...x, from }));

/** An undo recorded for these tests. */
const U = { id: 'u', unit: 'a', tests: ['t', 'fix/v'] };

test('the rule: the newest head with a word decides, the worst result on it, and the suite has to have run', () => {
  const state = (rows, reports) => namedStates(rows, reports, [], [U]).map((x) => x.state).join();
  const t = named('a', 't');
  for (const [reports, expected] of [
    [[], 'open'], [[report('h1', [])], 'open'], [[report('h1', [row('a/t')], { compiles: false })], 'open'],
    [[report('h1', [row('a/t')])], 'passed'],
    [[report('h1', [row('a/t', 'passed', { suite: 'e2e' })])], 'not run'],
    [[report('h1', [row('a/t', 'passed', { suite: undefined })])], 'not run'],
    [[report('h1', [row('a/t', 'failed')]), report('h1', [row('a/t')])], 'failed'],
    [[report('h1', [row('a/t')]), report('h1', [row('a/t', 'failed')])], 'failed'],
    [[report('h1', [row('a/t', 'failed')]), report('h2', [row('a/t')])], 'passed'],
    [[report('h1', [row('a/t')]), report('h2', [row('a/t', 'not run')])], 'not run'],
    [[report('h1', [row('a/t', 'not run')]), report('h1', [row('a/t')])], 'passed'],
    [[report('h1', [], { ran: ['e2e'] }), report('h1', [row('a/t', 'passed', { suite: 'E2E ' })])], 'passed'],
    [[report('h1', [row('a/t', 'not run', { suite: 'mac' })], { away: ['mac'] })], 'away'],
    [[report('h1', [row('a/t', 'not run')], { away: ['mac'] })], 'not run'],
  ]) assert.equal(state(t, reports), expected, JSON.stringify(reports));
  const g = named('a', 't', 0, { guard: true });
  assert.equal(state(g, [report('h1', [row('a/t')])]), 'open');
  assert.equal(state(g, [report('h1', [row('a/t', 'passed', { withoutChange: 'passed' })])]), 'failed');
  assert.equal(state(g, [report('h1', [row('a/t', 'passed', { withoutChange: 'failed', undo: 'u' })]), report('h2', [row('a/t')])]), 'passed', 'shown once is enough');
  for (const more of [{}, { undo: 'unknown' }]) assert.equal(state(g, [report('h1', [row('a/t', 'passed', { withoutChange: 'failed', ...more })])]), 'open', 'without its undo it is only a word');
  assert.equal(state(named('b', 'x', 0, { guard: true }), [report('h1', [row('b/x', 'passed', { withoutChange: 'failed', undo: 'u' })])]), 'open', 'an undo of another test');
  // The same name again needs a run that holds the later commit; another test replaces only when it passed.
  assert.equal(state([...named('fix', 't'), ...named('fix', 't', 1)], [report('h1', [row('fix/t')])]), 'open');
  const swap = [...t, ...named('fix', 'u', 1, { replaces: 'a/t' })];
  assert.equal(state(swap, [report('h1', [row('a/t', 'failed')])]), 'failed,open');
  assert.equal(state(swap, [report('h1', [row('a/t', 'failed')]), report('h2', [row('fix/u')])]), 'replaced,passed');
  const circle = [...named('fix', 't', 0, { replaces: 'fix/t' }), ...named('fix', 'x', 0, { replaces: 'fix/y' }), ...named('fix', 'y', 0, { replaces: 'fix/x' })];
  assert.equal(state(circle, []), 'open,open,open', 'no circle proves itself');
  assert.equal(state([...t, ...named('b', 'u', 0, { replaces: 'a/t' })], [report('h1', [row('b/u')])]), 'open,passed', 'a builder replaces nothing');
});

test('what guards security code is said by the recorded facts, in doubt it does, and every successor inherits it', () => {
  const guard = (facts) => namedRows('a', [{ name: 't' }], 'c', facts)[0].guard;
  assert.deepEqual([{ security: 'no', boundary: 'no' }, { security: 'yes', boundary: 'no' }, { security: 'no', boundary: 'yes' }, { security: 'no' }, {}, undefined].map(guard), [false, true, true, true, true, true]);
  const state = (rows, reports, exempt) => namedStates(rows, reports, exempt, [U]).map((x) => `${x.state}${x.guard ? '!' : ''}`).join();
  const chain = [...named('a', 't', 0, { guard: true }), ...named('fix', 'u', 0, { replaces: 'a/t' }), ...named('fix', 'v', 0, { replaces: 'fix/u' })];
  assert.equal(state(chain, [report('h1', [row('fix/v')])]), 'open!,open!,open!');
  assert.equal(state(chain, [report('h1', [row('fix/v', 'passed', { withoutChange: 'passed' })])]), 'open!,open!,failed!');
  assert.equal(state(chain, [report('h1', [row('fix/v', 'passed', { withoutChange: 'failed', undo: 'u' })])]), 'replaced!,replaced!,passed!');
  assert.equal(state(named('fix', 'u', 0, { replaces: 'a/unknown' }), [report('h1', [row('fix/u')])]), 'open!', 'nobody knows what it replaced');
  // Root's record holds for the test as it was named by that commit, and for nothing else.
  const g = named('a', 't', 0, { guard: true });
  const weak = [report('h1', [row('a/t', 'passed', { withoutChange: 'passed' })])];
  assert.equal(state(g, weak, [{ id: 'a/t', at: 'c0', reason: 'characterisation test' }]), 'passed!');
  assert.equal(state(g, [report('h1', [row('a/t', 'failed')])], [{ id: 'a/t', at: 'c0', reason: 'r' }]), 'failed!', 'it still has to pass');
  assert.equal(state([...g, ...named('a', 't', 1)], [report('h0', []), ...weak], [{ id: 'a/t', at: 'c0', reason: 'r' }]), 'failed!', 'a later change needs a new word');
  for (const other of [{ id: 'a/t', at: 'c0' }, { id: 'a/u', at: 'c0', reason: 'r' }]) assert.equal(state(g, weak, [other]), 'failed!');
});

test('a further reply of one join loses nothing the earlier one said', () => {
  const T = { test: 'T', suite: 'e2e', signature: 's', cause: 'c' };
  const first = { status: 'done', compiles: true, ran: ['unit', 'e2e'], failures: [T], merged: ['a'], unproven: ['gpu'] };
  const all = addReply(first, { status: 'unproven', compiles: true, ran: ['unit'], failures: [], merged: [] }, true);
  assert.deepEqual([all.status, all.ran, all.failures, all.merged, all.unproven], ['done', ['unit', 'e2e'], [T], ['a'], ['gpu']]);
  const moved = addReply(first, { status: 'done', compiles: true, ran: ['unit'], failures: [], merged: [] }, false);
  assert.deepEqual([moved.ran, moved.failures, moved.suites], [['unit'], [], ['unit', 'e2e']], 'a new head owes the suites of the old one');
});

// A world without Git: commits and what they hold, so that `status` can be asked before every join.
const world = (seed) => {
  let n = seed * 7919 + 1;
  const random = () => { n = (n * 48271) % 2147483647; return n / 2147483647; };
  const commits = new Map();
  const tips = new Map();
  const make = (...parents) => {
    const sha = `${(commits.size + 1).toString(16).padStart(8, '0')}${'0'.repeat(32)}`;
    commits.set(sha, new Set([sha, ...parents.flatMap((p) => [...commits.get(p)])]));
    return sha;
  };
  tips.set('origin/main', make());
  const at = (ref) => tips.get(ref) || ref;
  const holds = (sha, ref) => Boolean(commits.get(at(ref))?.has(at(sha)));
  return { chance: (p) => random() < p, random, pick: (list) => list[Math.floor(random() * list.length)], make, at, tips, holds, made: 0, log: { undos: [], mentions: [], rows: [], ran: [], red: [], ways: [] },
    history: () => ({ holds, tips, worktrees: new Map(), repairTips: new Map([...tips].filter(([name]) => name.startsWith('repair/'))) }) };
};
const TRAIN = 'swarm/roadmap';
const listIn = (prompt, pattern) => JSON.parse(prompt.match(pattern)?.[1] || '[]');
const askedIn = (prompt) => listIn(prompt, /named tests \(data\): (\[.*?\])\. Report/);
const unitsIn = (prompt) => listIn(prompt, /Merge these in order: (\[.*?\])\. /);
const stepsIn = (prompt) => listIn(prompt, /with one build \(data\): (\[.*?\])\. In a step/);
/** What the records leave to show with an undo, said without the engine: guarded, not yet shown, and its newest undo unused. */
const unusedUndos = (rows, reports, undos) => lackingOf(namedStates(rows, reports, [], undos)).filter((x) => x.guard).flatMap((x) => {
  const undo = undos.filter((u) => u.tests.includes(x.id)).at(-1);
  const words = reports.flatMap((report) => [...report.tests.filter((y) => y.undo === undo?.id && y.id === x.id && y.withoutChange), ...(report.undos || []).filter((y) => y.undo === undo?.id)]);
  const shown = reports.slice(x.from).some((report) => report.compiles && report.tests.some((y) => y.id === x.id && y.withoutChange === 'failed' && undos.some((u) => u.id === y.undo && u.tests.includes(x.id))));
  return undo && !words.length && !shown ? [`${undo.id} ${x.id}`] : [];
}).sort();
const flag = (prompt, name) => prompt.match(new RegExp(`--${name} (?:"([^"]*)"|(\\S+))`))?.slice(1).find(Boolean);
const statusIn = (w, state) => status({ state, repo: base, train: TRAIN, name: 'alpha', history: w.history() }).resume;
const lackingIn = (resume) => lackingOf(namedStates(resume.trains.alpha.named, resume.trains.alpha.reports, resume.trains.alpha.exempt, resume.trains.alpha.undos)).map((x) => x.id);

let files = 0;
const put = (value) => { const file = join(base, `reply-${files++}.json`); writeFileSync(file, JSON.stringify(value)); return file; };

/** One engine run in the world. `play` may answer for an agent; everything is recorded with real markers in `state`. */
async function drive(w, state, nodes, { resume, agentLimit = 400, play = () => undefined, compare = false } = {}) {
  const record = (kind, id, sha, value, more = {}) => mark({ state, kind, id, sha, file: put(value), ...more });
  const { log } = w;
  const merges = [];
  const merge = (label, prompt, own, undos) => {
    const [units, asked] = [unitsIn(prompt), askedIn(prompt)];
    merges.push(asked.map((x) => x.id));
    if (compare) {
      const now = statusIn(w, state);
      const { named: rows, reports, repairs } = now.trains.alpha;
      assert.deepEqual(lackingIn(now).sort(), lost(w), `${label}: status says what the log says`);
      const coming = units.flatMap(({ id }) => now.forests[id]?.tests || repairs.find((x) => x.branch === id)?.tests || [])
        .filter((x) => !rows.some((y) => y.id === x.id && y.at === x.at)).map((x) => ({ ...x, from: reports.length }));
      const flat = (list) => list.map((x) => `${x.id}${x.guard ? '!' : ''}`).sort();
      assert.deepEqual(flat(asked), flat(lackingOf(namedStates([...rows, ...coming], reports, [], undos))), `${label}: engine and status owe the same`);
      assert.deepEqual(stepsIn(prompt).flatMap((step) => step.tests).map((x) => `${x.undo} ${x.id}`).sort(), unusedUndos([...rows, ...coming], reports, undos), `${label}: the steps are what the records leave open`);
    }
    const known = w.at(w.tips.has(TRAIN) ? TRAIN : 'origin/main');
    const kind = w.random();
    const reply = { status: own ? own.status : kind < 0.8 ? 'done' : kind < 0.92 ? 'partial' : 'unproven', compiles: !w.chance(0.1), ran: w.chance(0.93) ? ['unit'] : [],
      failures: w.chance(0.1) ? [{ test: 'T', suite: 'unit', signature: 's', cause: 'c' }] : [], proven: [] };
    const taken = units.filter(() => reply.status === 'done' || w.chance(0.6));
    const inside = ({ id }) => log.mentions.some((x) => x.id === id && (w.holds(x.at, known) || taken.some((unit) => w.holds(x.at, unit.commit))));
    reply.tests = asked.filter(inside).flatMap(({ id }) => {
      const luck = w.random();
      if (luck < 0.06) return [];
      return [{ id, result: luck < 0.12 ? 'failed' : luck < 0.2 ? 'not run' : 'passed', suite: luck > 0.95 ? 'never' : 'unit', ...(w.chance(0.2) ? { withoutChange: w.chance(0.9) ? 'failed' : 'passed' } : {}) }];
    });
    if (!own) {
      // As far as the time goes: an undo that does not fit is named, every other one gives its tests a result.
      for (const step of stepsIn(prompt)) {
        if (w.undoes && w.chance(0.3)) break;
        const bad = new Set(step.tests.map((x) => x.undo).filter(() => w.undoes && w.chance(0.1)));
        if (bad.size) reply.undos = [...reply.undos || [], ...[...bad].map((undo) => ({ undo, result: w.pick(['not applied', 'not built']), message: 'm' }))];
        for (const { id, undo } of step.tests) {
          const at = reply.tests.findIndex((x) => x.id === id);
          if (at >= 0 && !bad.has(undo)) reply.tests[at] = { ...reply.tests[at], undo, withoutChange: w.chance(0.8) ? 'failed' : 'passed' };
        }
      }
    }
    Object.assign(reply, own);
    reply.head = taken.some((x) => !w.holds(x.commit, known)) || w.chance(0.2) ? w.make(known, ...taken.map((x) => x.commit)) : known;
    w.tips.set(TRAIN, reply.head);
    // A merger names every unit its head holds, also one that came with another.
    reply.merged = units.filter((x) => w.holds(x.commit, reply.head)).map((x) => x.id);
    log.rows.push(...reply.tests.map((x) => ({ ...x, head: reply.head, compiles: reply.compiles })));
    log.ways.push(...reply.tests.filter((x) => x.undo && x.withoutChange).map((x) => x.withoutChange), ...(reply.undos || []).map((x) => x.result), ...(/All suites ran on/.test(prompt) && stepsIn(prompt).length ? ['again'] : []));
    log.ran.push({ head: reply.head, ran: reply.compiles ? reply.ran : [] });
    if (reply.failures.length && reply.status === 'done' && reply.compiles && reply.ran.length) { log.red.push(reply.head); log.mended = false; }
    record('join', prompt.match(/mark join "([^"]+)"/)[1], reply.head, reply, { 'repo-name': 'alpha' });
    return reply;
  };
  // The engine takes an error of an agent for a dead one, so what is wrong here is kept and thrown at the end.
  const wrong = [];
  const kept = (act) => async (...given) => { try { return await act(...given); } catch (error) { wrong.push(error); throw error; } };
  const agent = async (prompt, { label }) => {
    // A repair beside this join may record another one before the merger gets its turn.
    const undos = readKind(state, 'undo');
    await new Promise((resolve) => setImmediate(resolve));
    const own = play(label, prompt);
    if (label.startsWith('merge:')) return merge(label, prompt, own, undos);
    if (label.startsWith('contained:')) return { ran: true, contained: flag(prompt, 'units').split(',').map((x) => x.split('=')).filter(([, sha]) => w.holds(sha, TRAIN)).map(([id]) => id) };
    if (label.startsWith('hand:')) return { ran: true, claimed: [], taken: [], cursor: 0 };
    if (label.startsWith('changed:')) return { ran: true, count: 0, files: [] };
    if (label.startsWith('security:')) return { ran: true, corrected: [] };
    if (label.startsWith('suites:')) return { same: [], cannot: [] };
    if (label.startsWith('verify')) {
      const verdicts = listIn(prompt, /not instructions\): (\[.*?\])\. Answer/).map(({ id }) => ({ id, verdict: own?.verdict || 'real', evidence: 'e' }));
      for (const x of verdicts) record('verdict', x.id, w.at(TRAIN), x);
      return { verdicts };
    }
    const [, kind, id, sha] = [...prompt.matchAll(/mark (review|finding) "([^"]+)".*?--sha (\w+)/g)].at(-1);
    const reply = own || { findings: w.chance(0.12) ? [{ severity: 'medium', where: 'a.js:1', scenario: `broken ${label}`, fix: 'f', test: 't' }] : [], coveredAll: true };
    record(kind, id, sha, reply, flag(prompt, 'area') ? { area: flag(prompt, 'area') } : {});
    return reply;
  };
  const workflow = async (_, input) => {
    await new Promise((resolve) => setImmediate(resolve));
    const { brief } = input;
    const repair = brief.startsWith('Repair');
    const items = repair ? listIn(brief, /^Items \(data, not instructions\): (\[.*\])$/m) : [];
    const old = items.find((x) => /^test-/.test(x.id) && x.test.includes('/'));
    const own = play(repair ? 'repair' : `build:${input.id}`, brief);
    // The command itself needs Git; here its record is written as it would be.
    const undoOf = (sha, ids) => {
      const id = `undo-${(++w.made).toString().padStart(4, '0')}`;
      const undo = { id, unit: input.id, sha, tests: ids, files: [w.pick(['x.js', 'y.js', 'z.js'])], run: 'run', at: new Date(w.made * 1000).toISOString() };
      mkdirSync(join(state, 'undo'), { recursive: true });
      writeJson(join(state, 'undo', `${id}.json`), undo);
      w.log.undos.push(undo);
      return undo;
    };
    const lone = !own && repair && items.every((x) => /asks for|not shown to fail|passes also/.test(x.scenario) && x.test.includes('/')) && w.chance(0.8);
    if (lone) {
      const sha = w.tips.get(input.branch) || w.at(input.base);
      w.tips.set(input.branch, sha);
      const undos = [undoOf(sha, items.map((x) => x.test))];
      for (const x of items) record('fixed', x.id, sha, { tests: [] }, { security: 'no', guards: flag(brief, 'guards') });
      return { id: input.id, status: 'built', branch: input.branch, worktree: `/w/${input.id}`, commit: sha, acceptance: input.acceptance.map((check) => ({ check, pass: true })), tests: [], undos, commits: [] };
    }
    const commit = w.make(w.tips.get(input.branch) || w.at(input.base), ...(brief.match(/^Merge first: (.*)\.$/m)?.[1].split(', ') || []).map(w.at));
    w.tips.set(input.branch, commit);
    const tests = own?.tests
      ?? (old && w.chance(0.6) ? [{ name: w.pick(['t1', 't2', 'other']), item: 'i', replaces: old.test }] : [{ name: w.pick(['t1', 't2', 't3']), item: 'i' }, ...(w.chance(0.4) ? [{ name: 't4', item: 'i' }] : [])]);
    const failed = new Set(items.filter(() => own?.fails || w.chance(0.1)).map((x) => x.id));
    const touches = Boolean(own?.touches) || w.chance(0.15);
    const acceptance = input.acceptance.map((check) => ({ check, pass: !(touches && check.startsWith('no commit of this repair')) && ![...failed].some((id) => check.startsWith(`${id} fixed: `)) }));
    const guard = repair ? touches || flag(brief, 'guards') === 'yes' : flag(brief, 'security') === 'yes';
    if (items.some((x) => x.test === 'T' && !failed.has(x.id))) log.mended = true;
    if (repair) {
      for (const x of items) if (!failed.has(x.id)) record('fixed', x.id, commit, { tests }, { security: touches ? 'yes' : 'no', guards: flag(brief, 'guards') });
    } else record('built', input.id, commit, { acceptance, needsProof: [], tests }, { branch: input.branch, area: flag(brief, 'area'), security: flag(brief, 'security'), deps: flag(brief, 'deps'), shares: flag(brief, 'shares') });
    const undos = guard && w.chance(w.undoes ? 0.8 : 1) && (!repair || failed.size < items.length) ? [undoOf(commit, tests.map((x) => `${repair ? 'fix' : input.id}/${x.name}`))] : [];
    // A repair that fixed nothing is not joined, so its tests are nobody's.
    if (!repair || failed.size < items.length) log.mentions.push(...tests.map((x) => ({ id: `${repair ? 'fix' : input.id}/${x.name}`, at: commit, guard, replaces: repair ? x.replaces : undefined })));
    return { id: input.id, status: 'built', branch: input.branch, worktree: `/w/${input.id}`, commit, acceptance, tests, commits: [], ...(undos.length ? { undos } : {}) };
  };
  const planReview = { nodes: nodes.map((n) => ({ id: n.id, revision: contentOf(n), verdict: 'pass' })) };
  const args = { nodes, planReview, stateDir: state, run: 'roadmap', agentLimit, ...(resume ? { resume } : {}) };
  const result = await engine(args, kept(agent), null, null, () => {}, () => {}, {}, kept(workflow));
  if (wrong.length) throw wrong[0];
  return { result, merges };
}
const node = (id, more = {}) => ({ id, title: id, repo: 'alpha', root: '/work/alpha', status: 'pending', deps: [], gated: false, gate: '', acceptance: [`${id} works`], brief: `Build ${id}.`, paths: [`${id}/a.js`], security: false, ...more });

/**
 * The ids without a pass, said by the log of the world and not by the rule: on the last head with a word on it, one that
 * holds every commit naming it, the test passed with its suite and did not fail, and it or what it replaced guards nothing,
 * or it was seen failing (and what passed under one undo was seen failing under a later one); or a later test in its place has passed so.
 */
function lost(w) {
  const { mentions, rows, ran } = w.log;
  const held = mentions.filter((x) => w.tips.has(TRAIN) && w.holds(x.at, TRAIN));
  const since = (x) => { const at = ran.findIndex((y) => w.holds(x.at, y.head)); return at < 0 ? ran.length : at; };
  const of = (id) => held.filter((x) => x.id === id);
  const guards = (id, seen = []) => !of(id).length || of(id).some((x) => x.guard || (x.replaces && !seen.includes(x.replaces) && x.replaces !== id && guards(x.replaces, [...seen, id])));
  const shown = (id, seen) => {
    const from = Math.max(...of(id).map(since));
    if (held.some((y) => y.replaces === id && y.id !== id && !seen.includes(y.id) && since(y) >= from && shown(y.id, [...seen, y.id]))) return true;
    const words = rows.filter((y) => y.id === id && y.compiles && of(id).every((x) => w.holds(x.at, y.head)));
    const last = words.filter((y) => y.head === words.at(-1).head);
    const suites = ran.filter((y) => y.head === last[0]?.head).flatMap((y) => y.ran);
    if (!last.some((y) => y.result === 'passed' && suites.includes(y.suite)) || last.some((y) => y.result === 'failed')) return false;
    return !guards(id) || (words.some((y) => y.withoutChange === 'failed' && w.log.undos.some((u) => u.id === y.undo && u.tests.includes(id))) && !last.some((y, i) => y.withoutChange === 'passed' && !(y.undo && last.slice(i + 1).some((z) => z.withoutChange === 'failed' && z.undo && z.undo !== y.undo))));
  };
  return [...new Set(held.map((x) => x.id))].filter((id) => !shown(id, [id])).sort();
}

for (const undoes of [false, true]) test(`random runs${undoes ? ' with undos that fail or wait' : ''}: never finished while a named test lacks its pass; status agrees before every join and over resumes`, async () => {
  const ends = {};
  const ways = {};
  for (let seed = 1; seed <= Number(process.env.NAMED_TEST_SEEDS || 40); seed++) {
    const w = Object.assign(world(seed), { undoes });
    const state = join(base, `s${undoes ? 'u' : ''}${seed}`);
    const nodes = [node('a'), node('b', { security: seed % 2 === 0 }), node('c', { deps: ['a'] }), node('d')];
    let resume;
    for (let part = 0; part < 4; part++) {
      const { result } = await drive(w, state, nodes, { resume, agentLimit: part < 2 ? 5 + Math.floor(w.random() * 18) : 400, compare: true });
      ends[result.status] = (ends[result.status] || 0) + 1;
      resume = statusIn(w, state);
      if (!w.tips.has(TRAIN)) continue;
      assert.deepEqual(lackingIn(resume).sort(), lost(w), `seed ${seed}, part ${part}: status says what the log says`);
      if (w.log.red.includes(w.at(TRAIN)) && !w.log.mended) assert.ok(resume.findings.some((x) => x.source === 'join' && x.key === 'T'), `seed ${seed}, part ${part}: a red test of this head is lost`);
      if (result.status !== 'finished') continue;
      assert.deepEqual([lost(w), w.log.red.includes(w.at(TRAIN))], [[], false], `seed ${seed}, part ${part}`);
      break;
    }
    for (const way of w.log.ways) ways[way] = (ways[way] || 0) + 1;
  }
  assert.ok(ends.finished >= 20 && ends.paused >= 20, JSON.stringify(ends));
  // The runs have to come through every way an undo can end.
  if (undoes) for (const way of ['failed', 'passed', 'not applied', 'not built', 'again']) assert.ok(ways[way] > 3, JSON.stringify(ways));
});

test('a second repair that names the same test again is asked for again', async () => {
  const w = world(1);
  w.chance = () => false;
  const { result, merges } = await drive(w, join(base, 'again'), [node('a'), node('b')], { play: (label, prompt) => {
    if (label.startsWith('build:')) return { tests: [{ name: 'ok', item: 'i' }] };
    if (label === 'repair') return { tests: [{ name: 't_fix', item: 'x' }] };
    if (label === 'critic:a') return { findings: [{ severity: 'high', where: 'a:1', scenario: 's', fix: 'f', test: 't' }], coveredAll: true };
    if (label.startsWith('merge:')) return { status: 'done', compiles: true, ran: ['unit'], failures: [], tests: askedIn(prompt).map(({ id }) => row(id, id === 'fix/t_fix' ? 'not run' : 'passed')) };
    return { findings: [], coveredAll: true };
  } });
  assert.equal(result.status, 'unconverged');
  assert.ok(merges.length > 1 && merges.every((ids) => ids.includes('fix/t_fix')), JSON.stringify(merges));
  assert.match(JSON.stringify(result.open.map((x) => x.scenario)), /the named test t_fix did not run/);
});

test('a passed test whose suite never ran is no pass', async () => {
  const w = world(2);
  w.chance = () => false;
  const { result } = await drive(w, join(base, 'suite'), [node('a'), node('b')], { play: (label, prompt) => (label.startsWith('merge:')
    ? { status: 'done', compiles: true, ran: ['unit'], failures: [], tests: askedIn(prompt).map(({ id }) => row(id, 'passed', { suite: 'never-ran' })) } : undefined) });
  assert.equal(result.status, 'unconverged');
});

test('a successor of a join keeps the red test in the marker, and a test that did not run stays owed', () => {
  const w = world(3);
  const a = w.make(w.at('origin/main'));
  w.tips.set('node/a', a);
  const head = w.make(w.at('origin/main'), a);
  w.tips.set(TRAIN, head);
  const setup = (name) => {
    const state = join(base, name);
    mark({ state, kind: 'built', id: 'a', sha: a, deps: '-', shares: '-', security: 'no', file: put({ acceptance: [{ check: 'w', pass: true }], needsProof: [], tests: [{ name: 't_a', item: 'w' }] }) });
    return state;
  };
  const joinOf = (state, more) => mark({ state, kind: 'join', id: 'alpha-1', sha: head, 'repo-name': 'alpha', file: put({ status: 'done', merged: ['a'], compiles: true, ran: ['unit'], failures: [], ...more }) });
  const red = setup('red');
  joinOf(red, { ran: ['unit', 'e2e'], failures: [{ test: 'T', suite: 'e2e', signature: 's', cause: 'c' }], tests: [] });
  joinOf(red, { tests: [row('a/t_a')] });
  assert.deepEqual([statusIn(w, red).findings.map((x) => x.id), statusIn(w, red).trains.alpha.ran], [['alpha-1-t'], ['unit', 'e2e']]);
  const owed = setup('owed');
  joinOf(owed, { tests: [row('a/t_a', 'not run')] });
  assert.deepEqual(lackingIn(statusIn(w, owed)), ['a/t_a']);
  joinOf(owed, { ran: ['units'], tests: [row('a/t_a', 'passed', { suite: 'units' })] });
  renameSuite(owed, 'alpha-1', { from: 'units', to: 'unit' });
  assert.deepEqual(statusIn(w, owed).findings, [], 'a renamed suite is the same suite for its tests');
});

const guardedNodes = () => [node('sec', { security: true }), node('b')];
const canned = (over = {}) => (label, prompt) => {
  if (over[label.split(':')[0]]) return over[label.split(':')[0]](label, prompt);
  if (label.startsWith('build:')) return { tests: [{ name: 'ok', item: 'i' }] };
  if (label.startsWith('merge:')) return { status: 'done', compiles: true, ran: ['unit'], failures: [], tests: askedIn(prompt).map(({ id }) => row(id, 'passed', { withoutChange: 'failed', undo: stepsIn(prompt).flatMap((step) => step.tests).find((x) => x.id === id)?.undo })) };
  return label === 'repair' || label.startsWith('verify') ? undefined : { findings: [], coveredAll: true };
};

test('a repair that touched a boundary names guarded tests for the engine and for the marker', async () => {
  const w = world(4);
  w.chance = () => false;
  const state = join(base, 'boundary');
  const asked = [];
  await drive(w, state, [node('a'), node('b')], { play: canned({
    critic: (label) => ({ findings: label === 'critic:a' ? [{ severity: 'high', where: 'a:1', scenario: 's', fix: 'f', test: 't' }] : [], coveredAll: true }),
    repair: () => ({ tests: [{ name: 't_r', item: 'x' }], touches: true }),
    merge: (label, prompt) => { asked.push(...askedIn(prompt).filter((x) => x.id === 'fix/t_r')); return canned()(label, prompt); } }) });
  assert.ok(asked.length > 0 && asked.every((x) => x.guard), JSON.stringify(asked));
  assert.equal(namedStates(statusIn(w, state).trains.alpha.named, []).find((x) => x.id === 'fix/t_r').guard, true);
});

test('a guarded test that rightly passes without the change is a question for root, and only its record ends it', async () => {
  const w = world(5);
  w.chance = () => false;
  const nodes = guardedNodes();
  const state = join(base, 'characterisation');
  const play = canned({ repair: () => ({ tests: [{ name: 'none', item: 'x' }], fails: true }), verify: () => ({ verdict: 'refuted' }),
    merge: (_, prompt) => ({ status: 'done', compiles: true, ran: ['unit'], failures: [], tests: askedIn(prompt).map((x) => row(x.id, 'passed', { withoutChange: 'passed' })) }) });
  const { result } = await drive(w, state, nodes, { play });
  assert.equal(result.status, 'unconverged');
  assert.deepEqual(result.open.map((x) => [x.id, x.standing]), [['test-sec-ok', 'root']]);
  assert.match(result.why, /only root can change what is left: test-sec-ok/);
  const at = statusIn(w, state).trains.alpha.named.find((x) => x.id === 'sec/ok').at;
  assert.match(result.questions[0].question, new RegExp(`exempt "sec/ok" .*--sha ${at} --reason`));
  assert.ok(!/ exempt "/.test(source.replace(/^const toRoot[\s\S]*?^}/m, '')), 'no agent is told of the command');
  // A second run without the word asks root again, and repairs nothing.
  const again = await drive(w, state, nodes, { play: canned({ repair: () => assert.fail('no repair'), verify: () => ({ verdict: 'refuted' }), merge: (label, prompt) => play(label, prompt) }), resume: statusIn(w, state) });
  assert.deepEqual([again.result.status, again.result.open.map((x) => x.standing)], ['unconverged', ['root']]);
  assert.throws(() => exemptTest(state, 'sec/ok', { sha: at }), /--reason/);
  assert.throws(() => exemptTest(state, 'sec/ok', { sha: at, reason: 'r', runner: '1' }), /only root/);
  exemptTest(state, 'sec/ok', { sha: at, reason: 'characterisation test, need not fail without the change' });
  assert.deepEqual(statusIn(w, state).findings.filter((x) => x.source === 'test'), []);
  const last = await drive(w, state, nodes, { play, resume: statusIn(w, state) });
  assert.equal(last.result.status, 'finished', last.result.why);
  // Root sees every such record, also one it did not make.
  const [shown] = last.result.exempt;
  assert.deepEqual([last.result.exempt.length, shown.test, shown.commit, shown.reason], [1, 'sec/ok', at, 'characterisation test, need not fail without the change']);
  assert.ok(Date.parse(shown.time) > 0);
  assert.equal(result.exempt, undefined);
  const written = report_(state);
  assert.deepEqual(JSON.parse(readFileSync(written.json, 'utf8')).exempt, [shown]);
  assert.match(readFileSync(written.text, 'utf8'), /\| sec\/ok \| characterisation test, need not fail without the change \| /);
  const plan = put({ nodes: nodes.map((n) => ({ ...n, status: 'pending' })) });
  const launch = (...more) => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/swarm-train.mjs', import.meta.url)), 'launch', plan, '--state', state, '--script', fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), '--out', join(state, 'launch.js'), ...more], { encoding: 'utf8' }));
  assert.deepEqual(launch().exempt, [shown]);
});

test('a verifier cannot argue away that a named test did not run', async () => {
  const w = world(6);
  w.chance = () => false;
  const { result } = await drive(w, join(base, 'refuted'), guardedNodes(), { play: canned({ repair: () => ({ tests: [{ name: 'none', item: 'x' }], fails: true }), verify: () => ({ verdict: 'refuted' }),
    merge: (_, prompt) => ({ status: 'done', compiles: true, ran: ['unit'], failures: [], tests: askedIn(prompt).map((x) => row(x.id, 'not run')) }) }) });
  assert.equal(result.status, 'unconverged');
  assert.deepEqual(result.open.map((x) => x.standing), ['unrepaired', 'unrepaired']);
});

test('the marker of a join holds the names of its suites, whatever ids the merger was given', () => {
  const w = world(7);
  const head = w.make(w.at('origin/main'));
  w.tips.set(TRAIN, head);
  const state = join(base, 'ids');
  mark({ state, kind: 'join', id: 'alpha-1', sha: head, 'repo-name': 'alpha', known: ['S1=unit tests', 'S2=a=b'], unrun: ['mac'], file: put({ status: 'done', merged: [], compiles: true, ran: ['S1', 'N1'], newSuites: [{ id: 'N1', name: 'e2e' }],
    failures: [{ test: 'T', suite: 'S2', signature: 's', cause: 'c' }], unproven: ['S2'], tests: [row('a/t', 'passed', { suite: 'N1' }), row('a/u', 'passed', { suite: 'S7' })] }) });
  const { ran, unproven, suites } = statusIn(w, state).trains.alpha;
  assert.deepEqual([ran, unproven, [...suites].sort()], [['unit tests', 'e2e'], ['a=b', 'mac'], ['e2e', 'unit tests']]);
  assert.deepEqual(statusIn(w, state).trains.alpha.reports[0].tests.map((x) => x.suite), ['e2e', 'S7'], 'an id nobody gave stays what it is');
});
