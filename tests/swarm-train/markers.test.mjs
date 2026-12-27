// swarm-train.mjs in a temporary repository: valid, stale and damaged markers, merged as Git says it, claims, shared
// build folders, the plan reader, worktree removal and the run record.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mark, nextJoin, status } from '../../scripts/swarm-train.mjs';
import { statusOfAll } from '../../scripts/swarm-train/status.mjs';
import { clean, releaseClaims, releaseTargets, take, takeTarget } from '../../scripts/swarm-train/hand-out.mjs';
import { demandOf, hooksOf, planNodes } from '../../scripts/swarm-train/plan-nodes.mjs';
import { admit, closeReview, contentOf, launchScript, loadPlan, recordReview, reviewsOf, waiveReview } from '../../scripts/swarm-train/plan-review.mjs';
import { report } from '../../scripts/swarm-train/report.mjs';

const base = mkdtempSync(join(tmpdir(), 'swarm-train-'));
after(() => rmSync(base, { recursive: true, force: true }));
const repo = join(base, 'repo');
const state = join(base, 'state');
const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const commit = (file) => {
  writeFileSync(join(repo, file), file);
  git('add', file);
  git('commit', '-qm', file);
  return git('rev-parse', 'HEAD');
};
mkdirSync(repo);
git('init', '-q', '-b', 'main');
commit('base');
git('checkout', '-qb', 'node/a');
const a = commit('a');
git('checkout', '-qb', 'node/b', 'main');
const b = commit('b');
git('checkout', '-qb', 'swarm/x', 'main');
git('merge', '-q', '--no-ff', '-m', 'join a', 'node/a');
const head = git('rev-parse', 'HEAD');
const reply = (name, value) => {
  const file = join(base, `${name}.json`);
  writeFileSync(file, JSON.stringify(value));
  return file;
};

const finding = { severity: 'high', where: 'a:1', scenario: 'breaks', fix: 'f', test: 't' };
const tool = fileURLToPath(new URL('../../scripts/swarm-train.mjs', import.meta.url));

test('status proves markers against Git and prints the resume argument', () => {
  mark({ state, kind: 'built', id: 'a', sha: a, mode: 'zerg' });
  mark({ state, kind: 'built', id: 'b', sha: b });
  mark({ state, kind: 'built', id: 'gone', sha: 'deadbeef' });
  mark({ state, kind: 'review', id: 'a', sha: a, file: reply('ra', { findings: [finding, { ...finding, scenario: 'second' }, { ...finding, scenario: '' }], coveredAll: true }) });
  mark({ state, kind: 'review', id: 'b', sha: b, file: reply('rb', { findings: [], coveredAll: false }) });
  mark({ state, kind: 'fixed', id: `critic-a-${a.slice(0, 7)}-1`, sha: head });
  mark({ state, kind: 'join', id: 'alpha-1', sha: head, file: reply('j', { status: 'done', merged: ['a'], compiles: true, ran: ['unit'], failures: [{ test: 'T', signature: 'boom', cause: 'c', forests: ['a'] }] }) });
  mark({ state, kind: 'finding', id: 'audit-alpha-src-1', sha: head, area: 'src', file: reply('au', { findings: [finding], coveredAll: true }) });
  mark({ state, kind: 'verdict', id: 'audit-alpha-src-1-1', sha: head, file: reply('v', { verdict: 'refuted' }) });
  writeFileSync(join(state, 'built', 'torn.json'), '{"id":');
  writeFileSync(join(state, 'progress.jsonl'), '{}\n');

  const found = status({ state, repo, train: 'swarm/x', name: 'alpha' });
  assert.equal(found.resume.mode, 'zerg');
  assert.deepEqual(Object.keys(found.resume.forests).sort(), ['a', 'b']);
  assert.equal(found.resume.forests.a.merged, true);
  assert.equal(found.resume.forests.a.reviewed, true);
  assert.equal(found.resume.forests.b.merged, false);
  assert.equal(found.resume.forests.b.reviewed, false, 'a partial review is read again');
  assert.deepEqual(found.resume.findings.map((x) => x.id), [`critic-a-${a.slice(0, 7)}-2`, 'alpha-1-t'], 'fixed and refuted ones are closed, a red test stays');
  const { audits, joins, compiles } = found.resume.trains.alpha;
  assert.deepEqual({ audits, joins, compiles, head: found.resume.trains.alpha.head }, { audits: { src: head }, joins: 1, compiles: true, head });
  assert.deepEqual(found.damaged, ['built/torn.json']);
  assert.deepEqual(found.stale, ['built/gone.json']);
  assert.ok(found.progressAgeSeconds >= 0);
});

