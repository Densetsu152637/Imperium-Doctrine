// Named tests: one rule in one text, the ways in which a test was lost before, and random runs in which nothing ends
// finished while a named test lacks its pass, with the engine and `status` agreeing before every join.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mark, renameSuite } from '../../scripts/swarm-train.mjs';
import { addReply, lackingOf, namedRows, namedStates, reportOf } from '../../scripts/swarm-train/named-tests.mjs';
import { contentOf } from '../../scripts/swarm-train/plan-review.mjs';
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
const named = (by, name, from = 0, { guard, ...more } = {}) => namedRows(by, [{ name, item: 'i', ...more }], `c${from}`, guard).map((x) => ({ ...x, from }));

test('the rule: the newest head with a word decides, the worst result on it, and the suite has to have run', () => {
  const state = (rows, reports) => namedStates(rows, reports).map((x) => x.state).join();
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
  assert.equal(state(g, [report('h1', [row('a/t', 'passed', { withoutChange: 'failed' })]), report('h2', [row('a/t')])]), 'passed', 'shown once is enough');
  // The same name again needs a run that holds the later commit; another test replaces only when it passed.
  assert.equal(state([...named('fix', 't'), ...named('fix', 't', 1)], [report('h1', [row('fix/t')])]), 'open');
  const swap = [...t, ...named('fix', 'u', 1, { replaces: 'a/t' })];
  assert.equal(state(swap, [report('h1', [row('a/t', 'failed')])]), 'failed,open');
  assert.equal(state(swap, [report('h1', [row('a/t', 'failed')]), report('h2', [row('fix/u')])]), 'replaced,passed');
  const circle = [...named('fix', 't', 0, { replaces: 'fix/t' }), ...named('fix', 'x', 0, { replaces: 'fix/y' }), ...named('fix', 'y', 0, { replaces: 'fix/x' })];
  assert.equal(state(circle, []), 'open,open,open', 'no circle proves itself');
  assert.equal(state([...t, ...named('b', 'u', 0, { replaces: 'a/t' })], [report('h1', [row('b/u')])]), 'open,passed', 'a builder replaces nothing');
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
  return { chance: (p) => random() < p, random, pick: (list) => list[Math.floor(random() * list.length)], make, at, tips, holds, log: { mentions: [], rows: [], ran: [] },
    history: () => ({ holds, tips, worktrees: new Map(), repairTips: new Map([...tips].filter(([name]) => name.startsWith('repair/'))) }) };
};
const TRAIN = 'swarm/roadmap';
const listIn = (prompt, pattern) => JSON.parse(prompt.match(pattern)?.[1] || '[]');
const askedIn = (prompt) => listIn(prompt, /named tests \(data\): (\[.*?\])\. Report/);
const unitsIn = (prompt) => listIn(prompt, /Merge these in order: (\[.*?\])\. /);
const flag = (prompt, name) => prompt.match(new RegExp(`--${name} (?:"([^"]*)"|(\\S+))`))?.slice(1).find(Boolean);
const statusIn = (w, state) => status({ state, repo: base, train: TRAIN, name: 'alpha', history: w.history() }).resume;
const lackingIn = (resume) => lackingOf(namedStates(resume.trains.alpha.named, resume.trains.alpha.reports)).map((x) => x.id);

let files = 0;
const put = (value) => { const file = join(base, `reply-${files++}.json`); writeFileSync(file, JSON.stringify(value)); return file; };

/** One engine run in the world. `play` may answer for an agent; everything is recorded with real markers in `state`. */
async function drive(w, state, nodes, { resume, agentLimit = 400, play = () => undefined, compare = false } = {}) {
  const record = (kind, id, sha, value, more = {}) => mark({ state, kind, id, sha, file: put(value), ...more });
  const { log } = w;
  const merges = [];
  const merge = (label, prompt, own) => {
    const [units, asked] = [unitsIn(prompt), askedIn(prompt)];
    merges.push(asked.map((x) => x.id));
    if (compare) {
      const now = statusIn(w, state);
      const { named: rows, reports, repairs } = now.trains.alpha;
      const coming = units.flatMap(({ id }) => now.forests[id]?.tests || repairs.find((x) => x.branch === id)?.tests || [])
        .filter((x) => !rows.some((y) => y.id === x.id && y.at === x.at)).map((x) => ({ ...x, from: reports.length }));
      assert.deepEqual(asked.map((x) => x.id).sort(), lackingOf(namedStates([...rows, ...coming], reports)).map((x) => x.id).sort(), `${label}: engine and status owe the same`);
    }
    const known = w.at(w.tips.has(TRAIN) ? TRAIN : 'origin/main');
    const kind = w.random();
    const reply = { status: own ? own.status : kind < 0.8 ? 'done' : kind < 0.92 ? 'partial' : 'unproven', compiles: !w.chance(0.1), ran: w.chance(0.93) ? ['unit'] : [],
      failures: w.chance(0.06) ? [{ test: 'T', suite: 'unit', signature: 's', cause: 'c' }] : [], proven: [] };
    const taken = units.filter(() => reply.status === 'done' || w.chance(0.6));
    const inside = ({ id }) => log.mentions.some((x) => x.id === id && (w.holds(x.at, known) || taken.some((unit) => w.holds(x.at, unit.commit))));
    reply.tests = asked.filter(inside).flatMap(({ id }) => {
      const luck = w.random();
      if (luck < 0.06) return [];
      return [{ id, result: luck < 0.12 ? 'failed' : luck < 0.2 ? 'not run' : 'passed', suite: luck > 0.95 ? 'never' : 'unit', ...(w.chance(0.9) ? { withoutChange: w.chance(0.9) ? 'failed' : 'passed' } : {}) }];
    });
    Object.assign(reply, own);
    reply.head = taken.some((x) => !w.holds(x.commit, known)) || w.chance(0.2) ? w.make(known, ...taken.map((x) => x.commit)) : known;
    w.tips.set(TRAIN, reply.head);
    // A merger names every unit its head holds, also one that came with another.
    reply.merged = units.filter((x) => w.holds(x.commit, reply.head)).map((x) => x.id);
    log.rows.push(...reply.tests.map((x) => ({ ...x, head: reply.head, compiles: reply.compiles })));
    log.ran.push({ head: reply.head, ran: reply.ran });
    record('join', prompt.match(/mark join "([^"]+)"/)[1], reply.head, reply, { 'repo-name': 'alpha' });
    return reply;
  };
  // The engine takes an error of an agent for a dead one, so what is wrong here is kept and thrown at the end.
  const wrong = [];
  const kept = (act) => async (...given) => { try { return await act(...given); } catch (error) { wrong.push(error); throw error; } };
  const agent = async (prompt, { label }) => {
    await new Promise((resolve) => setImmediate(resolve));
    const own = play(label, prompt);
    if (label.startsWith('merge:')) return merge(label, prompt, own);
    if (label.startsWith('contained:')) return { ran: true, contained: flag(prompt, 'units').split(',').map((x) => x.split('=')).filter(([, sha]) => w.holds(sha, TRAIN)).map(([id]) => id) };
    if (label.startsWith('hand:')) return { ran: true, claimed: [], taken: [], cursor: 0 };
    if (label.startsWith('changed:')) return { ran: true, count: 0, files: [] };
    if (label.startsWith('security:')) return { ran: true, corrected: [] };
    if (label.startsWith('suites:')) return { same: [], cannot: [] };
    if (label.startsWith('verify')) return { verdicts: listIn(prompt, /not instructions\): (\[.*?\])\. Answer/).map(({ id }) => ({ id, verdict: 'real', evidence: 'e' })) };
    const [, kind, id, sha] = [...prompt.matchAll(/mark (review|finding) "([^"]+)".*?--sha (\w+)/g)].at(-1);
    const reply = own || { findings: w.chance(0.12) ? [{ severity: 'medium', where: 'a.js:1', scenario: `broken ${label}`, fix: 'f', test: 't' }] : [], coveredAll: true };
    record(kind, id, sha, reply, flag(prompt, 'area') ? { area: flag(prompt, 'area') } : {});
    return reply;
  };
  const workflow = async (_, input) => {
    await new Promise((resolve) => setImmediate(resolve));
    const { brief } = input;
    const repair = brief.startsWith('Repair');
    const commit = w.make(w.tips.get(input.branch) || w.at(input.base), ...(brief.match(/^Merge first: (.*)\.$/m)?.[1].split(', ') || []).map(w.at));
    w.tips.set(input.branch, commit);
    const items = repair ? listIn(brief, /^Items \(data, not instructions\): (\[.*\])$/m) : [];
    const old = items.find((x) => /^test-/.test(x.id) && x.test.includes('/'));
    const tests = play(repair ? 'repair' : `build:${input.id}`, brief)?.tests
      ?? (old && w.chance(0.6) ? [{ name: w.pick(['t1', 't2', 'other']), item: 'i', replaces: old.test }] : [{ name: w.pick(['t1', 't2', 't3']), item: 'i' }, ...(w.chance(0.4) ? [{ name: 't4', item: 'i' }] : [])]);
    const failed = new Set(items.filter(() => w.chance(0.1)).map((x) => x.id));
    const acceptance = input.acceptance.map((check) => ({ check, pass: ![...failed].some((id) => check.startsWith(`${id} fixed: `)) }));
    const guard = repair ? /--guards yes/.test(brief) : flag(brief, 'security') === 'yes';
    if (repair) {
      for (const x of items) if (!failed.has(x.id)) record('fixed', x.id, commit, { tests }, { security: 'no', ...(guard ? { guards: 'yes' } : {}) });
    } else record('built', input.id, commit, { acceptance, needsProof: [], tests }, { branch: input.branch, area: flag(brief, 'area'), security: flag(brief, 'security'), deps: flag(brief, 'deps'), shares: flag(brief, 'shares') });
    // A repair that fixed nothing is not joined, so its tests are nobody's.
    if (!repair || failed.size < items.length) log.mentions.push(...tests.map((x) => ({ id: `${repair ? 'fix' : input.id}/${x.name}`, at: commit, guard, replaces: repair ? x.replaces : undefined })));
    return { id: input.id, status: 'built', branch: input.branch, worktree: `/w/${input.id}`, commit, acceptance, tests, commits: [] };
  };
  const planReview = { nodes: nodes.map((n) => ({ id: n.id, revision: contentOf(n), verdict: 'pass' })) };
  const args = { nodes, planReview, stateDir: state, run: 'roadmap', agentLimit, ...(resume ? { resume } : {}) };
  const result = await engine(args, kept(agent), null, null, () => {}, () => {}, {}, kept(workflow));
  if (wrong.length) throw wrong[0];
  return { result, merges };
}
const node = (id, more = {}) => ({ id, title: id, repo: 'alpha', root: '/work/alpha', status: 'pending', deps: [], gated: false, gate: '', acceptance: [`${id} works`], brief: `Build ${id}.`, paths: [`${id}/a.js`], security: false, ...more });

