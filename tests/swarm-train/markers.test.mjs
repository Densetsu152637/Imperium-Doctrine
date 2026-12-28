// swarm-train.mjs in a temporary repository: valid, stale and damaged markers, merged as Git says it, claims, shared
// build folders, the plan reader, worktree removal and the run record.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mark as rawMark, nextJoin, remoteNews, renameSuite, status } from '../../scripts/swarm-train.mjs';
import { lackingOf, namedStates } from '../../scripts/swarm-train/named-tests.mjs';
import { earlierTrain, statusOfAll } from '../../scripts/swarm-train/status.mjs';
import { clean, releaseClaims, releaseTargets, take, takeTarget } from '../../scripts/swarm-train/hand-out.mjs';
import { demandOf, hooksOf, planNodes } from '../../scripts/swarm-train/plan-nodes.mjs';
import { BLOCKS } from '../../scripts/swarm-train/plan-kinds.mjs';
import { admit, closeReview, contentOf, keepRemarks, launchScript, loadPlan, recordReview, reviewsOf, waiveReview } from '../../scripts/swarm-train/plan-review.mjs';
import { report } from '../../scripts/swarm-train/report.mjs';
import { claim, planPath, readJson, writeJson } from '../../scripts/swarm-train/state.mjs';
import { ASK_LIMIT, askedPaths, askPath } from '../../scripts/swarm-train/ask-path.mjs';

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

// A builder always answers its acceptance checks; a case that is about them brings its own file.
const answered = reply('answered', { acceptance: [{ check: 'works', pass: true }], needsProof: [] });
const mark = (options) => rawMark(options.kind === 'built' && !options.file ? { ...options, file: answered } : options);
const finding = { severity: 'high', where: 'a:1', scenario: 'breaks', fix: 'f', test: 't' };
const tool = fileURLToPath(new URL('../../scripts/swarm-train.mjs', import.meta.url));

test('status proves markers against Git and prints the resume argument', () => {
  mark({ state, kind: 'built', id: 'a', sha: a, mode: 'zerg' });
  mark({ state, kind: 'built', id: 'b', sha: b });
  mark({ state, kind: 'built', id: 'gone', sha: 'deadbeef' });
  mark({ state, kind: 'review', id: 'a', sha: a, file: reply('ra', { findings: [finding, { ...finding, scenario: 'second', needs: ['root'] }, { ...finding, scenario: '' }], coveredAll: true }) });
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
  assert.equal(found.resume.findings[0].needs, undefined, 'the word of a critic holds no repair back');
  const { audits, joins, compiles } = found.resume.trains.alpha;
  assert.deepEqual({ audits, joins, compiles, head: found.resume.trains.alpha.head }, { audits: { src: head }, joins: 1, compiles: true, head });
  assert.deepEqual(found.damaged, ['built/torn.json']);
  assert.deepEqual(found.stale, ['built/gone.json']);
  assert.ok(found.progressAgeSeconds >= 0);
});

test('a forest its run ended after the built marker comes back with an open finding, not as complete', () => {
  const own = join(base, 'ended');
  mark({ state: own, kind: 'built', id: 'a', sha: a, runner: 2, file: reply('eb', { acceptance: [{ check: 'a works', pass: false }], needsProof: ['compile'] }) });
  const [news] = take(own, { runner: 1, since: 0 }).built;
  assert.deepEqual([news.unmet, news.needsProof], [['a works'], ['compile']], 'the lead hears what the builder left open');
  take(own, { runner: 2, ended: 'a=abandoned' });
  const ids = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.map((x) => x.id);
  assert.ok(ids().includes('ended-a-1'));
  mark({ state: own, kind: 'fixed', id: 'ended-a-1', sha: head });
  assert.ok(!ids().includes('ended-a-1'));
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
  assert.deepEqual([full.claimed, full.low], [[], `1 worktrees and 1 handed out without one yet (b), the limit is 1; there are: a (started) ${repo}`]);
});

test('the worktree limit counts starts that have no worktree yet, and gives a run what it holds already', () => {
  const own = join(base, 'limit');
  const some = (want, more = {}) => take(own, { runner: 1, want, count: 9, 'max-worktrees': 2, ...more });
  assert.deepEqual(some('a,b,c').claimed.map((x) => x.id), ['a', 'b']);
  assert.deepEqual([some('c').claimed, some('c', { runner: 2 }).claimed], [[], []], 'no worktree exists yet, and none is free');
  assert.deepEqual(some('c,b').claimed.map((x) => x.id), ['b'], 'its own again after an interruption');
  take(own, { runner: 1, ended: 'a=failed' });
  assert.deepEqual(some('c').claimed.map((x) => x.id), ['c'], 'a start that ended without a worktree is free again');
  mark({ state: own, kind: 'started', id: 'b', sha: a, branch: 'node/b', worktree: repo });
  mark({ state: own, kind: 'built', id: 'b', sha: a, branch: 'node/b' });
  assert.match(some('d').low, /1 handed out without one yet \(c\), the limit is 2; there are: b \(built\) /);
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
  for (const [id, sha] of [['a', a], ['b', b]]) mark({ state: own, kind: 'built', id, sha });
  clean(own, { repo, train: 'swarm/x', head });
  assert.deepEqual([merged, open, foreign].map((path) => existsSync(path)), [false, true, true]);
  assert.equal(git('rev-parse', 'node/a'), a, 'the branch stays');
});

test('clean never touches a worktree whose work is under way, also when the train holds its head', () => {
  const own = join(base, 'cleaning-busy');
  const place = (name, branch, from) => { const path = join(base, name); git('worktree', 'add', '-q', '-b', branch, path, from); return path; };
  const inside = (path, file) => { writeFileSync(join(path, file), file); const at = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim(); at('add', file); at('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', file); return at('rev-parse', 'HEAD'); };
  const start = (id, branch, path, sha) => mark({ state: own, kind: 'started', id, sha, branch, worktree: path });
  // A builder and a repairer have just started: their heads are in the train, and nothing is done.
  const builder = place('busy-new', 'node/new', head);
  start('new', 'node/new', builder, head);
  const repairer = place('busy-repair', 'repair/busy-1', head);
  start('repair-1', 'repair/busy-1', repairer, head);
  mark({ state: own, kind: 'fixed', id: 'critic-old-1', sha: a, security: 'no' });
  const states = (result) => Object.fromEntries(result.map((x) => [x.id, x.status]));
  assert.deepEqual(states(clean(own, { repo, train: 'swarm/x', head })), { new: 'retained', 'repair-1': 'retained' });
  assert.deepEqual([builder, repairer].map((path) => existsSync(path)), [true, true]);
  // A repair that only recorded an undo stands on that commit too; its run says that it is over.
  const lone = place('busy-lone', 'repair/busy-2', head);
  start('repair-2', 'repair/busy-2', lone, head);
  assert.deepEqual(states(clean(own, { repo, train: 'swarm/x', head, ended: 'repair-7,repair-2' })), { new: 'retained', 'repair-1': 'retained', 'repair-2': 'retired' });
  // Built and repaired, but joined only later.
  const made = inside(builder, 'new');
  mark({ state: own, kind: 'built', id: 'new', sha: made });
  const fixed = inside(repairer, 'fix');
  mark({ state: own, kind: 'fixed', id: 'critic-new-1', sha: fixed, security: 'no' });
  assert.deepEqual(states(clean(own, { repo, train: 'swarm/x', head })), { new: 'retained', 'repair-1': 'retained' });
  git('checkout', '-qb', 'swarm/busy', head);
  git('merge', '-q', '--no-ff', '-m', 'join', 'node/new', 'repair/busy-1');
  const joined = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'swarm/x');
  assert.deepEqual(states(clean(own, { repo, train: 'swarm/busy', head: joined })), { new: 'retired', 'repair-1': 'retired' });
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

test('a join hears of each remote run once, and a remote failure stays open until its repair is marked', () => {
  const own = join(base, 'remote');
  const failures = [{ test: 'T', signature: 's', cause: 'c' }];
  mark({ state: own, kind: 'remote', id: 'alpha-1', sha: a, file: reply('m1', { failures }) });
  mark({ state: own, kind: 'remote', id: 'beta-1', sha: b, file: reply('m1', { failures }) });
  const news = { read: [a], failures: [{ ...failures[0], remote: a }] };
  assert.deepEqual([remoteNews(own, { join: 'alpha-2' }), remoteNews(own, { join: 'alpha-2' })], [news, news], 'a join that is tried again hears it again');
  mark({ state: own, kind: 'join', id: 'alpha-2', sha: head, file: reply('m2', { status: 'done', compiles: true, ran: ['unit'], failures: news.failures }) });
  assert.deepEqual(remoteNews(own, { join: 'alpha-3' }), { read: [], failures: [] });
  mark({ state: own, kind: 'join', id: 'alpha-3', sha: head, file: reply('m3', { status: 'done', compiles: true, ran: ['unit'], failures: [] }) });
  const ids = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.map((x) => x.id);
  assert.deepEqual(ids(), ['alpha-2-t']);
  mark({ state: own, kind: 'fixed', id: 'alpha-2-t', sha: head });
  const resumed = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.map((x) => [x.id, x.status, x.seenGreen]);
  assert.deepEqual(resumed(), [['alpha-2-t', 'fixed', false]], 'repaired, and no remote run has shown it');
  // A cancelled or partly run one is recorded without --file and ends nothing.
  mark({ state: own, kind: 'remote', id: 'alpha-3', sha: head });
  assert.deepEqual(resumed(), [['alpha-2-t', 'fixed', false]]);
  mark({ state: own, kind: 'remote', id: 'alpha-4', sha: head, file: reply('m4', { failures: [] }) });
  assert.deepEqual(resumed(), []);
});

test('a train whose forests build on each other is finished only with a seam review that read all of it', () => {
  const two = (name, flags) => {
    const own = join(base, name);
    for (const [id, sha] of [['a', a], ['b', head]]) {
      mark({ state: own, kind: 'built', id, sha, ...flags[id] });
      mark({ state: own, kind: 'review', id, sha, file: reply(`${name}-${id}`, { findings: [], coveredAll: true }) });
    }
    mark({ state: own, kind: 'join', id: 'o-r-1', sha: head, 'repo-name': 'o/r', file: reply(`${name}-j`, { status: 'done', merged: ['a', 'b'], ran: ['unit'], compiles: true, failures: [] }) });
    return own;
  };
  const seam = (own, id, sha, coveredAll) => mark({ state: own, kind: 'finding', id, sha, file: reply(`${id}-${coveredAll}`, { findings: [], coveredAll }) });
  const apart = { deps: '-', shares: '-' };
  for (const [name, flags] of [['deps', { a: apart, b: { deps: 'a', shares: '-' } }], ['shares', { a: { deps: '-', shares: 'b' }, b: apart }], ['unknown', { a: apart, b: { deps: '-', shares: '*' } }], ['unflagged', {}]]) {
    const own = two(`seam-${name}`, flags);
    const refused = () => assert.throws(() => earlierTrain(own, { repo }), /green but not finished; no seam review read all of it: finish/, name);
    refused();
    seam(own, 'seam-o-r-all-1', head, false);
    refused();
    seam(own, 'seam-o-r-all-2', a, true);
    refused();
    seam(own, 'seam-o-r-all-3', head, true);
    assert.deepEqual(earlierTrain(own, { repo }).held, ['a', 'b'], name);
  }
  assert.doesNotThrow(() => earlierTrain(two('seam-apart', { a: apart, b: apart }), { repo }), 'nothing shared, so none is owed');
});

test('a red test of an earlier join stays open over a resume until its suite ran again', () => {
  const own = join(base, 'red-suite');
  const joinMark = (n, more) => mark({ state: own, kind: 'join', id: `alpha-${n}`, sha: head, file: reply(`red${n}`, { status: 'done', compiles: true, ran: ['unit'], failures: [], ...more }) });
  const open = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.map((x) => [x.id, x.status]);
  joinMark(1, { ran: ['unit', 'linux'], failures: [{ test: 'I', suite: 'linux', signature: 's', cause: 'c' }, { test: 'U', suite: 'unit', signature: 's', cause: 'c' }] });
  joinMark(2, { unproven: ['linux'] });
  assert.deepEqual(open(), [['alpha-1-i', 'open']], 'the later run of unit showed U green');
  mark({ state: own, kind: 'fixed', id: 'alpha-1-i', sha: head, security: 'no' });
  assert.deepEqual(open(), [['alpha-1-i', 'unproven']]);
  assert.throws(() => earlierTrain(own, { repo }), /not green/);
  joinMark(3, { ran: ['unit', 'Linux'] });
  assert.deepEqual(open(), []);
  assert.throws(() => earlierTrain(own), /name the checkout/);
  mark({ state: own, kind: 'finding', id: 'delta-alpha-1', sha: head, file: reply('red-d', { findings: [], coveredAll: true }) });
  assert.doesNotThrow(() => earlierTrain(own, { repo }));
});

test('a suite named in other words keeps the owed name in the marker, so a resume owes nothing twice', () => {
  const own = join(base, 'renamed');
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('n1', { status: 'done', compiles: true, ran: ['cargo test --workspace'], suites: ['cargo test --workspace'], failures: [] }) });
  mark({ state: own, kind: 'join', id: 'alpha-2', sha: head, file: reply('n2', { status: 'done', compiles: true, ran: ['cargo test workspace'], failures: [{ test: 'T', suite: 'cargo test workspace', signature: 's', cause: 'c' }] }) });
  execFileSync(process.execPath, [tool, 'rename-suite', 'alpha-2', '--state', own, '--from', 'cargo test workspace', '--to', 'cargo test --workspace']);
  const { alpha } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.trains;
  assert.deepEqual([alpha.ran, alpha.suites], [['cargo test --workspace'], ['cargo test --workspace']]);
  assert.throws(() => renameSuite(own, 'alpha-2', { from: 'fmt', to: 'unit' }), /did not run fmt/);
});