test('a joined state that no test run recorded does not count as merged', () => {
  const early = join(base, 'early');
  mark({ state: early, kind: 'built', id: 'a', sha: a });
  const found = status({ state: early, repo, train: 'swarm/x', name: 'alpha' });
  assert.equal(found.resume.forests.a.merged, false);
  assert.equal(found.resume.trains.alpha.head, '');
});

test('a finished repair that no join holds yet comes back with the resume', () => {
  const own = join(base, 'repairs');
  git('checkout', '-qb', 'repair/swarm-x-1', 'swarm/x');
  const sha = commit('repair');
  git('checkout', '-q', 'swarm/x');
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head });
  mark({ state: own, kind: 'fixed', id: 'critic-a-1', sha });
  const { trains, repairs } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume;
  assert.deepEqual(trains.alpha.repairs, [{ branch: 'repair/swarm-x-1', commit: sha, ids: ['critic-a-1'] }]);
  assert.equal(repairs, 1);
});

test('mark refuses an unknown kind, a missing commit and a relative state folder', () => {
  assert.throws(() => mark({ state, kind: 'x', id: 'a', sha: a }), /unknown kind/);
  assert.throws(() => mark({ state, kind: 'built', id: 'a', sha: '<head sha>' }), /--sha/);
  assert.throws(() => mark({ state: 'rel', kind: 'built', id: 'a', sha: a }), /absolute/);
});

test('the default state folder lies in the Git common folder, outside every working tree', () => {
  const found = execFileSync(process.execPath, [tool, 'dir', '--state-of', repo, '--run', 'My Plan'], { encoding: 'utf8' }).trim();
  assert.equal(found, join(repo, '.git', 'doctrine-swarm', 'my-plan'));
  assert.equal(git('status', '--porcelain'), '');
});

test('take claims once, tells the news of other runs, and stops at the disk limits', () => {
  const own = join(base, 'claims');
  assert.deepEqual(take(own, { runner: 1, want: 'a,b,c', count: 2 }).claimed.map((x) => x.id), ['a', 'b']);
  const other = take(own, { runner: 2, want: 'a,b,c', count: 9 });
  assert.deepEqual([other.taken, other.claimed.map((x) => x.id)], [['a', 'b'], ['c']]);
  assert.deepEqual(take(own, { runner: 1, want: 'a', count: 1 }).claimed.map((x) => x.id), ['a'], 'its own claim again after an interruption');
  mark({ state: own, kind: 'built', id: 'c', sha: a, branch: 'node/c', runner: 2 });
  mark({ state: own, kind: 'review', id: 'c', sha: a, runner: 2, file: reply('rc', { findings: [finding], coveredAll: true }) });
  const news = take(own, { runner: 1, since: 0 });
  assert.deepEqual(news.built.map((x) => [x.id, x.branch]), [['c', 'node/c']]);
  assert.equal(news.reviews[0].findings.length, 1);
  assert.equal(take(own, { runner: 1, since: news.cursor }).built.length, 0, 'news is told once');
  assert.match(take(own, { runner: 1, want: 'd', count: 1, 'min-free': 1e9 }).low, /GB free/);
  mark({ state: own, kind: 'started', id: 'a', sha: a, branch: 'node/a', worktree: repo });
  const full = take(own, { runner: 1, want: 'd', count: 1, 'max-worktrees': 1 });
  assert.deepEqual([full.claimed, full.low], [[], '1 worktrees, the limit']);
});