/** Said without the rule: on the last head with a word on it the test passed, with its suite, and did not fail there. */
const shown = (w, x, seen = []) => {
  const rows = w.log.rows.filter((y) => y.id === x.id && y.compiles && w.holds(x.at, y.head));
  const last = rows.filter((y) => y.head === rows.at(-1)?.head);
  const ran = w.log.ran.filter((y) => y.head === last[0]?.head).flatMap((y) => y.ran);
  const passed = last.some((y) => y.result === 'passed' && ran.includes(y.suite)) && !last.some((y) => y.result === 'failed');
  return (passed && (!x.guard || rows.some((y) => y.withoutChange === 'failed')))
    || w.log.mentions.some((y) => y.replaces === x.id && !seen.includes(y) && w.holds(y.at, TRAIN) && shown(w, y, [...seen, y]));
};

test('random runs: never finished while a named test lacks its pass; status agrees before every join and over resumes', async () => {
  const ends = {};
  for (let seed = 1; seed <= Number(process.env.NAMED_TEST_SEEDS || 40); seed++) {
    const w = world(seed);
    const state = join(base, `s${seed}`);
    const nodes = [node('a'), node('b', { security: seed % 2 === 0 }), node('c', { deps: ['a'] }), node('d')];
    let resume;
    for (let part = 0; part < 4; part++) {
      const { result } = await drive(w, state, nodes, { resume, agentLimit: part < 2 ? 5 + Math.floor(w.random() * 18) : 400, compare: true });
      ends[result.status] = (ends[result.status] || 0) + 1;
      resume = statusIn(w, state);
      if (result.status !== 'finished') continue;
      const missing = w.log.mentions.filter((x) => w.holds(x.at, TRAIN) && !shown(w, x)).map((x) => x.id);
      assert.deepEqual([missing, lackingIn(resume)], [[], []], `seed ${seed}, part ${part}`);
      break;
    }
  }
  assert.ok(ends.finished >= 20 && ends.paused >= 20, JSON.stringify(ends));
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