test('the record names a suite that did not run and calls no forest green for it', () => {
  const own = join(base, 'skipped');
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'no' });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('sj', { status: 'done', merged: ['a'], ran: ['fmt'], unproven: ['tests'], failures: [] }) });
  const value = report(own);
  assert.deepEqual([value.forests[0].marks.tests, value.forests[0].marks.testsWhy], ['skipped', 'not run on this computer: tests']);
  assert.deepEqual(value.joins[0].unproven, ['tests']);
  assert.match(readFileSync(value.text, 'utf8'), /\| fmt \| tests \| none \|/);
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
  assert.match(readFileSync(/file (.*?)\. Read/.exec(closed.parts[0].brief)[1], 'utf8'), /half of what the title.*collision: both forests create or replace one file.*a2 works/s);
  const verdicts = (part, bad) => part.nodes.map((n) => ({ id: n.id, demand: n.demand, verdict: n.id === bad ? 'findings' : 'pass', findings: n.id === bad ? ['no check for the other half'] : [] }));
  const records = (more = {}) => [...closed.parts.map((part) => ({ batch: closed.batch, kind: 'part', part: part.part, verdicts: verdicts(part, 'c'), fixes: ['add-check c "other half"'], ...more })), { batch: closed.batch, kind: 'cross', part: 0, verdicts: verdicts(closed.cross), fixes: [] }];
  assert.deepEqual(recordReview(own, reply('part-only', { records: records().slice(0, 1) })).passed, 1, 'a2 still needs the cross reading');
  assert.throws(() => recordReview(own, reply('agent-waives', { records: [{ batch: closed.batch, kind: 'part', part: 1, verdicts: [{ ...verdicts(closed.parts[0])[0], verdict: 'waived' }] }] })), /never waived/);
  const told = recordReview(own, reply('all', { result: { records: records() } }));
  assert.equal(told.passed, 3);
  assert.deepEqual(told.blocks, [{ forest: 'c', nodes: [{ node: 'c', blocks: ['no check for the other half'], fixes: ['add-check c "other half"'] }] }]);
  assert.deepEqual(recordReview(own, reply('old', { records: records({ batch: 'older' }) })).stale, ['a1', 'a2', 'b'], 'an older batch lets nothing pass, but its block on c counts');

  // Root corrects c; only c goes to a critic again, and only then may it join.
  const mended = savePlan('plan-2', nodes.map((n) => (n.id === 'c' ? { ...n, acceptance: ['c works', 'the other half'] } : n)));
  assert.match(admit(own, mended, { forests: 'c,b' }).refused[0].why, /present content of c/);
  const again = closeReview(own, mended);
  assert.deepEqual([again.parts.length, again.parts[0].nodes.map((n) => [n.id, n.round]), again.cross], [1, [['c', 2]], null]);
  recordReview(own, reply('again', { records: [{ batch: again.batch, kind: 'part', part: 1, verdicts: verdicts(again.parts[0]).map((v) => ({ ...v, answers: [{ id: 'c B1', state: 'repaired', reason: 'item 2 checks it' }] })), fixes: [] }] }));
  assert.deepEqual(admit(own, mended, { forests: 'c' }).admitted, ['c']);
  const news = take(own, { runner: 1, since: 0 }).admitted.find((entry) => entry.id === 'c');
  assert.deepEqual([news.nodes[0].acceptance.length, news.reviews[0].revision], [2, contentOf(news.nodes[0])]);
  savePlan('plan-2', nodes);
  assert.ok(!take(own, { runner: 1, since: 0 }).admitted.some((entry) => entry.id === 'c'), 'a plan changed since is not admitted');
});

test('a defect stays until the plan or the critic answers it: a second close and a pass free nothing', () => {
  const own = join(base, 'stubborn');
  const plan = savePlan('stubborn', [planNode('a'), planNode('b')]);
  const answer = ({ batch, parts }, bad, answers = []) => recordReview(own, reply('stubborn-r', { records: [{ batch, kind: 'part', part: 1, fixes: [], verdicts: parts[0].nodes.map(({ id, demand }) => ({ id, demand, verdict: id === bad ? 'findings' : 'pass', findings: id === bad ? ['half requirement'] : [], answers })) }] }));
  const first = closeReview(own, plan);
  answer(first, 'a');
  const second = closeReview(own, savePlan('stubborn', [planNode('a'), planNode('b', { title: 'corrected' })]), { only: 'a,b' });
  assert.deepEqual([second.parts[0].nodes.map((n) => n.id), second.unchanged], [['b'], [{ node: 'a', findings: ['half requirement'] }]]);
  const pass = { id: 'a', demand: contentOf(planNode('a')), verdict: 'pass', findings: [] };
  assert.deepEqual(recordReview(own, reply('stubborn-p', { records: [{ batch: second.batch, kind: 'part', part: 1, fixes: [], verdicts: [pass] }] })).stale, ['a']);
  assert.match(admit(own, plan, { forests: 'a' }).refused[0].why, /present content of a/);
  // Corrected in another node: the next critic sees the finding and has to answer it.
  const third = closeReview(own, plan, { again: 'a' });
  assert.match(readFileSync(/file (.*?)\. Read/.exec(third.parts[0].brief)[1], 'utf8'), /earlier critic found \(data\): \[a B1\] half requirement\. Answer each by its id/);
  const anew = closeReview(own, plan);
  assert.deepEqual([anew.unchanged, anew.abandoned.map((x) => [x.batch, x.nodes])], [[], [[third.batch, ['a', 'b']]]], 'nobody recorded the answer of that critic, so both are asked again');
  assert.match(briefOf(anew), /\[a B1\] half requirement/);
  // A pass that does not answer the very block, or answers it without a reason or an end, frees nothing.
  for (const answers of [[], [{ id: 'a B2', state: 'repaired', reason: 'x' }], [{ id: 'a B1', state: 'repaired', reason: ' ' }], [{ id: 'a B1', state: 'repaired', reason: 'x' }, { id: 'a B1', state: 'open', reason: 'no' }]]) {
    const told = answer(closeReview(own, plan, { again: 'a' }), '', answers);
    assert.match(told.blocks[0].nodes[0].blocks[0], /^a B1, (not answered|still open \(.*\)): half requirement$/);
    assert.match(admit(own, plan, { forests: 'a' }).refused[0].why, /present content of a/);
  }
  const { batch } = closeReview(own, savePlan('stubborn', [planNode('a', { paths: ['other.js'] }), planNode('b')]), { only: 'a' });
  recordReview(own, reply('stubborn-u', { records: [{ batch, kind: 'part', part: 1, fixes: [], verdicts: [{ ...pass, demand: contentOf(planNode('a', { paths: ['other.js'] })) }] }] }));
  assert.equal(admit(own, savePlan('stubborn', [planNode('a', { paths: ['other.js'] }), planNode('b')]), { forests: 'a' }).admitted.length, 0, 'an unrelated change answers nothing');
  savePlan('stubborn', [planNode('a'), planNode('b')]);
  answer(closeReview(own, plan, { only: 'a' }), '', [{ id: 'A B1', state: 'refuted', reason: 'item 1 checks both' }]);
  assert.deepEqual(admit(own, plan, { forests: 'a' }).admitted, ['a']);
  // A waiver keeps what it lets pass in the account.
  const other = join(base, 'stubborn-waived');
  const again = closeReview(other, plan);
  recordReview(other, reply('stubborn-w', { records: [{ batch: again.batch, kind: 'part', part: 1, fixes: [], verdicts: [{ ...pass, verdict: 'findings', findings: ['half requirement'] }] }] }));
  waiveReview(other, plan, 'a', { words: 'build a as it is', reason: 'a trial' });
  assert.deepEqual(report(other).planReview.waived, [{ node: 'a', words: 'build a as it is', reason: 'a trial', findings: ['half requirement'] }]);
});

test('the review of a large plan is carried to plan-check in a copy, and names the checkouts', async () => {
  const own = join(base, 'large');
  const nodes = Array.from({ length: 235 }, (_, i) => planNode(`node-${i}`, { deps: i > 40 ? [`node-${i - 40}`] : [], brief: 'x'.repeat(400) }));
  const out = join(base, 'plan-check-copy.js');
  const told = closeReview(own, savePlan('large', nodes), { repos: `o/r=${repo}`, script: fileURLToPath(new URL('../../workflows/plan-check.js', import.meta.url)), out });
  assert.deepEqual([told.scriptPath, told.nodes, told.parts, told.cross], [out, 235, 12, true]);
  assert.ok(JSON.stringify(told).length < 1000, 'nothing is left to copy by hand');
  const source = readFileSync(out, 'utf8').replace('export const meta', 'const meta');
  const seen = [];
  const agent = async (prompt) => {
    seen.push(prompt);
    const ids = JSON.parse(prompt.match(/NODES TO JUDGE \(data\): (\[.*?\])\n/)[1]);
    return { verdicts: ids.map((id) => ({ id, verdict: 'pass', findings: [] })), fixes: [] };
  };
  const result = await new Function('args', 'agent', 'parallel', 'phase', 'log', `return (async () => {${source}})()`)(undefined, agent, (list) => Promise.all(list.map((f) => f())), () => {}, () => {});
  assert.deepEqual([result.status, seen.length], ['pass', 13]);
  assert.match(readFileSync(/file (.*?)\. Read/.exec(seen[0])[1], 'utf8'), new RegExp(`Checkout of o/r: ${repo.replace(/[\\.]/g, '\\$&')}`));
  const file = join(base, 'large-result.json');
  writeFileSync(file, `\uFEFF${JSON.stringify({ result })}`);
  assert.equal(recordReview(own, file).passed, 235, 'the output file of the run goes back as it is, also from PowerShell');
  assert.throws(() => closeReview(join(base, 'large-2'), savePlan('large', nodes), { repos: 'o/r=relative' }), /absolute/);
});

// One critic answers a whole plan: `findings` by node, everything else passes.
const judge = (own, closed, findings = {}, answers = {}) => recordReview(own, reply(`judge-${closed.batch}`, { records: closed.parts.map((part) => ({ batch: closed.batch, kind: 'part', part: part.part, fixes: [], verdicts: part.nodes.map(({ id, demand }) => ({ id, demand, verdict: findings[id]?.some((x) => x.kind !== 'remark') ? 'findings' : 'pass', findings: findings[id] || [], answers: (answers[id] || []).map((state, i) => ({ id: `${id} B${i + 1}`, state, reason: 'because' })) })) })) }));
const block = (line, more = {}) => ({ kind: 'blocks', line, failure: 'the build stops there', text: 'a defect', ...(line === 'collision' ? { thing: 'the new file' } : {}), ...more });
const remark = (text, about = 'item 1') => ({ kind: 'remark', about, text });
const briefOf = (closed) => readFileSync(/file (.*?)\. Read/.exec(closed.parts[0].brief)[1], 'utf8');

test('each line of the closed list blocks its own forest; without a line or a failure a finding is a remark', () => {
  const lines = Object.keys(BLOCKS);
  assert.deepEqual(lines, ['cannot-build', 'collision', 'impossible', 'no-item', 'missing-dependency', 'security-mark']);
  const own = join(base, 'lines');
  const plan = savePlan('lines', [...lines, 'vague', 'unlisted', 'free'].map((id) => planNode(id)));
  const closed = closeReview(own, plan);
  for (const [line, what] of Object.entries(BLOCKS)) assert.ok(briefOf(closed).includes(`- ${line}: ${what}.`));
  const told = judge(own, closed, { ...Object.fromEntries(lines.map((line) => [line, [block(line)]])), vague: [block('collision', { failure: ' ' })], unlisted: [block('style')] });
  assert.deepEqual(told.blocks.map((entry) => entry.forest).sort(), [...lines].sort());
  assert.deepEqual([told.passed, told.remarks], [3, 2]);
  assert.deepEqual(admit(own, plan, { forests: 'free,vague,unlisted,no-item' }).admitted, ['free', 'vague', 'unlisted'], 'a block does not hold the others');
});