test('the plan tool hands out what it can; the marker decides only above an unmerged parent', () => {
  const own = join(base, 'planned');
  const fake = join(base, 'plan-tool.mjs');
  const asked = join(base, 'asked.txt');
  writeFileSync(fake, `import { appendFileSync } from 'node:fs';
const id = process.argv[process.argv.indexOf('--only') + 1];
appendFileSync(${JSON.stringify(asked)}, process.argv.slice(5).join(' ') + '\\n');
const codes = { above: 'dependency', busy: 'running', gate: 'gate', shared: 'file-limit' };
if (id === 'broken') { console.error('no such command'); process.exit(2); }
console.log(JSON.stringify(codes[id] ? { claimed: [], waiting: [{ id, code: codes[id], why: 'because of ' + codes[id] }] } : { claimed: [{ id, branch: 'node/' + id, worktree: '/w/' + id }], waiting: [] }));`);
  const options = { runner: 1, count: 9, 'plan-tool': fake, plan: '/p', checkout: repo, into: '/w' };
  const found = take(own, { ...options, want: 'free,above,busy,gate,shared' });
  assert.deepEqual(found.claimed, [{ id: 'free', branch: 'node/free', worktree: '/w/free' }, { id: 'above' }]);
  assert.deepEqual(found.taken, ['busy']);
  assert.deepEqual(found.ended, [{ id: 'gate', state: 'blocked', because: 'because of gate' }], 'a file limit is asked again later');
  assert.deepEqual(take(own, { ...options, want: 'free' }).claimed[0].worktree, '/w/free', 'after an interruption without asking again');
  assert.equal(readFileSync(asked, 'utf8').match(/--only free/g).length, 1);
  const failed = take(own, { ...options, want: 'next1,broken,next2' });
  assert.deepEqual(failed.claimed.map((x) => x.id), ['next1']);
  assert.match(failed.low, /did not hand out broken.*leave planTool out/);
  take(own, { ...options, ended: 'free=failed' });
  assert.match(readFileSync(asked, 'utf8'), /requeue free --note swarm train: failed/);
});

test('one build folder never has two holders; a built mark gives it back', () => {
  const own = join(base, 'targets');
  const dir = [join(base, 't1'), join(base, 't2')];
  assert.equal(takeTarget(own, { holder: 'a', dir }).folder, dir[0]);
  assert.equal(takeTarget(own, { holder: 'b', dir }).folder, dir[1]);
  assert.equal(takeTarget(own, { holder: 'c', dir }).folder, '');
  assert.equal(takeTarget(own, { holder: 'a', dir }).folder, dir[0]);
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  assert.equal(takeTarget(own, { holder: 'c', dir }).folder, dir[0]);
  releaseTargets(own, 'b');
  assert.equal(takeTarget(own, { holder: 'd', dir, 'min-free': 1e9 }).folder, '');
});

test('clean removes only worktrees this run made whose forest is in the train', () => {
  const own = join(base, 'cleaning');
  const place = (name, branch) => { const path = join(base, name); git('worktree', 'add', '-q', path, branch); return path; };
  const merged = place('wt-a', 'node/a');
  const open = place('wt-b', 'node/b');
  git('branch', 'foreign', 'node/a');
  const foreign = place('wt-foreign', 'foreign');
  mark({ state: own, kind: 'started', id: 'a', sha: a, branch: 'node/a', worktree: merged });
  mark({ state: own, kind: 'started', id: 'b', sha: b, branch: 'node/b', worktree: open });
  clean(own, { repo, train: 'swarm/x', head });
  assert.deepEqual([merged, open, foreign].map((path) => existsSync(path)), [false, true, true]);
  assert.equal(git('rev-parse', 'node/a'), a, 'the branch stays');
});

test('next-join gives root each joined state once and says when an audit is still owed', () => {
  const own = join(base, 'joins');
  assert.equal(nextJoin(own, {}), null);
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: a, file: reply('j1', { status: 'done', ran: ['unit'], compiles: true, failures: [] }) });
  mark({ state: own, kind: 'join', id: 'alpha-2', sha: b, 'security-pending': 'yes' });
  assert.deepEqual(nextJoin(own, {}), { number: 1, sha: a, compiles: true, failures: 0, tested: true, securityPending: false });
  assert.equal(nextJoin(own, { after: 1 }).securityPending, true);
  assert.equal(nextJoin(own, { after: 2 }), null);
});

test('the plan reader takes security from its field, foundation from a note, and decisions as gates', () => {
  const folder = join(base, 'plan');
  mkdirSync(join(folder, 'nodes'), { recursive: true });
  writeFileSync(join(folder, 'plan.json'), JSON.stringify({ schema: 3, gates: [] }));
  const write = (id, extra) => writeFileSync(join(folder, 'nodes', `${id}.json`), JSON.stringify({ id, title: id, kind: 'pr', status: 'pending', repos: ['o/r'], depends: [], paths: [], acceptance: [{ text: 'works', done: false }], notes: '', ...extra }));
  write('a', { security: true, notes: 'First.\nfoundation: true\n' });
  write('b', { notes: 'This is no foundation: true story. security: false' });
  write('c', { security: false, status: 'blocked', blockedReason: 'unsafe code' });
  write('d', { security: false, kind: 'decision' });
  write('e', { status: 'done' });
  const { nodes, unflagged } = planNodes(folder);
  const [first, second, third, fourth] = nodes;
  assert.deepEqual([first.security, first.foundation, first.acceptance, first.repo], [true, true, ['works'], 'o/r']);
  assert.deepEqual([second.security, second.foundation], [undefined, false], 'a note never sets security');
  assert.deepEqual([third.gated, third.gate, fourth.gated], [true, 'unsafe code', true]);
  assert.deepEqual(unflagged, ['b'], 'done nodes need no mark');
});

test('the record names times, findings and how many were real, red causes per join and remote runs', () => {
  const own = join(base, 'record');
  mark({ state: own, kind: 'started', id: 'a', sha: a });
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  mark({ state: own, kind: 'reading', id: 'a', sha: a });
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('rr', { findings: [finding, finding, finding] }) });
  mark({ state: own, kind: 'fixed', id: `critic-a-${a.slice(0, 7)}-1`, sha: a });
  mark({ state: own, kind: 'verdict', id: `critic-a-${a.slice(0, 7)}-2`, sha: a, file: reply('rv', { verdict: 'refuted' }) });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('rj', { status: 'done', merged: ['a'], ran: ['unit'], failures: [1, 2].map((n) => ({ test: `T${n}`, signature: 's', cause: 'one cause' })) }) });
  mark({ state: own, kind: 'remote', id: 'alpha-1', sha: head });
  const value = report(own);
  const [{ start, end, critic }] = value.forests;
  assert.ok(start && end && critic.start && critic.end);
  assert.deepEqual([critic.findings, critic.real, critic.refuted, critic.undecided], [3, 1, 1, 1]);
  assert.deepEqual(value.joins[0].causes, { 'one cause': 2 });
  assert.equal(value.remoteRuns, 1);
  assert.match(readFileSync(value.text, 'utf8'), /1 forests, 1 joins, 1 remote runs\. Findings: 3, real 1/);
});

test('the record uses the words of the plan tool, and a review of an older commit counts as none', () => {
  const own = join(base, 'words');
  for (const [id, sha] of [['a', a], ['b', b]]) mark({ state: own, kind: 'built', id, sha, security: id === 'b' ? 'yes' : 'no' });
  mark({ state: own, kind: 'started', id: 'c', sha: a });
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('wa', { findings: [], coveredAll: true }) });
  mark({ state: own, kind: 'review', id: 'b', sha: a, file: reply('wb', { findings: [], coveredAll: true }) });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('wj', { status: 'done', merged: ['a'], ran: ['unit'], failures: [] }) });
  const rows = report(own).forests.map(({ id, state: word, marks }) => [id, word, marks.critic, marks.tests, marks.security]);
  assert.deepEqual(rows.sort(), [['a', 'merged', 'clean', 'green', 'not needed'], ['b', 'built', 'none', 'none', 'open'], ['c', 'building', 'none', 'none', 'open']]);
});