test('remarks travel to the builder, its answers are kept, and one without an answer is a low finding', () => {
  const own = join(base, 'remarks');
  const plan = savePlan('remarks', [planNode('a1', { forest: 'A' }), planNode('a2', { forest: 'A' }), planNode('b')]);
  const told = judge(own, closeReview(own, plan), { a1: [remark('one'), remark('two'), remark('three'), remark('four')], a2: [remark('names no way to verify it')] });
  assert.deepEqual([told.passed, told.blocks, told.remarks, told.dropped], [3, [], 4, 1], 'at most three remarks a node');
  mark({ state: own, kind: 'built', id: 'A', sha: a, branch: 'node/a', file: reply('remarks-built', { acceptance: [{ check: 'a1 works', pass: true }, { check: 'a2 works', pass: true }], needsProof: [], remarks: [{ id: 'a1 R1', answer: 'covered' }, { id: 'A1 r2', answer: 'no: it is part of b' }, { id: 'a1 R3', answer: ' ' }] }) });
  const listed = JSON.parse(execFileSync(process.execPath, [tool, 'remarks', '--for', 'A', '--state', own], { encoding: 'utf8' }));
  assert.deepEqual(listed.map((x) => [x.id, x.text, x.answer]), [['a1 R1', 'one', 'covered'], ['a1 R2', 'two', 'no: it is part of b'], ['a1 R3', 'three', ''], ['a2 R1', 'names no way to verify it', '']]);
  assert.deepEqual(take(own, { runner: 2, since: 0 }).built[0].unanswered, ['a1 R3', 'a2 R1']);
  const { findings } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume;
  assert.deepEqual(findings.map((x) => [x.id, x.severity]), [['remark-a1-r3', 'low'], ['remark-a2-r1', 'low']]);
  const { planReview, text } = report(own);
  assert.deepEqual([planReview.remarks.count, planReview.remarks.unanswered, planReview.remarks.forests.map((x) => [x.forest, x.remarks.length])], [4, 2, [['A', 4]]]);
  assert.match(readFileSync(text, 'utf8'), /4 remarks of the plan review, 2 without an answer:\n\n- A: 4\n {2}- a1 R1: one Answer: covered/);
});

test('a changed node is judged for its changes and open blocks: a new remark on old text is dropped, a block needs its failure', () => {
  const own = join(base, 'changed');
  const node = planNode('a', { acceptance: ['exports', 'imports'] });
  judge(own, closeReview(own, savePlan('changed-1', [node])), { a: [block('no-item', { text: 'undo has no item' }), remark('old remark', 'item 1'), remark('gone with its text', 'item 2')] });
  const plan = savePlan('changed-2', [{ ...node, acceptance: ['exports', 'imports both ways', 'undoes'] }]);
  const again = closeReview(own, plan);
  assert.match(briefOf(again), /reviewed before\. Changed since: item 2, item 3; items taken out \(data\): imports\. Judge only that.*an earlier critic found \(data\): \[a B1\] undo has no item \(no-item: the build stops there\)/s);
  const told = judge(own, again, { a: [remark('new on old text', 'item 1'), remark('about nothing', ''), remark('new on new text', 'acceptance item 3'), block('collision', { failure: '', about: 'paths' })] }, { a: ['repaired'] });
  assert.deepEqual([told.passed, told.remarks, told.dropped], [1, 4, 1], 'what a critic called a block is never dropped');
  assert.deepEqual(reviewsOf(own, loadPlan(plan))[0].findings.map((x) => x.text), ['old remark', 'about nothing', 'new on new text', 'a defect']);
  const list = readFileSync(told.file, 'utf8');
  for (const line of [/- a: gone with its text \(its text was changed\)/, /- a: new on old text \(new, and on text/]) assert.match(list, line);
  assert.equal(closeReview(own, plan).batch, null, 'nobody asks again');
  // On old text a new block with its failure still counts, and an earlier block may become a remark.
  const third = savePlan('changed-3', [{ ...node, title: 'other', acceptance: ['exports', 'imports both ways', 'undoes'] }]);
  assert.equal(judge(own, closeReview(own, third), { a: [block('impossible', { about: 'item 1' })] }).blocks.length, 1);
  const eased = judge(own, closeReview(own, third, { again: 'a' }), { a: [{ ...remark('it can be met', 'item 1'), earlier: true }] }, { a: ['refuted'] });
  assert.deepEqual([eased.passed, eased.blocks, eased.remarks], [1, [], 5]);
});

test('records of the older form are blocks until a critic sorts them, and a pass of that form stays valid', () => {
  const own = join(base, 'older');
  const nodes = [planNode('a'), planNode('b'), planNode('c')];
  const plan = savePlan('older', nodes);
  mkdirSync(join(own, 'planned'), { recursive: true });
  const older = (n, verdict, findings) => writeFileSync(join(own, 'planned', `${n.id}.json`), JSON.stringify({ id: n.id, forest: n.id, revision: contentOf(n), batch: 'x', round: 1, needs: [], verdict, findings, by: 'x/part-1' }));
  older(nodes[0], 'pass', []);
  older(nodes[1], 'findings', ['names no way to verify it']);
  older(nodes[2], 'findings', ['half requirement']);
  assert.deepEqual(admit(own, plan, { forests: 'a,b' }).admitted, ['a']);
  assert.deepEqual([closeReview(own, plan).batch, closeReview(own, plan).unchanged.length], [null, 2]);
  const again = closeReview(own, plan, { again: 'older' });
  assert.deepEqual(again.parts[0].nodes.map((n) => n.id), ['b', 'c']);
  assert.match(briefOf(again), /Changed since: nothing.*an earlier critic found \(data\): \[b B1\] names no way to verify it/s);
  const told = judge(own, again, { b: [{ ...remark('names no way to verify it'), earlier: true }, remark('something new')] }, { b: ['refuted'], c: ['open'] });
  assert.deepEqual([told.passed, told.remarks, told.dropped, told.blocks.map((x) => x.forest)], [2, 1, 1, ['c']]);
});

test('a node counts as read only when every critic it needed answered: else the next reading is a full one', () => {
  const own = join(base, 'half-read');
  const nodes = [planNode('a', { deps: ['b'] }), planNode('b')];
  const closed = closeReview(own, savePlan('half-read', nodes), { max: 1 });
  recordReview(own, reply('half-read-r', { records: [{ batch: closed.batch, kind: 'cross', part: 0, fixes: [], verdicts: [{ id: 'a', demand: contentOf(nodes[0]), verdict: 'findings', findings: [block('collision')] }] }] }));
  const plan = savePlan('half-read', [planNode('a', { deps: ['b'], paths: ['other.js'] }), nodes[1]]);
  const again = closeReview(own, plan);
  assert.doesNotMatch(briefOf(again), /reviewed before/);
  assert.match(briefOf(again), /\[a B1\] a defect/);
  const told = judge(own, again, { a: [remark('on text nobody of its part had read', 'item 1')] }, { a: ['repaired'] });
  assert.deepEqual([told.passed, told.remarks, told.dropped], [2, 1, 0]);
  // A waiver is no reading either: after a change all of the node is read, and what was waived has to be answered.
  const other = join(base, 'waived-then-changed');
  judge(other, closeReview(other, plan, { only: 'b' }), {});
  waiveReview(other, plan, 'a', { words: 'build it', reason: 'a trial' });
  const changed = closeReview(other, savePlan('half-read', [planNode('a', { title: 'new' }), nodes[1]]));
  assert.doesNotMatch(briefOf(changed), /reviewed before/);
});

test('findings on changed or unnamed text stay, and an item is known by its text and not by its place', () => {
  const own = join(base, 'about');
  const node = planNode('a', { acceptance: ['exports', 'imports'] });
  judge(own, closeReview(own, savePlan('about', [node])), { a: [remark('of exports', 'item 1'), remark('of both', 'items 1 and 2'), remark('of imports', 'item 2')] });
  const plan = savePlan('about', [{ ...node, acceptance: ['undoes', 'exports', 'imports both ways'] }]);
  const again = closeReview(own, plan);
  const told = judge(own, again, { a: [remark('several', 'items 1 and 3'), { kind: 'blocks', failure: 'it stops', text: 'no line' }, remark('moved', 'item 2'), remark('inserted', 'item 1')] });
  const { findings } = reviewsOf(own, loadPlan(plan))[0];
  assert.deepEqual(findings.map((x) => [x.text, x.about]), [['of exports', 'item 2'], ['of both', 'items 1 and 2'], ['several', 'items 1 and 3'], ['no line', undefined], ['inserted', 'item 1']]);
  assert.equal(told.dropped, 1);
  const list = readFileSync(told.file, 'utf8');
  assert.match(list, /# Left out\n\n- a: of imports \(its text was changed\)\n- a: moved \(new, and on text that was read before\)/);
});

test('no block disappears: an older batch, a renamed node, a removed node, the same words as a remark', () => {
  const own = join(base, 'vanish');
  const nodes = [planNode('a', { title: 'the one' }), planNode('b'), planNode('c')];
  const plan = savePlan('vanish', nodes);
  const first = closeReview(own, plan);
  const second = closeReview(own, plan);
  judge(own, second);
  assert.deepEqual(judge(own, first, { a: [block('no-item')], b: ['same words'], c: [remark('mild')] }).blocks.map((x) => x.forest).sort(), ['a', 'b'], 'the slower run of an earlier batch');
  assert.match(readFileSync(join(own, 'plan-remarks.md'), 'utf8'), /- c: mild \(from an earlier batch\)/);
  assert.equal(judge(own, first, { b: [remark('same words')] }).blocks.length, 2);
  const closed = closeReview(own, savePlan('vanish', [planNode('a-new', { title: 'the one' }), nodes[2]]));
  assert.match(briefOf(closed), /\[a-new B1\] a defect/);
  assert.deepEqual(closed.gone, [{ node: 'b', blocks: ['same words'] }]);
  assert.deepEqual(judge(own, closed).blocks.map((x) => x.forest).sort(), ['a-new', 'b']);
  // A file recorded twice brings an answered block not back.
  const again = closeReview(own, savePlan('vanish', nodes), { only: 'b', again: 'b' });
  judge(own, again, {}, { b: ['repaired'] });
  assert.ok(!judge(own, first, { b: ['same words'] }).blocks.some((x) => x.forest === 'b'));
  assert.throws(() => closeReview(own, savePlan('vanish', [planNode('x.1'), planNode('x-1')])), /share one record/);
});

test('remarks on a plan that keeps its reviews itself reach the builder from the state folder', () => {
  const own = join(base, 'tool-state');
  const folder = join(base, 'tool-plan');
  mkdirSync(join(folder, 'nodes'), { recursive: true });
  const stored = (title) => ({ id: 'a', title, kind: 'pr', status: 'pending', repos: ['o/r'], depends: [], paths: [], security: false, acceptance: [{ text: 'works', done: false }], notes: '' });
  const save = (n) => { writeFileSync(join(folder, 'nodes', 'a.json'), JSON.stringify(n)); writeFileSync(join(folder, 'plan.json'), JSON.stringify({ schema: 3, reviews: { a: { demand: demandOf(n), needs: [], verdict: 'pass', by: 'root' } } })); };
  const node = stored('a');
  save(node);
  const given = (demand, findings) => reply('tool-r', { result: { records: [], remarks: [{ id: 'a', demand, findings }] } });
  assert.equal(keepRemarks(own, folder, given(demandOf(node), [remark('one'), remark('two')])).remarks, 2);
  assert.deepEqual(reviewsOf(own, loadPlan(folder))[0].findings.map((x) => x.text), ['one', 'two']);
  const copy = launchScript(own, folder, { script: fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), out: join(base, 'tool.js') });
  assert.match(readFileSync(copy.scriptPath, 'utf8').match(/^const given = (.*)$/m)[1], /"text":"one"/);
  assert.deepEqual(report(own).planReview.remarks.forests.map((x) => x.remarks.map((y) => y.id)), [['a R1', 'a R2']]);
  save(stored('other'));
  assert.equal(reviewsOf(own, loadPlan(folder))[0].findings, undefined, 'they hold for the content they were given for');
  assert.deepEqual(keepRemarks(own, folder, given(demandOf(node), [remark('late')])).stale, ['a']);
});

test('a first reading recorded before blocks had to be answered stays valid', () => {
  const own = join(base, 'c800');
  const n = planNode('a');
  const plan = savePlan('c800', [n]);
  mkdirSync(join(own, 'planned'), { recursive: true });
  const save = (more) => writeFileSync(join(own, 'planned', 'a.json'), JSON.stringify({ id: 'a', forest: 'a', revision: contentOf(n), batch: 'x', round: 1, needs: [], verdict: 'pass', part: 1, parts: { title: 'a', scope: 'a', repo: 'o/r', forest: '', security: false, paths: ['a.js'], depends: [], acceptance: ['a works'] }, findings: [remark('r')], by: 'x/part-1', ...more }));
  save({});
  assert.deepEqual(admit(own, plan, { forests: 'a' }).admitted, ['a']);
  save({ before: ['half requirement'] });
  assert.match(admit(own, plan, { forests: 'a' }).refused[0].why, /present content/, 'a pass that ended a block without an answer is none');
  save({ verdict: 'waiting', needs: ['part'] });
  assert.equal(recordReview(own, reply('c800-r', { records: [{ batch: 'x', kind: 'part', part: 1, fixes: [], verdicts: [{ id: 'a', demand: contentOf(n), verdict: 'pass', findings: [] }] }] })).passed, 1, 'a reading under way');
});

test('a neighbour critic can block a node but never let it pass', () => {
  const own = join(base, 'neighbour');
  const plan = savePlan('neighbour', [planNode('a'), planNode('b')]);
  const closed = closeReview(own, plan, { max: 1 });
  const say = (part, id, findings) => recordReview(own, reply('neighbour-r', { records: [{ batch: closed.batch, kind: 'part', part, fixes: [], verdicts: [{ id, demand: contentOf(planNode(id)), verdict: 'pass', findings }] }] }));
  assert.deepEqual(say(2, 'a', [remark('x')]).passed, 0);
  assert.equal(say(2, 'a', [block('collision')]).blocks.length, 1);
});

test('241 nodes with 600 remarks: a short account, briefs of a usable size, and every forest may start', () => {
  const own = join(base, 'many');
  const nodes = Array.from({ length: 241 }, (_, i) => planNode(`node-${i}`, { forest: `forest-${i % 90}`, brief: 'x'.repeat(700), acceptance: ['y'.repeat(150), 'z'.repeat(150), 'w'.repeat(150)] }));
  const plan = savePlan('many', nodes);
  const closed = closeReview(own, plan);
  const sizes = closed.parts.map((part) => readFileSync(/file (.*?)\. Read/.exec(part.brief)[1]).length);
  assert.ok(Math.max(...sizes) < 40_000, `the largest brief has ${Math.max(...sizes)} bytes`);
  const text = `item 1 leaves one promised case unchecked: ${'v'.repeat(200)}`;
  const told = judge(own, closed, Object.fromEntries(nodes.map((n, i) => [n.id, Array.from({ length: i < 118 ? 3 : 2 }, (_, k) => remark(`${k} ${text}`))])));
  assert.deepEqual([told.passed, told.blocks, told.remarks], [241, [], 600]);
  assert.ok(JSON.stringify(told).length < 500, JSON.stringify(told));
  assert.equal(readFileSync(told.file, 'utf8').match(/^- node-/gm).length, 600);
  assert.equal(admit(own, plan, { forests: nodes.map((n) => n.forest).slice(0, 90).join(',') }).admitted.length, 90);
  const copy = launchScript(own, plan, { script: fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), out: join(base, 'many.js') });
  const { planReview } = JSON.parse(readFileSync(copy.scriptPath, 'utf8').match(/^const given = (.*)$/m)[1]);
  assert.deepEqual([planReview.nodes[0].remarks, planReview.nodes[0].findings], [3, []], 'texts that do not fit stay in the state folder');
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

// A joined state with one read forest; each case below adds what must keep it on this machine.
const joinedState = (name) => {
  const own = join(base, name);
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'no', area: 'src' });
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply(`${name}-r`, { findings: [finding], coveredAll: true }) });
  mark({ state: own, kind: 'fixed', id: `critic-a-${a.slice(0, 7)}-1`, sha: a, security: 'no' });
  const joinIt = () => mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply(`${name}-j`, { status: 'done', merged: ['a'], ran: ['unit'], failures: [] }) });
  return { own, joinIt, pending: () => nextJoin(own, {}).securityPending };
};