const planNode = (id, extra = {}) => ({ id, title: id, repo: 'o/r', status: 'pending', deps: [], gated: false, gate: '', acceptance: [`${id} works`], brief: id, paths: [`${id}.js`], security: false, ...extra });
const savePlan = (name, nodes) => reply(name, { nodes });

test('plan review: parts, a verdict for the present content only, a defect, a correction and the admission', () => {
  const own = join(base, 'review');
  const nodes = [planNode('a1', { forest: 'A' }), planNode('a2', { forest: 'A', deps: ['a1'] }), planNode('b', { deps: ['a2'] }), planNode('c'), planNode('d', { gated: true })];
  const plan = savePlan('plan-1', nodes);
  const closed = closeReview(own, plan, { max: 2 });
  assert.deepEqual(closed.parts.map((part) => part.nodes.map((n) => n.id)), [['a1', 'a2'], ['b', 'c']], 'a forest is never cut, a gated node waits');
  assert.deepEqual(closed.parts[0].neighbours.map((n) => n.id), ['b']);
  assert.deepEqual(closed.cross.nodes.map((n) => n.id), ['a2', 'b'], 'the cross critic judges the edges');
  assert.match(readFileSync(/file (.*?)\. Read/.exec(closed.parts[0].brief)[1], 'utf8'), /half of what the title.*a2 works/s);
  const verdicts = (part, bad) => part.nodes.map((n) => ({ id: n.id, demand: n.demand, verdict: n.id === bad ? 'findings' : 'pass', findings: n.id === bad ? ['no check for the other half'] : [] }));
  const records = (more = {}) => [...closed.parts.map((part) => ({ batch: closed.batch, kind: 'part', part: part.part, verdicts: verdicts(part, 'c'), fixes: ['add-check c "other half"'], ...more })), { batch: closed.batch, kind: 'cross', part: 0, verdicts: verdicts(closed.cross), fixes: [] }];
  assert.deepEqual(recordReview(own, reply('part-only', { records: records().slice(0, 1) })).passed, ['a1'], 'a2 still needs the cross reading');
  assert.throws(() => recordReview(own, reply('agent-waives', { records: [{ batch: closed.batch, kind: 'part', part: 1, verdicts: [{ ...verdicts(closed.parts[0])[0], verdict: 'waived' }] }] })), /never waived/);
  const told = recordReview(own, reply('all', { result: { records: records() } }));
  assert.deepEqual(told.passed.sort(), ['a1', 'a2', 'b']);
  assert.deepEqual(told.defects, [{ forest: 'c', node: 'c', findings: ['no check for the other half'], fixes: ['add-check c "other half"'] }]);
  assert.deepEqual(recordReview(own, reply('old', { records: records({ batch: 'older' }) })).stale, ['a1', 'a2', 'b', 'c'], 'an older batch proves nothing');

  // Root corrects c; only c goes to a critic again, and only then may it join.
  const mended = savePlan('plan-2', nodes.map((n) => (n.id === 'c' ? { ...n, acceptance: ['c works', 'the other half'] } : n)));
  assert.match(admit(own, mended, { forests: 'c,b' }).refused[0].why, /present content of c/);
  const again = closeReview(own, mended);
  assert.deepEqual([again.parts.length, again.parts[0].nodes.map((n) => [n.id, n.round]), again.cross], [1, [['c', 2]], null]);
  recordReview(own, reply('again', { records: [{ batch: again.batch, kind: 'part', part: 1, verdicts: verdicts(again.parts[0]), fixes: [] }] }));
  assert.deepEqual(admit(own, mended, { forests: 'c' }).admitted, ['c']);
  const news = take(own, { runner: 1, since: 0 }).admitted.find((entry) => entry.id === 'c');
  assert.deepEqual([news.nodes[0].acceptance.length, news.reviews[0].revision], [2, contentOf(news.nodes[0])]);
  savePlan('plan-2', nodes);
  assert.ok(!take(own, { runner: 1, since: 0 }).admitted.some((entry) => entry.id === 'c'), 'a plan changed since is not admitted');
});