test('next-join holds a state with a security repair nobody audited', () => {
  const { own, joinIt, pending } = joinedState('late-repair');
  mark({ state: own, kind: 'fixed', id: `critic-a-${a.slice(0, 7)}-1`, sha: a, security: 'yes' });
  joinIt();
  assert.equal(pending(), true, 'the repair of an ordinary forest touched security');
  mark({ state: own, kind: 'finding', id: 'audit-alpha-src-1', sha: head, area: 'src', file: reply('lr', { findings: [], coveredAll: true }) });
  assert.equal(pending(), false);
  const seam = joinedState('seam-repair');
  mark({ state: seam.own, kind: 'fixed', id: 'seam-alpha-all-1-1', sha: head, security: 'yes' });
  seam.joinIt();
  assert.equal(seam.pending(), true, 'also a repair that belongs to no forest');
});

test('an audit that covers the head but found an open hole releases nothing, and the record says open', () => {
  const { own, joinIt, pending } = joinedState('open-hole');
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'yes', area: 'src' });
  joinIt();
  assert.equal(report(own).forests[0].marks.security, 'open');
  mark({ state: own, kind: 'finding', id: 'audit-alpha-src-1', sha: head, area: 'src', file: reply('oh', { findings: [{ ...finding, severity: 'critical', scenario: 'auth bypass' }], coveredAll: true }) });
  assert.deepEqual([pending(), report(own).forests[0].marks.security], [true, 'open']);
  mark({ state: own, kind: 'verdict', id: 'audit-alpha-src-1-1', sha: head, file: reply('ohv', { verdict: 'real' }) });
  assert.deepEqual([pending(), report(own).forests[0].marks.security], [true, 'open'], 'confirmed is not settled');
  mark({ state: own, kind: 'verdict', id: 'audit-alpha-src-1-1', sha: head, file: reply('ohw', { verdict: 'refuted' }) });
  assert.deepEqual([pending(), report(own).forests[0].marks.security], [false, 'clean']);
});

test('a forest that Git found in the join, or that a late reader marked as security, owes its audit too', () => {
  const { own, joinIt, pending } = joinedState('late-mark');
  joinIt();
  assert.equal(pending(), false);
  assert.equal(report(own).forests[0].marks.security, 'not needed');
  mark({ state: own, kind: 'finding', id: 'seam-alpha-all-1', sha: head, file: reply('lm', { findings: [], coveredAll: true, securityTouched: true, securityForests: ['a'] }) });
  assert.deepEqual([pending(), report(own).forests[0].marks.security], [true, 'open']);
  const silent = joinedState('silent');
  silent.joinIt();
  mark({ state: silent.own, kind: 'built', id: 'b', sha: b, security: 'no', area: 'src' });
  assert.equal(silent.pending(), false);
  writeFileSync(join(silent.own, 'events.jsonl'), `${readFileSync(join(silent.own, 'events.jsonl'), 'utf8')}${JSON.stringify({ kind: 'contained', ids: ['b'], head })}\n`);
  assert.equal(silent.pending(), true, 'no critic read b');
});

test('Git says which units a head contains, and released claims are told and free', () => {
  const own = join(base, 'contained');
  const found = JSON.parse(execFileSync(process.execPath, [tool, 'contained', '--state', own, '--repo', repo, '--head', head, '--units', `a=${a},b=${b},c=deadbeef`], { encoding: 'utf8' }));
  assert.deepEqual(found, { ran: true, contained: ['a'] });
  take(own, { runner: 2, want: 'n1,n2', count: 2 });
  mark({ state: own, kind: 'built', id: 'n2', sha: a, runner: 2 });
  assert.deepEqual(releaseClaims(own, { runner: 2 }), ['n1'], 'what is built stays');
  assert.deepEqual(take(own, { runner: 1, since: 0 }).released, ['n1']);
  assert.deepEqual(take(own, { runner: 1, want: 'n1', count: 1 }).claimed.map((x) => x.id), ['n1']);
});

test('an end that root took back is not told again when the log is read from its start', () => {
  const own = join(base, 'ended-released');
  take(own, { runner: 2, want: 'n5', count: 1 });
  take(own, { runner: 2, ended: 'n5=failed' });
  assert.deepEqual(take(own, { runner: 1, since: 0 }).ended.map((x) => x.id), ['n5']);
  releaseClaims(own, { runner: 2 });
  const news = take(own, { runner: 1, since: 0, want: 'n5', count: 1 });
  assert.deepEqual([news.ended, news.released, news.claimed.map((x) => x.id)], [[], ['n5'], ['n5']]);
  take(own, { runner: 3, ended: 'n5=abandoned' });
  assert.deepEqual(take(own, { runner: 1, since: 0 }).ended.map((x) => x.state), ['abandoned'], 'a later end counts');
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
  for (const bad of ['a/../../out.rs', './a.rs', 'a/./b.rs', '..', '/etc/a.rs', 'C:/a.rs', 'C:\\a.rs', '\\\\host\\a.rs', '..\\out.rs', 'a\\..\\out.rs', '.\\a.rs']) assert.deepEqual(hooksOf(`hooks: ${bad}, .github/a..b.yml`), ['.github/a..b.yml'], bad);
  const own = join(base, 'launch');
  const plan = savePlan('big', [planNode('a', { notes: hooks }), planNode('old', { status: 'done', acceptance: ['long'] })]);
  const { bytes } = launchScript(own, plan, { script: fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), out: join(base, 'copy.js') });
  const given = JSON.parse(readFileSync(join(base, 'copy.js'), 'utf8').match(/^const given = (.*)$/m)[1]);
  assert.ok(bytes > 1000);
  assert.deepEqual([given.nodes[0].notes, given.nodes[0].brief, given.nodes[0].noted, given.nodes[1].acceptance], [undefined, undefined, true, []]);
  assert.match(execFileSync(process.execPath, [tool, 'show', 'note', 'a', '--state', own], { encoding: 'utf8' }), /additive hook lines/);
  assert.throws(() => launchScript(own, savePlan('huge', [planNode('a', { brief: 'x'.repeat(5e5) })]), { script: fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), out: join(base, 'no.js') }), /more than 480000/);
});

test('launch carries the resume and what a following train stands on, so nobody types either', () => {
  const own = join(base, 'carried');
  const plan = savePlan('carried', [planNode('a'), planNode('b'), planNode('c', { deps: ['a'] })]);
  const script = fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url));
  const given = (file) => JSON.parse(readFileSync(file, 'utf8').match(/^const given = (.*)$/m)[1]);
  const launch = (folder, out, ...more) => JSON.parse(execFileSync(process.execPath, [tool, 'launch', plan, '--state', folder, '--script', script, '--out', out, ...more], { encoding: 'utf8' }));
  const { batch, parts } = closeReview(own, plan);
  recordReview(own, reply('carried-r', { records: [{ batch, kind: 'part', part: 1, fixes: [], verdicts: parts[0].nodes.map(({ id, demand }) => ({ id, demand, verdict: 'pass', findings: [] })) }] }));
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  mark({ state: own, kind: 'join', id: 'o/r-1', sha: head, 'repo-name': 'o/r', file: reply('carried-j', { status: 'done', merged: ['a'], ran: ['unit'], compiles: true, failures: [{ test: 'T', signature: 's', cause: 'c' }] }) });
  const told = launch(own, join(base, 'resumed.js'), '--repo', repo, '--train', 'swarm/x', '--name', 'o/r');
  assert.deepEqual(told.resumed, { forests: 1, findings: 1 });
  assert.deepEqual(given(told.scriptPath).resume, status({ state: own, repo, train: 'swarm/x', name: 'o/r' }).resume);
  // The next train: only on a green state, in a folder of its own, with the reviews of the first.
  assert.throws(() => earlierTrain(own), /not green: finish that train first/);
  mark({ state: own, kind: 'join', id: 'o/r-2', sha: head, 'repo-name': 'o/r', file: reply('carried-k', { status: 'done', merged: [], ran: ['unit'], compiles: true, failures: [] }) });
  assert.throws(() => earlierTrain(own, { repo }), /green but not finished; a forest without a finished critic/);
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('carried-v', { findings: [], coveredAll: true }) });
  const next = given(launch(join(base, 'carried-2'), join(base, 'next.js'), '--after', own, '--repos', `o/r=${repo}`).scriptPath);
  assert.deepEqual([next.bases, next.nodes.map((n) => n.status), next.planReview.nodes.length], [{ 'o/r': head }, ['done', 'pending', 'pending'], 3]);
  // A checkout without the train to ask about would silently drop the finished state.
  assert.throws(() => launch(own, join(base, 'no-train.js'), '--repos', `o/r=${repo}`), /needs --train/);
  assert.throws(() => launchScript(own, plan, { script, out: join(base, 'same.js'), earlier: { state: own, ...earlierTrain(own, { repo }) } }), /folder of its own/);
});

// Paths avoid the names of files the fixture repository holds.
const askState = (name, nodes) => {
  const own = join(base, name);
  mkdirSync(own, { recursive: true });
  const plan = reply(`${name}-plan`, { nodes: nodes.map((n) => ({ repo: 'alpha', status: 'pending', security: false, ...n })) });
  return { own, plan, ask: (forest, path, more = {}) => askPath(own, { path, forest, reason: `${forest} needs it`, checkout: repo, plan, ...more }) };
};

test('two forests that ask for one file at the same moment: exactly one gets it, the other hears who', async () => {
  const { own, plan } = askState('ask-race', [{ id: 'a', paths: ['a/x.js'] }, { id: 'b', paths: ['b/x.js'] }]);
  const ask = (forest) => new Promise((resolve, reject) => execFile(process.execPath, [tool, 'ask', 'lib/shared.js', '--state', own, '--forest', forest, '--checkout', repo, '--plan', plan, '--reason', 'an export'],
    (error, out) => (error ? reject(error) : resolve({ forest, ...JSON.parse(out) }))));
  const answers = await Promise.all(['a', 'b', 'a', 'b'].map(ask));
  const winner = answers.find((answer) => answer.granted).forest;
  for (const answer of answers) {
    assert.equal(answer.granted, answer.forest === winner);
    assert.equal(answer.owner, winner);
  }
  assert.equal(askedPaths(own).filter((row) => row.granted).length, 1);
  // The slug of both names is the same; the files are not.
  const other = askPath(own, { path: 'lib-shared.js', forest: winner === 'a' ? 'b' : 'a', reason: 'r', checkout: repo, plan });
  assert.equal(other.granted, true);
});

test('a file of another forest, of a security forest or of root is not granted, and the answer names the owner', () => {
  const { own, ask } = askState('ask-owner', [{ id: 'a', paths: ['mine/x.js'], hooks: ['lib/registry.js'] }, { id: 'n1', forest: 'run', paths: ['Run/core.js'] },
    { id: 'late', paths: ['late'], deps: ['run'] }, { id: 'sec', paths: ['auth/token.js'], security: true }, { id: 'old', status: 'done', paths: ['old/x.js'] },
    { id: 'joined', status: 'done', paths: ['joined/x.js'] }, { id: 'far', repo: 'beta', paths: ['far/x.js'] }]);
  mark({ state: own, kind: 'built', id: 'joined', sha: a });
  assert.deepEqual([ask('a', 'run/core.js').owner, ask('a', 'late/new.js').owner, ask('a', 'joined/x.js').owner], ['run', 'late', 'joined']);
  const secure = ask('a', 'auth/token.js');
  assert.equal(secure.granted, false);
  assert.match(secure.why, /sec, a security forest/);
  for (const path of ['AGENTS.md', 'docs/CLAUDE.md', '.github/workflows/ci.yml', '.gitattributes', '.env', 'lib/registry.js', 'Jenkinsfile', 'azure-pipelines.yml', '.circleci/config.yml', '.mcp.json', 'app/.npmrc', '.cargo/config.toml', 'certs/server.pem', 'deploy/id_ed25519']) assert.equal(ask('a', path).owner, 'root', path);
  assert.equal(ask('a', 'deps.lock', { 'root-only': 'x.js,deps.lock' }).owner, 'root');
  assert.equal(ask('a', 'old/x.js').granted, true, 'work in the base holds nothing');
  assert.equal(ask('a', 'far/x.js').granted, true, 'the same path in another repository is another file');
  assert.equal(ask('a', 'Mine/x.js').why, 'it is in the path list already');
  assert.equal(ask('a', 'new/y.js', { plan: undefined }).granted, false, 'without a plan nobody knows the owner');
  assert.throws(() => ask('nobody', 'new/y.js'), /no open forest nobody/);
});

test('only a single file is granted: no folder, pattern, place outside, or link', () => {
  const { own, ask } = askState('ask-shape', [{ id: 'a', paths: ['a/x.js'] }, { id: 'b', paths: ['b/x.js'] }]);
  mkdirSync(join(repo, 'folder'), { recursive: true });
  for (const path of ['folder', 'folder/', 'src/*.js', '../out.js', '/etc/x', 'C:/x', 'a//b', 'x/./y', 'name.', '', 'base/below.js']) assert.equal(ask('a', path).granted, false, path);
  assert.deepEqual(askedPaths(own), [], 'a wrong question leaves no open point');
  symlinkSync(join(repo, 'folder'), join(repo, 'alias'), 'junction');
  assert.match(ask('a', 'alias/x.js').why, /link/);
  rmSync(join(repo, 'alias'), { recursive: true });
  assert.equal(ask('a', '.\\folder\\[id] new.tsx').path, 'folder/[id] new.tsx');
  assert.equal(ask('b', 'folder/[id] new.tsx/below').granted, false, 'a file below a granted file');
});

test('the plan itself is changed by root alone', () => {
  const place = join(repo, 'plans');
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, 'p.json'), JSON.stringify({ nodes: [{ id: 'a', repo: 'alpha', status: 'pending', paths: ['a/x.js'], security: false }] }));
  assert.equal(askPath(join(base, 'ask-plan'), { path: 'plans/p.json', forest: 'a', reason: 'r', checkout: repo, plan: join(place, 'p.json') }).owner, 'root');
  rmSync(place, { recursive: true });
});

test('the sixth file is not granted and root is told; asking again costs nothing', () => {
  const { own, ask } = askState('ask-limit', [{ id: 'a', paths: ['a/x.js'] }]);
  for (let i = 1; i <= ASK_LIMIT; i++) { assert.equal(ask('a', `f/${i}.js`).granted, true); assert.equal(ask('a', `F/${i}.js`).granted, true); }
  const sixth = ask('a', 'f/6.js');
  assert.equal(sixth.granted, false);
  assert.equal(sixth.limit, true);
  assert.match(sixth.why, /the path list of the plan is wrong/);
  assert.equal(askedPaths(own).length, ASK_LIMIT + 1);
  assert.match(readFileSync(report(own).text, 'utf8'), /\| a \| f\/6\.js \| not granted: 5 files/);
});

test('a resume brings back what was granted and one open point for each refusal', () => {
  const { own, ask } = askState('ask-resume', [{ id: 'a', paths: ['src/a'] }, { id: 'b', paths: ['src/b'] }]);
  assert.equal(ask('b', 'lib/new.js').granted, true);
  ask('b', 'src/a/x.js', { reason: 'an export' });
  mark({ state: own, kind: 'built', id: 'b', sha: b, file: reply('ask-built', { acceptance: [{ check: 'b works', pass: false }] }) });
  const { resume } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' });
  assert.deepEqual(resume.asked.map((row) => [row.forest, row.path, row.granted]), [['b', 'lib/new.js', true], ['b', 'src/a/x.js', false]]);
  assert.deepEqual(resume.findings.map((x) => [x.id, x.source, x.needs]), [['acceptance-b-1', 'acceptance', ['a']], ['path-b-2', 'path', ['a']]]);
  assert.equal(ask('b', 'lib/new.js').granted, true, 'the grant holds after an interruption');
  assert.equal(ask('a', 'lib/new.js').owner, 'b');
  mark({ state: own, kind: 'fixed', id: 'path-b-2', sha: head });
  assert.deepEqual(status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.map((x) => x.id), ['acceptance-b-1']);
});

test('a file that is only missing from a list is a correction, and the node passes', () => {
  const own = join(base, 'fix-only');
  const nodes = [{ id: 'a', title: 'a', brief: 'a', repo: 'alpha', status: 'pending', deps: [], paths: ['a/x.js'], acceptance: ['works'], security: false }];
  const plan = reply('fix-only', { nodes });
  const { batch } = closeReview(own, plan);
  const done = recordReview(own, reply('fix-only-records', { records: [{ batch, kind: 'part', part: 1, verdicts: [{ id: 'a', demand: contentOf(nodes[0]), verdict: 'pass', findings: [] }], fixes: ['a: add lib/y.js to paths'] }] }));
  assert.deepEqual([done.passed, done.corrections], [1, 1]);
  assert.match(readFileSync(done.file, 'utf8'), /- a: a: add lib\/y\.js to paths/);
});

test('a repair or reading of security code that no joined forest answers for is told to a resume and holds the state', () => {
  const { own, joinIt, pending } = joinedState('absent-owner');
  joinIt();
  assert.equal(pending(), false);
  mark({ state: own, kind: 'finding', id: 'seam-alpha-all-1', sha: head, file: reply('ao', { findings: [{ ...finding, where: 'src/auth.js:1', forest: 'sec' }], coveredAll: true, securityTouched: true, securityForests: ['sec'] }) });
  assert.equal(pending(), true, 'sec is in no join');
  mark({ state: own, kind: 'fixed', id: 'seam-alpha-all-1-1', sha: head, security: 'yes' });
  const { fixes, touched } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.trains.alpha;
  assert.deepEqual(fixes.filter((x) => x.security === 'yes'), [{ sha: head, security: 'yes', forest: 'sec', where: 'src/auth.js:1', from: `${head}^`, files: ['a'] }]);
  assert.deepEqual(touched, [{ sha: head, forests: ['sec'] }]);
  mark({ state: own, kind: 'finding', id: 'audit-alpha-loose-repairs-1', sha: head, area: 'loose-repairs', file: reply('aol', { findings: [], coveredAll: true }) });
  assert.equal(pending(), false);
});

test('a built mark needs an answer for the acceptance checks; an older one without answers leaves them all to the join', () => {
  const own = join(base, 'unanswered');
  for (const value of [{}, { acceptance: [] }, { acceptance: [{ check: 'works' }] }]) assert.throws(() => rawMark({ state: own, kind: 'built', id: 'a', sha: a, file: reply('ua', value) }), /an answer, true or false, for every acceptance check/);
  assert.throws(() => rawMark({ state: own, kind: 'built', id: 'a', sha: a }), /needs --file/);
  mark({ state: own, kind: 'built', id: 'a', sha: a, runner: 2 });
  const path = join(own, 'built', 'a.json');
  const { acceptance, needsProof, ...bare } = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify(bare));
  assert.match(take(own, { runner: 1, since: 0 }).built[0].needsProof[0], /every acceptance check of a: its builder recorded no answers/);
  assert.match(status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.forests.a.prove[0].check, /recorded no answers/);
});

test('a following train starts only from a finished one: green is not enough', () => {
  const { own, joinIt } = joinedState('earlier-open');
  const start = () => earlierTrain(own, { repo });
  joinIt();
  assert.doesNotThrow(start);
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'yes', area: 'src' });
  assert.throws(start, /security code without an audit/);
  mark({ state: own, kind: 'finding', id: 'audit-alpha-src-1', sha: head, area: 'src', file: reply('eo', { findings: [{ ...finding, severity: 'critical', scenario: 'auth bypass' }], coveredAll: true }) });
  assert.throws(start, /open findings: audit-alpha-src-1-1/);
  mark({ state: own, kind: 'verdict', id: 'audit-alpha-src-1-1', sha: head, file: reply('eov', { verdict: 'refuted' }) });
  assert.doesNotThrow(start);
  // A repair that waits for a join, and a red remote run no join heard of.
  mark({ state: own, kind: 'fixed', id: 'x-1', sha: git('rev-parse', 'repair/swarm-x-1'), security: 'no' });
  assert.throws(start, /repairs no join holds: repair\/swarm-x-1; repairs nobody read/);
  rmSync(join(own, 'fixed', 'x-1.json'));
  mark({ state: own, kind: 'remote', id: 'alpha-1', sha: head, file: reply('eor', { failures: [{ test: 'T', signature: 's', cause: 'c' }] }) });
  assert.throws(start, /remote failures no join heard of: alpha-1/);
});

test('a forest whose critic died counts as read once the seam review of its area read the join', () => {
  const own = join(base, 'read-late');
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'no', area: 'src' });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('rl', { status: 'done', merged: ['a'], ran: ['unit'], failures: [] }) });
  const read = (area, coveredAll) => mark({ state: own, kind: 'finding', id: `seam-alpha-${area}-1`, sha: head, file: reply('rls', { findings: [], coveredAll }) });
  read('other', true);
  read('all', false);
  assert.throws(() => earlierTrain(own, { repo }), /without a finished critic/);
  read('all', true);
  assert.doesNotThrow(() => earlierTrain(own, { repo }));
});

test('a repair on the branch of a forest is read before a following train builds on it', () => {
  const own = join(base, 'read-repair');
  git('checkout', '-qb', 'node/rr', 'swarm/x');
  const built = commit('rr-1');
  const repair = commit('rr-2');
  git('checkout', '-q', 'swarm/x');
  mark({ state: own, kind: 'built', id: 'rr', sha: built, security: 'no', area: 'src' });
  mark({ state: own, kind: 'review', id: 'rr', sha: built, file: reply('rrc', { findings: [{ severity: 'high', where: 'rr-1', scenario: 's' }], coveredAll: true }) });
  mark({ state: own, kind: 'fixed', id: `critic-rr-${built.slice(0, 7)}-1`, sha: repair, security: 'no' });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: repair, file: reply('rrj', { status: 'done', merged: ['rr'], ran: ['unit'], failures: [] }) });
  assert.throws(() => earlierTrain(own, { repo }), /without a finished critic or reading of its repair/);
  mark({ state: own, kind: 'finding', id: 'seam-alpha-between-areas-1', sha: repair, file: reply('rrs', { findings: [], coveredAll: true }) });
  assert.doesNotThrow(() => earlierTrain(own, { repo }));
});