test('a waiver holds for one node as it is, and only with words and a reason', () => {
  const own = join(base, 'waive');
  const plan = savePlan('plan-3', [planNode('a')]);
  assert.throws(() => waiveReview(own, plan, 'a', { words: 'do it' }), /--reason/);
  waiveReview(own, plan, 'a', { words: 'build a as it is', reason: 'a trial' });
  const [entry] = reviewsOf(own, loadPlan(plan));
  assert.deepEqual([entry.verdict, entry.words, entry.reason], ['waived', 'build a as it is', 'a trial']);
  assert.equal(closeReview(own, plan).batch, null);
  assert.equal(closeReview(own, savePlan('plan-3', [planNode('a', { title: 'other' })])).parts.length, 1);
});

test('review records of the plan are read from there, each for the demand it speaks of', () => {
  const folder = join(base, 'kept');
  mkdirSync(join(folder, 'nodes'), { recursive: true });
  const stored = (id, extra = {}) => ({ id, title: ` ${id}  works `, kind: 'pr', status: 'pending', repos: ['o/r'], depends: ['y', 'x'], paths: [], security: false, acceptance: [{ text: 'works', done: false }], notes: '', ...extra });
  const nodes = ['a', 'b', 'c', 'd', 'e'].map((id) => stored(id));
  for (const n of nodes) writeFileSync(join(folder, 'nodes', `${n.id}.json`), JSON.stringify(n));
  // A value computed by the plan tool itself.
  assert.equal(demandOf(nodes[0]), '38aac5cd6de21e24');
  const record = (n, extra) => ({ demand: demandOf(n), needs: [], verdict: 'pass', by: 'root', ...extra });
  writeFileSync(join(folder, 'plan.json'), JSON.stringify({ schema: 3, reviews: { a: record(nodes[0]), b: record(nodes[1], { demand: '0'.repeat(16) }), c: record(nodes[2], { needs: ['cross'], verdict: 'waiting' }), d: record(nodes[3], { verdict: 'waived', note: 'the owner: go' }) } }));
  const plan = loadPlan(folder);
  assert.deepEqual(plan.records.map((entry) => [entry.id, entry.verdict, entry.revision === contentOf(plan.nodes.find((n) => n.id === entry.id))]), [['a', 'pass', true], ['b', 'pass', false], ['d', 'waived', true]]);
  assert.equal(plan.records[2].words, 'the owner: go');
  assert.throws(() => closeReview(join(base, 'kept-state'), folder), /keeps its reviews itself/);
});

test('a join that ran no suite, was refused a lease or handed over leaves its head untested', () => {
  for (const [name, value] of [['unproven', { status: 'unproven', ran: [] }], ['partial', { status: 'partial', ran: [] }], ['empty', { status: 'done', compiles: true, ran: [] }]]) {
    const own = join(base, `untested-${name}`);
    mark({ state: own, kind: 'built', id: 'a', sha: a });
    mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply(name, { merged: ['a'], failures: [], ...value }) });
    const { trains, forests } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume;
    assert.deepEqual([trains.alpha.head, trains.alpha.tested, forests.a.merged], [head, false, true]);
  }
});