test('a remote failure that comes back after its repair is open again, and a later run without it ends it', () => {
  const own = join(base, 'remote-again');
  const chain = ['ra-1', 'ra-2', 'ra-3'].map((file, i) => { if (!i) git('checkout', '-qb', 'swarm/ra', 'swarm/x'); return commit(file); });
  git('checkout', '-q', 'swarm/x');
  const x = { test: 'T', signature: 's', cause: 'c' };
  const failed = (n, sha, failures) => { mark({ state: own, kind: 'remote', id: `alpha-${n}`, sha, file: reply('ra', { failures }) }); };
  const joinIt = (n, sha) => mark({ state: own, kind: 'join', id: `alpha-${n}`, sha, file: reply('raj', { status: 'done', compiles: true, ran: ['unit'], failures: remoteNews(own, { join: `alpha-${n}` }).failures }) });
  const open = () => status({ state: own, repo, train: 'swarm/ra', name: 'alpha' }).resume.findings.map((entry) => [entry.id, entry.status, entry.remote]);
  failed(1, a, [x]);
  joinIt(1, chain[0]);
  mark({ state: own, kind: 'fixed', id: 'alpha-1-t', sha: chain[0] });
  assert.deepEqual(open(), [['alpha-1-t', 'fixed', a]]);
  failed(2, chain[1], [x]);
  joinIt(2, chain[1]);
  assert.deepEqual(open(), [['alpha-1-t', 'open', chain[1]]], 'the failing run held the repair');
  mark({ state: own, kind: 'fixed', id: 'alpha-1-t', sha: chain[2] });
  assert.deepEqual(open(), [['alpha-1-t', 'fixed', chain[1]]], 'a newer repair answers it');
  rmSync(join(own, 'fixed', 'alpha-1-t.json'));
  mark({ state: own, kind: 'remote', id: 'alpha-4', sha: chain[2], partial: 'yes', file: reply('ra', { failures: [{ test: 'U', signature: 's', cause: 'c' }] }) });
  const news = remoteNews(own, { join: 'alpha-4' });
  assert.deepEqual([news.read.includes(chain[2]), news.failures.map((entry) => entry.test)], [false, ['U']], 'a partial run reports what failed and was not read');
  assert.deepEqual(open(), [['alpha-1-t', 'open', chain[1]]], 'a partly run one ends nothing');
  failed(3, chain[2], []);
  assert.deepEqual(open(), [], 'a later run without the failure ends it');
});

test('a remote failure goes to the next join when the one that took it tested nothing', () => {
  const own = join(base, 'remote-lost');
  mark({ state: own, kind: 'remote', id: 'alpha-1', sha: a, file: reply('ru', { failures: [{ test: 'T', signature: 's', cause: 'c' }] }) });
  assert.equal(remoteNews(own, { join: 'alpha-2' }).failures.length, 1);
  mark({ state: own, kind: 'join', id: 'alpha-2', sha: head, file: reply('ruj', { status: 'unproven', ran: [], failures: [] }) });
  assert.equal(remoteNews(own, { join: 'alpha-3' }).failures.length, 1);
  mark({ state: own, kind: 'join', id: 'alpha-3', sha: head, file: reply('ruk', { status: 'done', ran: ['unit'], failures: [] }) });
  assert.equal(remoteNews(own, { join: 'alpha-4' }).failures.length, 0);
});

test('a suite that may stay unproven is recorded as unproven when the merger says nothing; its own word needs a reader', () => {
  const own = join(base, 'unrun');
  const file = reply('unr', { status: 'done', compiles: true, merged: ['a'], ran: ['unit'], failures: [] });
  execFileSync(process.execPath, [tool, 'mark', 'join', 'alpha-1', '--state', own, '--sha', head, '--file', file, '--unrun', 'arm', '--unrun', 'Unit']);
  execFileSync(process.execPath, [tool, 'cannot-run', 'alpha-1', '--state', own, '--suite', 'arm']);
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'no' });
  const { alpha } = status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.trains;
  assert.deepEqual([alpha.unproven, alpha.cannot], [['arm'], ['arm']]);
  assert.equal(report(own).forests[0].marks.tests, 'skipped');
});

test('a plan of one repository may leave its name out; several checkouts, or one no node names, are refused', () => {
  const nameless = savePlan('nameless', [planNode('a', { repo: '' }), planNode('b', { repo: '' })]);
  const brief = (told) => readFileSync(/file (.*?)\. Read/.exec(told.parts[0].brief)[1], 'utf8');
  assert.ok(brief(closeReview(join(base, 'nl-1'), nameless, { repos: `o/r=${repo}` })).includes(`Checkout of o/r: ${repo}`));
  assert.throws(() => closeReview(join(base, 'nl-2'), nameless, { repos: `o/r=${repo},o/s=${repo}` }), /these nodes name none: a, b/);
  assert.throws(() => closeReview(join(base, 'nl-3'), savePlan('misspelt', [planNode('a')]), { repos: `o/rr=${repo}` }), /names o\/rr, which no node of the plan uses; the plan has o\/r/);
  const { own, plan, ask } = askState('ask-nameless', [{ id: 'a', repo: '', paths: ['a/x.js'] }, { id: 'b', paths: ['b/x.js'] }]);
  assert.equal(ask('a', 'b/x.js').owner, 'b', 'a node without a name may be in the same repository');
  assert.equal(ask('a', 'lib/new.js').granted, true);
  assert.equal(askPath(own, { path: 'lib/new.js', forest: 'b', reason: 'r', checkout: repo, plan }).owner, 'a');
});

test('a file that a tool writes belongs to no forest, unless only root may change it', () => {
  const { own, ask } = askState('ask-generated', [{ id: 'a', paths: ['a/x.js'] }, { id: 'b', paths: ['Cargo.lock'] }]);
  const generated = 'Cargo.lock,web/list.json';
  for (const path of ['Cargo.lock', 'tools/Cargo.lock', 'web/list.json']) assert.match(ask('a', path, { generated }).why, /a tool writes it/, path);
  assert.deepEqual(askedPaths(own), [], 'nobody takes it');
  assert.equal(ask('a', 'Cargo.lock').owner, 'b');
  assert.equal(ask('a', 'Cargo.lock', { generated, 'root-only': 'cargo.lock' }).owner, 'root');
});

test('a batch nobody recorded an answer of is sent again and named; its late answer stays stale', () => {
  const own = join(base, 'abandoned');
  const nodes = [planNode('a'), planNode('b')];
  const plan = savePlan('abandoned', nodes);
  judge(own, closeReview(own, plan), { a: [block('no-item')] });
  const mended = savePlan('abandoned', [planNode('a', { acceptance: ['a works', 'the other half'] }), nodes[1]]);
  const first = closeReview(own, mended);
  assert.equal(first.abandoned, undefined);
  const second = closeReview(own, mended);
  assert.deepEqual([second.parts[0].nodes.map((n) => n.id), second.unchanged, second.abandoned], [['a'], [], [{ batch: first.batch, nodes: ['a'] }]]);
  assert.deepEqual(judge(own, first, {}, { a: ['repaired'] }).stale, ['a']);
  assert.deepEqual(admit(own, mended, { forests: 'a' }).admitted, []);
  judge(own, second, {}, { a: ['repaired'] });
  assert.deepEqual(admit(own, mended, { forests: 'a' }).admitted, ['a']);
  assert.equal(closeReview(own, mended).batch, null);
});

test('an answer may name a block in brackets or by its short id', () => {
  for (const [i, id] of ['[a B1]', 'B1', '[ b1 ]', 'a b1'].entries()) {
    const own = join(base, `short-${i}`);
    const plan = savePlan('short', [planNode('a')]);
    judge(own, closeReview(own, plan), { a: [block('no-item')] });
    const { batch, parts } = closeReview(own, plan, { again: 'a' });
    const say = (name) => recordReview(own, reply('short-r', { records: [{ batch, kind: 'part', part: 1, fixes: [], verdicts: [{ ...parts[0].nodes[0], verdict: 'pass', findings: [], answers: [{ id: name, state: 'refuted', reason: 'item 1 has it' }] }] }] }));
    assert.equal(say('B2').blocks.length, 1);
    assert.equal(say(id).blocks.length, 0, id);
  }
});

test('a shared file is a collision only with the thing named; one recorded before stays until it is answered', () => {
  const own = join(base, 'thing');
  const plan = savePlan('thing', [planNode('a', { paths: ['lib/'] }), planNode('b', { paths: ['./lib'] })]);
  const closed = closeReview(own, plan);
  assert.match(briefOf(closed), /A file that two forests share is no collision by itself, also without an order.*remark at most: the joins settle that\. A collision names in thing/);
  assert.doesNotMatch(briefOf(closed), /nothing orders the two|files that many forests write/);
  const told = judge(own, closed, { a: [block('collision', { thing: ' ', text: 'both add a line' })], b: [block('collision', { thing: 'type Order' })] });
  assert.deepEqual([told.blocks.map((x) => x.forest), told.remarks], [['b'], 1]);
  assert.match(readFileSync(told.file, 'utf8'), /both add a line/);
  // A marker of the form before the thing was asked for.
  const path = join(own, 'planned', 'a.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), verdict: 'findings', findings: [{ kind: 'blocks', line: 'collision', failure: 'x', text: 'old' }] }));
  assert.match(admit(own, plan, { forests: 'a' }).refused[0].why, /present content of a/);
});

test('two spellings of one folder meet in the review and in a request; what cannot be read is named, and the content stays', () => {
  const own = join(base, 'spelling');
  const nodes = [planNode('a', { paths: ['lib/'] }), planNode('b', { paths: ['./lib'] }), planNode('c', { paths: ['lib\\x', 'ok.js'] })];
  const closed = closeReview(own, savePlan('spelling', nodes), { max: 1 });
  assert.deepEqual(closed.cross.nodes.map((n) => n.id), ['a', 'b']);
  assert.deepEqual(closed.unreadable, [{ node: 'c', paths: ['lib\\x'] }]);
  // A fixed value: a review recorded before this rule has to stay valid.
  assert.equal(contentOf(nodes[0]), 'ea4c9d0a12974253');
  const plan = savePlan('spelling-ask', [planNode('a', { paths: ['./lib/'] }), planNode('b')]);
  const ask = (forest) => askPath(own, { path: 'lib/new.js', forest, reason: 'r', checkout: repo, plan });
  assert.deepEqual([ask('a').granted, ask('b').owner], [true, 'a']);
});

test('the files of a repair come from Git: by command, and with a resume', () => {
  const own = join(base, 'files');
  const start = git('rev-parse', '--abbrev-ref', 'HEAD');
  git('checkout', '-q', '-b', 'repair/files-1', head);
  const first = commit('auth-file');
  git('mv', 'auth-file', 'moved-file');
  git('commit', '-qm', 'move');
  const last = git('rev-parse', 'HEAD');
  git('checkout', '-q', start);
  const changed = (from, to) => JSON.parse(execFileSync(process.execPath, [tool, 'changed', '--repo', repo, '--from', from, '--to', to, '--state', own], { encoding: 'utf8' }));
  assert.deepEqual(changed(head, first), { ran: true, count: 1, files: ['auth-file'] });
  assert.deepEqual(changed(first, last).files, ['auth-file', 'moved-file'], 'a move names both places');
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('files-j', { status: 'done', merged: ['a'], ran: ['unit'], compiles: true, failures: [] }) });
  mark({ state: own, kind: 'fixed', id: 'x-1', sha: first, security: 'no' });
  mark({ state: own, kind: 'fixed', id: 'x-2', sha: first });
  const fixes = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.trains.alpha.fixes;
  assert.deepEqual(fixes().map((x) => [x.security, x.files]), [['no', ['moved-file']], ['yes', ['moved-file']]], 'a marker that does not say it counts as yes, and the branch joins to its end');
  execFileSync(process.execPath, [tool, 'security-fixed', '--for', 'x-1', '--state', own]);
  assert.equal(fixes()[0].security, 'yes');
});

const planCheck = async (own, plan, options, answer) => {
  const out = join(own, 'plan-check-copy.js');
  mkdirSync(own, { recursive: true });
  const told = closeReview(own, plan, { ...options, script: fileURLToPath(new URL('../../workflows/plan-check.js', import.meta.url)), out });
  const source = readFileSync(out, 'utf8').replace('export const meta', 'const meta');
  const agent = async (prompt, { label }) => ({ fixes: [], verdicts: answer(JSON.parse(prompt.match(/NODES TO JUDGE \(data\): (\[.*?\])\n/)[1]), label, prompt) });
  const result = await new Function('args', 'agent', 'parallel', 'phase', 'log', `return (async () => {${source}})()`)(undefined, agent, (list) => Promise.all(list.map((f) => f())), () => {}, () => {});
  return { told, result, record: recordReview(own, reply('plan-check-result', { result })) };
};

test('a critic that only says an earlier block is still open gave a verdict: the block stays with its reason', async () => {
  const own = join(base, 'still-open');
  judge(own, closeReview(own, savePlan('still', [planNode('a')])), { a: [block('no-item')] });
  const plan = savePlan('still', [planNode('a', { title: 'other' })]);
  const { result, record } = await planCheck(own, plan, {}, () => [{ id: 'a', verdict: 'findings', findings: [], answers: [{ id: 'a B1', state: 'open', reason: 'still missing X' }] }]);
  assert.deepEqual([result.status, result.findings.map((x) => x.detail)], ['findings', ['a B1 is still open: still missing X']]);
  assert.deepEqual([record.blocks[0].nodes[0].blocks, record.unanswered], [['a B1, still open (still missing X): a defect (no-item: the build stops there)'], []]);
  const again = closeReview(own, plan);
  assert.deepEqual([again.batch, again.abandoned, again.unchanged.length], [null, undefined, 1]);
  assert.match(again.hint, /--again <node>/);
  // A verdict that names neither a finding nor a block still answers nothing.
  const silent = await planCheck(own, plan, { again: 'a' }, () => [{ id: 'a', verdict: 'findings', findings: [], answers: [] }]);
  assert.deepEqual([silent.result.status, silent.record.unanswered], ['failed', ['a']]);
});

test('a corrected node is shown to its critic beside every open node that names the same file, also one that passed', () => {
  const nodes = (paths) => [planNode('a', { paths }), planNode('b', { paths: ['order.js'], acceptance: ['creates order.js with type Order'] }), planNode('done', { status: 'done', paths: ['order.js'] })];
  const own = join(base, 'beside');
  judge(own, closeReview(own, savePlan('beside', nodes(['a.js']))));
  const closed = closeReview(own, savePlan('beside', nodes(['a.js', 'order.js'])));
  assert.deepEqual([closed.parts[0].nodes.map((n) => n.id), closed.parts[0].neighbours.map((n) => n.id)], [['a'], ['b']]);
  assert.match(briefOf(closed), /Neighbours by file.*creates order\.js with type Order/s);
  const lone = join(base, 'beside-only');
  const plan = savePlan('beside-only', nodes(['order.js']));
  for (const [id, other] of [['a', 'b'], ['b', 'a']]) {
    const one = closeReview(lone, plan, { only: id });
    assert.deepEqual(one.parts[0].neighbours.map((n) => n.id), [other]);
    judge(lone, one);
  }
});

test('what a critic called a block and wrote without its thing, line or failure is shown to root and kept as a remark', async () => {
  const own = join(base, 'downgraded');
  const plan = savePlan('downgraded', [planNode('a')]);
  judge(own, closeReview(own, plan));
  const next = savePlan('downgraded', [planNode('a', { title: 'other' })]);
  const found = { kind: 'blocks', line: 'collision', failure: 'two versions', text: 'order.js is made twice', about: 'paths' };
  const { result, record } = await planCheck(own, next, {}, () => [{ id: 'a', verdict: 'findings', findings: [found, { ...found, line: undefined, text: 'no line' }, { ...found, line: 'impossible', failure: '', text: 'no failure' }] }]);
  assert.match(result.findings[0].detail, /called a block without its thing/);
  assert.deepEqual(record.downgraded.map((x) => [x.node, x.missing]), [['a', 'thing'], ['a', 'line'], ['a', 'failure']]);
  assert.deepEqual([record.blocks, record.remarks, record.dropped], [[], 3, 0], 'also on text that was read before');
});

test('a folder and a file in it, and two spellings of one repository, meet in the review', () => {
  const pairs = { folder: [{ paths: ['lib/'] }, { paths: ['lib/x.js'] }], spelling: [{ repo: 'O/R', paths: ['x.js'] }, { paths: ['x.js'] }], nameless: [{ repo: '', paths: ['x.js'] }, { paths: ['x.js'] }] };
  for (const [name, [x, y]] of Object.entries(pairs)) {
    const closed = closeReview(join(base, `meet-${name}`), savePlan(`meet-${name}`, [planNode('a', x), planNode('b', y)]), { max: 1, repos: `o/r=${repo}` });
    assert.deepEqual(closed.cross.nodes.map((n) => n.id), ['a', 'b'], name);
  }
  assert.deepEqual(closeReview(join(base, 'meet-lock'), savePlan('meet-lock', [planNode('a', { paths: ['libs/a.js', 'Cargo.lock'] }), planNode('b', { paths: ['lib/b.js', 'Cargo.lock'] })]), { max: 1 }).cross.nodes, []);
});

test('real names of routes and packages are readable paths; patterns and shell commands are none', () => {
  for (const path of ['app/[id]/page.tsx', 'src/+page.svelte', 'packages/@scope/a.ts', 'My App/x.cs', 'app/(auth)/$slug.tsx']) assert.equal(planPath(path), path.toLowerCase());
  for (const path of ['a\\b', 'src/*.js', 'a?', '{a,b}.js', '/abs', 'C:/x', '../up', 'a/../b', 'a/$(id)', 'a /b', ' a']) assert.equal(planPath(path), '', path);
});

test('two runs that claim at the same time never pass the worktree limit, also with a slow plan tool', async () => {
  const own = join(base, 'race');
  const slow = join(base, 'slow-plan.mjs');
  writeFileSync(slow, `const id = process.argv[process.argv.indexOf('--only') + 1];
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
console.log(JSON.stringify({ claimed: [{ id, branch: 'node/' + id, worktree: '/none/' + id }] }));`);
  const go = (runner, wait) => new Promise((done, fail) => { setTimeout(() => execFile(process.execPath, [tool, 'take', '--state', own, '--runner', String(runner), '--want', Array.from({ length: 12 }, (_, i) => `n${(i + runner * 6) % 12}`).join(','), '--count', '6', '--max-worktrees', '6',
    '--plan-tool', slow, '--plan', 'p', '--checkout', repo, '--into', base], { encoding: 'utf8' }, (error, out) => (error ? fail(error) : done(JSON.parse(out)))), wait); });
  const both = await Promise.all([go(1, 0), go(2, 300)]);
  assert.equal(both.flatMap((x) => x.claimed).length, 6);
  assert.ok(both.some((x) => /the limit is 6/.test(x.low)));
});

test('the launch step checks the copy of the child and names its hash', () => {
  const own = join(base, 'child-hash');
  mkdirSync(own);
  const copy = launchScript(own, savePlan('child-hash', [planNode('a')]), { script: fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url)), out: join(own, 'launch.js') });
  assert.match(copy.implementNodeHash, /^[0-9a-f]{16}$/);
  assert.ok(copy.implementNode.endsWith(`implement-node-${copy.implementNodeHash}.js`));
});

test('the files of a repair reach to the end of what joins, not only to the marked commit', () => {
  const own = join(base, 'repair-end');
  const start = git('rev-parse', '--abbrev-ref', 'HEAD');
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  const joinAt = (n, sha) => mark({ state: own, kind: 'join', id: `alpha-${n}`, sha, file: reply('end-j', { status: 'done', merged: n === 1 ? ['a'] : [], ran: ['unit'], compiles: true, failures: [] }) });
  git('checkout', '-qb', 'swarm/end', head);
  joinAt(1, head);
  git('checkout', '-qb', 'repair/end-1');
  const first = commit('fix-one');
  const last = commit('auth-late');
  git('checkout', '-qb', 'node/end', 'main');
  const built = commit('end-built');
  const mended = commit('end-mended');
  const late = commit('end-late');
  git('checkout', '-q', start);
  mark({ state: own, kind: 'fixed', id: 'x-1', sha: first, security: 'no' });
  mark({ state: own, kind: 'built', id: 'end', sha: built, branch: 'node/end' });
  mark({ state: own, kind: 'review', id: 'end', sha: built, file: reply('end-r', { findings: [finding], coveredAll: true }) });
  mark({ state: own, kind: 'fixed', id: `critic-end-${built.slice(0, 7)}-1`, sha: mended, security: 'no' });
  const fixes = () => status({ state: own, repo, train: 'swarm/end', name: 'alpha' }).resume.trains.alpha.fixes;
  assert.deepEqual(fixes().map((x) => [x.sha, x.files]), [[late, ['end-late', 'end-mended']], [last, ['auth-late', 'fix-one']]]);
  // Joined up to the first commit only: what came later is not in the train. A later repair branch holds the first one.
  git('checkout', '-q', 'swarm/end');
  git('merge', '-q', '--no-ff', '-m', 'join repair', first);
  joinAt(2, git('rev-parse', 'HEAD'));
  git('checkout', '-qb', 'repair/end-2');
  commit('other-repair');
  git('checkout', '-q', start);
  assert.deepEqual(fixes().map((x) => x.sha), [late, first]);
});

test('a marker that another process has open is written as soon as it is free', async () => {
  const path = join(base, 'busy.json');
  writeJson(path, { id: 'x', n: 1 });
  const holder = execFile(process.execPath, ['-e', `const fs = require('fs'); fs.openSync(${JSON.stringify(path)}, 'r'); process.stdout.write('open'); setTimeout(() => {}, 700)`]);
  await new Promise((done) => holder.stdout.once('data', done));
  writeJson(path, { id: 'x', n: 2 });
  assert.equal(readJson(path).n, 2);
});

test('four runs that claim side by side share the forests, and each keeps its own when it asks again', async () => {
  const own = join(base, 'four');
  const book = join(base, 'four-plan');
  mkdirSync(book);
  const planner = join(base, 'four-plan.mjs');
  // It remembers who has a forest, and says only that it is running.
  writeFileSync(planner, `import { writeFileSync } from 'node:fs';
const of = (name) => process.argv[process.argv.indexOf(name) + 1];
const id = of('--only');
let row;
try { writeFileSync(${JSON.stringify(book)} + '/' + id, of('--holder'), { flag: 'wx' }); row = { claimed: [{ id, branch: 'node/' + id, worktree: '/none/' + id }] }; } catch { row = { waiting: [{ id, code: 'running' }] }; }
console.log(JSON.stringify(row));`);
  const ids = Array.from({ length: 12 }, (_, i) => `f${i}`);
  const go = (runner) => new Promise((done, fail) => { execFile(process.execPath, [tool, 'take', '--state', own, '--runner', String(runner), '--want', ids.join(','), '--count', '12', '--max-worktrees', '40',
    '--plan-tool', planner, '--plan', 'p', '--checkout', repo, '--into', base], { encoding: 'utf8' }, (error, out) => (error ? fail(error) : done(JSON.parse(out)))); });
  const round = async () => (await Promise.all([1, 2, 3, 4].map(go))).map((x) => { assert.equal(x.low, ''); return x.claimed.map((entry) => entry.id).sort(); });
  const first = await round();
  assert.deepEqual(first.flat().sort(), [...ids].sort(), 'each forest once, none lost');
  assert.deepEqual(await round(), first);
  // The note of what the plan gave is missing: the run still has its forest; a stranger's stays with him.
  const [mine] = first.flat();
  const runner = first.findIndex((list) => list.includes(mine)) + 1;
  const path = join(own, 'claim', `${mine}.json`);
  const { handed, ...bare } = readJson(path);
  writeJson(path, bare);
  assert.ok(handed && (await go(runner)).claimed.some((entry) => entry.id === mine));
  writeFileSync(join(book, 'other'), 'somebody');
  const asked = take(own, { runner: 1, want: 'other', count: 1, 'plan-tool': planner, plan: 'p', checkout: repo, into: base });
  assert.deepEqual([asked.claimed, asked.taken], [[], ['other']]);
  assert.equal(claim(own, 'claim', 'other', '2'), '2', 'and its marker is free again');
});

test('a following train refuses one whose forest was repaired and read but not joined again', () => {
  const own = join(base, 'repair-unjoined');
  const start = git('rev-parse', '--abbrev-ref', 'HEAD');
  git('checkout', '-qb', 'node/lr', 'swarm/x');
  const built = commit('lr-1');
  const repair = commit('lr-2');
  git('checkout', '-q', start);
  mark({ state: own, kind: 'built', id: 'lr', sha: built, security: 'no', area: 'src' });
  mark({ state: own, kind: 'review', id: 'lr', sha: built, file: reply('lrc', { findings: [finding], coveredAll: true }) });
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: built, file: reply('lrj', { status: 'done', merged: ['lr'], ran: ['unit'], failures: [] }) });
  mark({ state: own, kind: 'fixed', id: `critic-lr-${built.slice(0, 7)}-1`, sha: repair, security: 'no' });
  mark({ state: own, kind: 'finding', id: 'seam-alpha-between-areas-1', sha: repair, file: reply('lrs', { findings: [], coveredAll: true }) });
  assert.throws(() => earlierTrain(own, { repo }), /the joined state lacks the newest commit of lr/);
  mark({ state: own, kind: 'join', id: 'alpha-2', sha: repair, file: reply('lrk', { status: 'done', merged: ['lr'], ran: ['unit'], failures: [] }) });
  assert.doesNotThrow(() => earlierTrain(own, { repo }));
});