test('the mergers of one join add up, and what a join said comes back with the resume', () => {
  const own = join(base, 'adds-up');
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: a, file: reply('m1', { status: 'partial', merged: ['a'], calls: ['kept both'], failures: [] }) });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('m2', { status: 'done', merged: ['b'], ran: ['unit'], suites: ['unit', 'e2e'], unproven: ['linux', 'e2e'], failures: [] }) });
  const { alpha } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.trains;
  assert.deepEqual([alpha.tested, alpha.calls, alpha.unproven, alpha.suites, alpha.joins], [true, ['kept both'], ['linux', 'e2e'], ['unit', 'e2e'], 1]);
  assert.deepEqual(report(own).joins[0].merged, ['a', 'b']);
});

test('a repair on the branch of a forest is what comes back, unread, and a check left open is kept', () => {
  const own = join(base, 'own-repair');
  git('checkout', '-qb', 'node/r', 'main');
  const first = commit('r');
  const mended = commit('r-fix');
  git('checkout', '-q', 'swarm/x');
  mark({ state: own, kind: 'started', id: 'r', sha: first });
  mark({ state: own, kind: 'started', id: 'half', sha: first });
  mark({ state: own, kind: 'started', id: 'repair-1', sha: first });
  mark({ state: own, kind: 'built', id: 'r', sha: first, file: reply('br', { acceptance: [{ check: 'works', pass: true }, { check: 'fast', pass: false }], needsProof: ['compile'] }) });
  mark({ state: own, kind: 'review', id: 'r', sha: first, file: reply('rev', { findings: [finding], coveredAll: true }) });
  mark({ state: own, kind: 'fixed', id: `critic-r-${first.slice(0, 7)}-1`, sha: mended, security: 'yes' });
  const { resume } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' });
  assert.deepEqual([resume.forests.r.sha, resume.forests.r.reviewed, resume.forests.r.securityTouched], [mended, false, true]);
  assert.deepEqual(resume.forests.r.prove, [{ id: 'r#1', check: 'compile' }, { id: 'r#2', check: 'fast' }]);
  assert.deepEqual([resume.findings, resume.own.sort()], [[], ['half', 'r']]);
  // A second reading numbers its findings anew, and the first ones stay in the record.
  mark({ state: own, kind: 'review', id: 'r', sha: mended, file: reply('rev2', { findings: [{ ...finding, scenario: 'worse' }], coveredAll: true }) });
  assert.deepEqual(status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.map((x) => x.scenario), ['worse']);
  assert.equal(report(own).forests.find((row) => row.id === 'r').critic.findings, 2);
  // Without a run to wait for, an unmet check is an open finding.
  mark({ state: own, kind: 'built', id: 'r', sha: first, file: reply('br2', { acceptance: [{ check: 'fast', pass: false }] }) });
  assert.ok(status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.some((x) => x.id === 'acceptance-r-1'));
});

test('a second audit of an area keeps its finding open though the first one of that place was fixed', () => {
  const own = join(base, 'audits');
  for (const [n, scenario] of [[1, 'first'], [2, 'auth bypass']]) mark({ state: own, kind: 'finding', id: `audit-alpha-src-${n}`, sha: head, area: 'src', file: reply(`a${n}`, { findings: [{ ...finding, scenario }], coveredAll: true }) });
  mark({ state: own, kind: 'fixed', id: 'audit-alpha-src-1-1', sha: head });
  const { findings, reads } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume;
  assert.deepEqual([findings.map((x) => x.scenario), reads], [['auth bypass'], 2]);
});

test('a joined repair nobody read is named, a read one is not', () => {
  const own = join(base, 'unread');
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head });
  const sha = git('rev-parse', 'repair/swarm-x-1');
  mark({ state: own, kind: 'fixed', id: 'x-1', sha });
  const read = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.trains.alpha.unread;
  assert.deepEqual(read(), [sha]);
  mark({ state: own, kind: 'finding', id: 'delta-alpha-3', sha, file: reply('d', { findings: [], coveredAll: true }) });
  assert.deepEqual(read(), []);
});