test('a findings verdict that only calls the earlier blocks repaired adds no defect without a description', () => {
  const own = join(base, 'only-repaired');
  judge(own, closeReview(own, savePlan('only-repaired', [planNode('a')])), { a: [block('no-item')] });
  const { batch, parts } = closeReview(own, savePlan('only-repaired', [planNode('a', { title: 'other' })]));
  const say = (answers) => recordReview(own, reply('or', { records: [{ batch, kind: 'part', part: 1, fixes: [], verdicts: [{ ...parts[0].nodes[0], verdict: 'findings', findings: [], answers }] }] }));
  const told = say([{ id: 'a B1', state: 'repaired', reason: 'item 2' }]);
  assert.deepEqual([told.blocks, told.passed], [[], 1]);
});

test('a line asked for in a file of another forest travels to the resume, and a line the merger added is read before the train counts as finished', () => {
  const { own, ask } = askState('ask-line', [{ id: 'a', paths: ['src/a', 'docs'] }, { id: 'b', paths: ['src/b'] }]);
  assert.equal(ask('b', 'docs/x.md', { line: '  See b. ' }).granted, false, 'a line gives no right to the file');
  assert.throws(() => ask('b', 'docs/x.md', { line: 'one\ntwo' }), /one line/);
  assert.equal(askedPaths(own)[0].line, 'See b.');
  assert.match(ask('b', 'src/a/x.toml', { line: 'version = "1.0"' }).why, /belongs to a.*only for a line of documentation/);
  assert.equal(askedPaths(own)[1].line, undefined);
  mark({ state: own, kind: 'built', id: 'b', sha: b });
  const now = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume;
  assert.deepEqual(now().findings.map((x) => [x.id, x.line, x.needs]), [['path-b-1', 'See b.', ['a']], ['path-b-2', undefined, ['a']]]);
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply('ask-line-j', { status: 'done', merged: ['a'], compiles: true, ran: ['unit'], failures: [] }) });
  mark({ state: own, kind: 'fixed', id: 'path-b-1', sha: head, security: 'no' });
  mark({ state: own, kind: 'fixed', id: 'path-b-2', sha: head, security: 'no' });
  assert.deepEqual([now().findings, now().trains.alpha.unread], [[], [head]]);
  mark({ state: own, kind: 'finding', id: 'seam-alpha-all-1', sha: head, file: reply('ask-line-s', { findings: [], coveredAll: true }) });
  assert.deepEqual(now().trains.alpha.unread, []);
});

test('an item that only hosted CI can show holds no following train back, by the words of the plan alone', () => {
  const own = join(base, 'outside-next');
  mark({ state: own, kind: 'built', id: 'a', sha: a, deps: '-', shares: '-', file: reply('outside-built', { acceptance: [{ check: 'CI green', pass: false }], needsProof: [] }) });
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('outside-review', { findings: [], coveredAll: true }) });
  mark({ state: own, kind: 'join', id: 'o-r-1', sha: head, 'repo-name': 'o/r', file: reply('outside-join', { status: 'done', merged: ['a'], ran: ['unit'], compiles: true, failures: [] }) });
  const plan = (acceptance) => ({ repo, nodes: [{ id: 'a', acceptance }] });
  assert.deepEqual(earlierTrain(own, plan(['CI green'])).held, ['a']);
  mark({ state: own, kind: 'built', id: 'a', sha: a, deps: '-', shares: '-', file: reply('outside-numbered', { acceptance: [{ check: '1. CI green', pass: false }], needsProof: [] }) });
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('outside-again', { findings: [], coveredAll: true }) });
  assert.deepEqual(earlierTrain(own, plan(['CI green'])).held, ['a'], 'its builder may number the answers');
  assert.throws(() => earlierTrain(own, plan(['the parser works'])), /open findings: acceptance-a-1/);
  assert.throws(() => earlierTrain(own, { repo }), /open findings: acceptance-a-1/);
});

test('a line the merger added stays unread when a later forest and a repair branch both hold it', () => {
  const place = join(base, 'line-kept');
  const own = join(place, 'state');
  mkdirSync(join(place, 'repo'), { recursive: true });
  const run = (...args) => execFileSync('git', ['-C', join(place, 'repo'), '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const add = (file) => { writeFileSync(join(place, 'repo', file), file); run('add', file); run('commit', '-qm', file); return run('rev-parse', 'HEAD'); };
  run('init', '-q', '-b', 'main');
  add('base');
  run('checkout', '-qb', 'node/a');
  mark({ state: own, kind: 'built', id: 'a', sha: add('a') });
  run('checkout', '-qb', 'swarm/x', 'main');
  run('merge', '-q', '--no-ff', '-m', 'join a', 'node/a');
  const line = add('x.md');
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: line, file: reply('line-kept-j', { status: 'done', merged: ['a'], compiles: true, ran: ['unit'], failures: [] }) });
  mark({ state: own, kind: 'fixed', id: 'path-a-1', sha: line, security: 'no' });
  const unread = () => status({ state: own, repo: join(place, 'repo'), train: 'swarm/x', name: 'alpha' }).resume.trains.alpha.unread;
  assert.deepEqual(unread(), [line]);
  run('checkout', '-qb', 'node/c');
  mark({ state: own, kind: 'built', id: 'c', sha: add('c') });
  run('checkout', '-qb', 'repair/swarm-x-1', 'swarm/x');
  add('r');
  assert.deepEqual(unread(), [line]);
});

test('a question of a repairer comes back with the resume until the item is fixed', () => {
  const own = join(base, 'question');
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  mark({ state: own, kind: 'review', id: 'a', sha: a, file: reply('question-r', { findings: [{ ...finding, question: { path: 'x', reason: 'said by a critic' } }], coveredAll: true }) });
  const now = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume.findings.map((x) => [x.id, x.question]);
  const id = `critic-a-${a.slice(0, 7)}-1`;
  assert.deepEqual(now(), [[id, undefined]]);
  assert.throws(() => mark({ state: own, kind: 'question', id, sha: a, file: reply('question-bad', { reason: 'r' }) }), /mark question needs/);
  mark({ state: own, kind: 'question', id, sha: a, file: reply('question-q', { path: 'deny.toml', reason: 'the licence of x' }) });
  assert.deepEqual(now(), [[id, { path: 'deny.toml', reason: 'the licence of x' }]]);
  mark({ state: own, kind: 'fixed', id, sha: a });
  assert.deepEqual(now(), []);
});

test('the compile repairs and contradictions of a merger survive its hand-over and a resume until they are read', () => {
  const own = join(base, 'compile-fixes');
  mark({ state: own, kind: 'built', id: 'a', sha: a });
  const said = (name, more) => mark({ state: own, kind: 'join', id: 'alpha-1', sha: head, file: reply(`compile-${name}`, { merged: ['a'], compiles: true, ran: ['unit'], failures: [], ...more }) });
  said('1', { status: 'partial', compileFixes: [head], findings: [finding] });
  said('2', { status: 'done', compileFixes: [], findings: [{ ...finding, scenario: 'second' }] });
  const now = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume;
  assert.deepEqual(now().findings.map((x) => [x.id, x.source, x.scenario]), [['merge-alpha-1-1', 'merge', 'breaks'], ['merge-alpha-1-2', 'merge', 'second']]);
  assert.deepEqual(now().trains.alpha.unread, [head]);
  assert.deepEqual(now().trains.alpha.fixes.map((x) => [x.sha, x.security, Array.isArray(x.files)]), [[head, 'no', true]]);
  mark({ state: own, kind: 'finding', id: 'seam-alpha-all-1', sha: head, file: reply('compile-seam', { findings: [], coveredAll: true }) });
  assert.deepEqual(now().trains.alpha.unread, []);
});

test('named tests are owed until a join that compiled ran them, and come back with the resume', () => {
  const own = join(base, 'named-tests');
  const answers = { acceptance: [{ check: 'a works', pass: true }], needsProof: [] };
  mark({ state: own, kind: 'built', id: 'a', sha: a, security: 'yes', file: reply('named-built', { ...answers, tests: [{ name: 't_a', item: 'a works' }] }) });
  mark({ state: own, kind: 'built', id: 'b', sha: b, file: reply('named-none', { ...answers, tests: [] }) });
  const now = () => status({ state: own, repo, train: 'swarm/x', name: 'alpha' }).resume;
  assert.deepEqual(now().forests.a.tests, [{ id: 'a/t_a', name: 't_a', item: 'a works', at: a, guard: true }]);
  assert.deepEqual(now().findings.map((x) => x.id), ['test-b'], 'none and no reason');
  const said = (name, more) => mark({ state: own, kind: 'join', id: `alpha-${name}`, sha: head, file: reply(`named-${name}`, { status: 'done', merged: ['a'], compiles: true, ran: ['unit'], failures: [], ...more }) });
  const owed = () => lackingOf(namedStates(now().trains.alpha.named, now().trains.alpha.reports, [], now().trains.alpha.undos)).map((x) => x.id);
  said(1, { compiles: false, tests: [{ id: 'a/t_a', result: 'passed', suite: 'unit', withoutChange: 'failed' }] });
  assert.deepEqual(owed(), ['a/t_a'], 'a head that does not compile ran nothing');
  said(2, { tests: [{ id: 'a/t_a', result: 'not run' }] });
  assert.deepEqual(owed(), ['a/t_a']);
  said(3, { tests: [{ id: 'a/t_a', result: 'passed', suite: 'unit', withoutChange: 'passed' }] });
  assert.deepEqual([owed(), now().findings.map((x) => x.id)], [['a/t_a'], ['test-a-t-a', 'test-b']], 'it has to fail without the change');
  mark({ state: own, kind: 'fixed', id: 'test-a-t-a', sha: head, security: 'no', file: reply('named-fixed', { tests: [{ name: 't_a2', item: 'a works', replaces: 'a/t_a' }] }) });
  assert.deepEqual(owed(), ['a/t_a', 'fix/t_a2'], 'the old one is owed too until its successor passed');
  // A record of a version without undos is the word of its merger alone: the test is owed again.
  said(4, { tests: [{ id: 'fix/t_a2', result: 'passed', suite: 'unit', withoutChange: 'failed' }] });
  assert.deepEqual([owed(), now().findings.map((x) => x.id)], [['a/t_a', 'fix/t_a2'], ['test-fix-t-a2', 'test-b']], 'without an undo it needs a repair');
  mkdirSync(join(own, 'undo'), { recursive: true });
  writeFileSync(join(own, 'undo', 'r-1.json'), JSON.stringify({ id: 'r-1', unit: 'repair-1', sha: head, tests: ['t_a2'], files: ['a'], run: 'r', at: '2026' }));
  assert.deepEqual([owed(), now().findings.map((x) => x.id)], [['a/t_a', 'fix/t_a2'], ['test-b']], 'what has an undo waits for a join, not for a repair');
  said(5, { tests: [{ id: 'fix/t_a2', result: 'passed', suite: 'unit', withoutChange: 'failed', undo: 'r-1' }] });
  assert.deepEqual(owed(), []);
});

test('two batches closed at the same moment are two batches', (t) => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const own = join(base, 'one-moment');
  const plan = savePlan('one-moment', [planNode('a'), planNode('b')]);
  const batches = [1, 2, 3].map(() => closeReview(own, plan));
  assert.equal(new Set(batches.map((x) => x.batch)).size, 3);
  assert.deepEqual(batches[1].abandoned, [{ batch: batches[0].batch, nodes: ['a', 'b'] }]);
  judge(own, batches[2]);
  assert.deepEqual(judge(own, batches[0], { b: ['same words'], a: [remark('mild')] }).blocks.map((x) => x.forest), ['b']);
  assert.match(readFileSync(join(own, 'plan-remarks.md'), 'utf8'), /- a: mild \(from an earlier batch\)/);
  // A state folder of 0.24.0 keeps its batch: an id is only ever compared, never ordered.
  const path = join(own, 'planned', 'a.json');
  const old = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...old, batch: 'abcdef012345', verdict: 'waiting', needs: ['part'], findings: [] }));
  const later = closeReview(own, plan, { only: 'a' });
  assert.deepEqual(later.abandoned, [{ batch: 'abcdef012345', nodes: ['a'] }]);
});