test('next-join holds a state whose critic is missing or found a security boundary after the join', () => {
  const own = join(base, 'holds');
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'no', area: 'src' });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('h1', { status: 'done', merged: ['a'], ran: ['unit'], failures: [] }) });
  assert.equal(nextJoin(own, {}).securityPending, true, 'no critic yet');
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('h2', { findings: [], coveredAll: true }) });
  assert.equal(nextJoin(own, {}).securityPending, false);
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('h3', { findings: [], coveredAll: true, securityTouched: true }) });
  assert.equal(nextJoin(own, {}).securityPending, true);
  mark({ state: own, kind: 'finding', id: 'audit-alpha-src-1', sha: head, area: 'src', file: reply('h4', { findings: [], coveredAll: true }) });
  assert.equal(nextJoin(own, {}).securityPending, false);
});

test('Git says which units a head contains, and released claims are told and free', () => {
  const own = join(base, 'contained');
  const found = JSON.parse(execFileSync(process.execPath, [tool, 'contained', '--state', own, '--repo', repo, '--head', head, '--units', `a=${a},b=${b},c=deadbeef`], { encoding: 'utf8' }));
  assert.deepEqual(found, { contained: ['a'] });
  take(own, { runner: 2, want: 'n1,n2', count: 2 });
  mark({ state: own, kind: 'built', id: 'n2', sha: a, runner: 2 });
  assert.deepEqual(releaseClaims(own, { runner: 2 }), ['n1'], 'what is built stays');
  assert.deepEqual(take(own, { runner: 1, since: 0 }).released, ['n1']);
  assert.deepEqual(take(own, { runner: 1, want: 'n1', count: 1 }).claimed.map((x) => x.id), ['n1']);
});

test('one resume for a train over two repositories', () => {
  const own = join(base, 'two');
  const other = join(base, 'other');
  execFileSync('git', ['clone', '-q', '--branch', 'main', repo, other], { stdio: 'ignore' });
  const there = (...args) => execFileSync('git', ['-C', other, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  there('checkout', '-qb', 'node/z');
  there('commit', '-qm', 'z', '--allow-empty');
  const z = there('rev-parse', 'HEAD');
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  mark({ state: own, kind: 'built', id: 'z', sha: z });
  mark({ state: own, kind: 'built', id: 'gone', sha: 'deadbeef' });
  const { resume, stale } = statusOfAll({ state: own, repos: `alpha=${repo},beta=${other}`, train: 'swarm/x' });
  assert.deepEqual([Object.keys(resume.forests).sort(), Object.keys(resume.trains), stale], [['a', 'z'], ['alpha', 'beta'], ['built/gone.json']]);
});

test('hook files and foundations come from the notes, and a launch copy leaves the notes in the state folder', () => {
  const hooks = 'Closes x. This node may add additive hook lines only (module declaration, re-export), and no other change, in: src/lib.rs, src/mod.rs; these are not path conflicts.';
  assert.deepEqual(hooksOf(hooks), ['src/lib.rs', 'src/mod.rs']);
  assert.deepEqual(hooksOf('Later nodes may add additive hook lines only (x) to: src/lib.rs; fine.'), []);
  assert.deepEqual(hooksOf('hooks: a/b.rs, ../out.rs'), ['a/b.rs']);
  const own = join(base, 'launch');
  const plan = savePlan('big', [planNode('a', { notes: hooks }), planNode('old', { status: 'done', acceptance: ['long'] })]);
  const { bytes } = launchScript(own, plan, { script: fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), out: join(base, 'copy.js') });
  const given = JSON.parse(readFileSync(join(base, 'copy.js'), 'utf8').match(/^const given = (.*)$/m)[1]);
  assert.ok(bytes > 1000);
  assert.deepEqual([given.nodes[0].notes, given.nodes[0].brief, given.nodes[0].noted, given.nodes[1].acceptance], [undefined, undefined, true, []]);
  assert.match(execFileSync(process.execPath, [tool, 'show', 'note', 'a', '--state', own], { encoding: 'utf8' }), /additive hook lines/);
  assert.throws(() => launchScript(own, savePlan('huge', [planNode('a', { brief: 'x'.repeat(5e5) })]), { script: fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), out: join(base, 'no.js') }), /more than 480000/);
});
