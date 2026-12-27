// Which commit holds which: read from Git once, answered as Git answers one by one, also in a shallow or damaged clone;
// and the chain of earlier trains that a following train stands on.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mark, status } from '../../scripts/swarm-train.mjs';
import { ancestry } from '../../scripts/swarm-train/state.mjs';
import { closeReview, recordReview } from '../../scripts/swarm-train/plan-review.mjs';
import { earlierTrain } from '../../scripts/swarm-train/status.mjs';

const base = mkdtempSync(join(tmpdir(), 'swarm-ancestry-'));
after(() => rmSync(base, { recursive: true, force: true }));
const tool = fileURLToPath(new URL('../../scripts/swarm-train.mjs', import.meta.url));
const script = fileURLToPath(new URL('../../workflows/swarm-roadmap.js', import.meta.url));
const gitAt = (repo, input) => (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'ignore'] }).trim();
const json = (name, value) => { const file = join(base, `${name}.json`); writeFileSync(file, JSON.stringify(value)); return file; };
/** The answer of Git to one question, as every command asked it before. */
const oneByOne = (repo, sha, ref) => spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', sha, ref], { stdio: 'ignore' }).status === 0;

/** A repository from [parents, branch] rows; `when(i)` is the date of a commit. Returns the commit ids in order. */
function history(name, rows, when = (i) => i) {
  const repo = join(base, name);
  execFileSync('git', ['init', '-q', '-b', 'none', repo]);
  const text = rows.map(([parents, branch], i) => `commit refs/heads/${branch}\nmark :${i + 1}\ncommitter t <t@example.com> ${1700000000 + when(i) * 60} +0000\ndata ${`${i}`.length}\n${i}\n${
    parents.length ? parents.map((p, k) => `${k ? 'merge' : 'from'} :${p + 1}\n`).join('') : ''}M 100644 inline f${i}\ndata 1\nx\n\n`).join('');
  gitAt(repo, text)('fast-import', '--quiet', '--force', `--export-marks=${join(base, `${name}.marks`)}`);
  const found = new Map(readFileSync(join(base, `${name}.marks`), 'utf8').trim().split('\n').map((line) => [Number(line.slice(1).split(' ')[0]), line.split(' ')[1]]));
  return { repo, git: gitAt(repo), ids: rows.map((_, i) => found.get(i + 1)) };
}
/** Small, repeatable random numbers. */
const dice = (seed) => { let x = seed; return (n) => { x = (x * 48271) % 2147483647; return x % n; }; };

test('one reading answers as Git does one by one: random histories, dates out of order, tags, short, unknown and foreign names', () => {
  for (const seed of [11, 222, 3333]) {
    const roll = dice(seed);
    const size = 40;
    const rows = Array.from({ length: size }, (_, i) => [i === 0 || roll(12) === 0 ? [] : [...new Set(Array.from({ length: 1 + (roll(3) === 0 ? 1 + roll(2) : 0) }, () => Math.max(0, i - 1 - roll(6))))], `b${i}`]);
    const { repo, git, ids } = history(`random-${seed}`, rows, () => roll(size));
    git('tag', '-a', 'noted', '-m', 'x', ids[20]);
    git('tag', '-a', 'twice', '-m', 'x', 'noted');
    const blob = git('rev-parse', `${ids[3]}:f3`);
    const names = [...ids, ...ids.slice(0, 9).map((id) => id.slice(0, 9)), ids[5].toUpperCase(), 'b7', 'b30', 'refs/heads/b39', 'noted', git('rev-parse', 'twice'), blob, 'deadbeef', 'f'.repeat(40), 'no/such', '', 'two\nlines', undefined];
    const { holds, gap } = ancestry(repo, names);
    assert.equal(gap, '');
    let yes = 0;
    for (let i = 0; i < 90; i++) {
      // The later rows hold the earlier ones, so half of the questions go that way.
      const [x, y] = i % 2 ? [names[roll(20)], names[20 + roll(20)]] : [names[roll(names.length)], names[roll(names.length)]];
      const said = oneByOne(repo, String(x), String(y));
      yes += said;
      assert.equal(holds(x, y), said, `${seed}: ${x} in ${y}`);
    }
    assert.ok(yes > 9, `${yes} of 90 are contained`);
    // A name nobody announced is asked for by itself.
    assert.equal(ancestry(repo, []).holds(ids[0], ids[0]), true);
  }
});

test('a commit of the base, a rebased branch and two repositories: each answers for itself', () => {
  // 0-1 base, 2 the branch before its rebase, 3 after it, 4 the train that merged it.
  const rows = [[[], 'main'], [[0], 'main'], [[0], 'old'], [[1], 'node/a'], [[1, 3], 'swarm/x']];
  const one = history('first', rows);
  const two = history('second', rows, (i) => i + 100);
  const { holds } = ancestry(one.repo, ['swarm/x', ...one.ids, ...two.ids]);
  assert.deepEqual(one.ids.map((id) => holds(id, 'swarm/x')), [true, true, false, true, true]);
  assert.deepEqual(two.ids.map((id) => holds(id, 'swarm/x')), rows.map(() => false));
  const contained = JSON.parse(execFileSync(process.execPath, [tool, 'contained', '--state', join(base, 'asked'), '--repo', one.repo, '--head', one.ids[4], '--units', one.ids.map((id, i) => `u${i}=${id}`).join(',')], { encoding: 'utf8' }));
  assert.deepEqual(contained, { ran: true, contained: ['u0', 'u1', 'u3', 'u4'] });
});

test('a shallow or damaged clone is named, and nothing is guessed to be contained', () => {
  const rows = Array.from({ length: 8 }, (_, i) => [i ? [i - 1] : [], 'swarm/x']);
  const full = history('whole', rows);
  const ids = full.ids;
  const shallow = join(base, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth', '3', '--branch', 'swarm/x', pathToFileURL(full.repo).href, shallow], { stdio: 'ignore' });
  const cut = ancestry(shallow, [...ids, 'swarm/x']);
  assert.match(cut.gap, /is a shallow clone/);
  assert.deepEqual(ids.map((id) => cut.holds(id, 'swarm/x')), ids.map((id) => oneByOne(shallow, id, 'swarm/x')));
  const own = join(base, 'shallow-state');
  mark({ state: own, kind: 'join', id: 'alpha-1', sha: ids[7], file: json('sj', { status: 'done', ran: ['unit'], failures: [], merged: [] }) });
  assert.match(status({ state: own, repo: shallow, train: 'swarm/x' }).gap, /shallow/);
  assert.match(earlierTrain(own, { repo: shallow }).gap, /shallow/);
  // One commit in the middle is gone.
  rmSync(join(full.repo, '.git', 'objects', ids[4].slice(0, 2), ids[4].slice(2)));
  const damaged = ancestry(full.repo, [...ids, 'swarm/x']);
  assert.match(damaged.gap, /objects are missing or damaged/);
  assert.deepEqual(ids.map((id) => damaged.holds(id, 'swarm/x')), ids.map((id) => oneByOne(full.repo, id, 'swarm/x')));
  assert.equal(damaged.holds(ids[0], 'swarm/x'), false);
  const told = JSON.parse(execFileSync(process.execPath, [tool, 'contained', '--state', own, '--repo', full.repo, '--head', ids[7], '--units', `new=${ids[6]},old=${ids[1]}`], { encoding: 'utf8' }));
  assert.deepEqual([told.contained, /damaged/.test(told.gap)], [['new'], true]);
});

/** A finished run: `count` forests on branches of their own above `from`, one with a repair, and one join that holds them. */
function finished(repo, name, from, count, { prefix = name, repair = true } = {}) {
  const git = gitAt(repo);
  const state = join(base, `state-${name}`);
  const commit = (parents) => git('commit-tree', `${from}^{tree}`, ...parents.flatMap((p) => ['-p', p]), '-m', `${name} ${Math.random()}`);
  let head = from;
  const ids = Array.from({ length: count }, (_, i) => `${prefix}-${i + 1}`);
  for (const [i, id] of ids.entries()) {
    const built = commit([from]);
    const last = repair && i === 0 ? commit([built]) : built;
    git('branch', `node/${id}`, last);
    mark({ state, kind: 'started', id, sha: built, branch: `node/${id}`, worktree: join(base, 'none', id) });
    mark({ state, kind: 'built', id, sha: built, branch: `node/${id}`, security: 'no', area: 'src', shares: ' ', file: json('built', { acceptance: [{ check: 'works', pass: true }], needsProof: [] }) });
    mark({ state, kind: 'review', id, sha: built, file: json('review', { findings: last === built ? [] : [{ severity: 'high', where: 'x', scenario: 's' }], coveredAll: true }) });
    if (last !== built) mark({ state, kind: 'fixed', id: `critic-${id}-${built.slice(0, 7)}-1`, sha: last, security: 'no' });
    head = commit([head, last]);
  }
  git('update-ref', `refs/heads/swarm/${name}`, head);
  mark({ state, kind: 'join', id: 'alpha-1', sha: head, file: json('join', { status: 'done', compiles: true, ran: ['unit'], failures: [], merged: ids }) });
  mark({ state, kind: 'finding', id: 'seam-alpha-between-areas-1', sha: head, file: json('seam', { findings: [], coveredAll: true }) });
  return { state, head, ids };
}
const start = (name) => { const { repo, ids } = history(name, [[[], 'main'], [[0], 'main']]); return { repo, from: ids[1] }; };
const planOf = (name, ids) => json(name, { nodes: ids.map((id) => ({ id, title: id, repo: 'alpha', status: 'pending', deps: [], gated: false, gate: '', acceptance: [`${id} works`], brief: id, paths: [`${id}.js`], security: false })) });
const launch = (plan, state, ...more) => {
  const out = join(base, `${Math.random()}.js`);
  const r = spawnSync(process.execPath, [tool, 'launch', plan, '--state', state, '--script', script, '--out', out, ...more], { encoding: 'utf8' });
  if (r.status) throw new Error(r.stderr);
  return { ...JSON.parse(r.stdout), given: JSON.parse(readFileSync(out, 'utf8').match(/^const given = (.*)$/m)[1]) };
};

test('the number of Git calls does not grow with the forests, for status, contained, clean and launch --after', () => {
  const counted = (count) => {
    const { repo, from } = start(`calls-${count}`);
    const { state, head, ids } = finished(repo, `calls${count}`, from, count);
    const open = join(base, `open-${count}`);
    gitAt(repo)('worktree', 'add', '-q', '--detach', open, `node/${ids[0]}`);
    const calls = (command, ...args) => {
      const trace = join(base, `trace-${count}-${command}`);
      const r = spawnSync(process.execPath, [tool, command, ...args], { encoding: 'utf8', env: { ...process.env, GIT_TRACE: trace } });
      assert.equal(r.status, 0, r.stderr);
      return readFileSync(trace, 'utf8').split('\n').filter((line) => /trace: (built-in|exec): /.test(line)).length;
    };
    const plan = planOf(`calls-${count}`, [...ids, 'later']);
    return [calls('status', '--state', state, '--repo', repo, '--train', `swarm/calls${count}`),
      calls('contained', '--state', state, '--repo', repo, '--head', head, '--units', ids.map((id) => `${id}=node/${id}`).join(',')),
      calls('clean', '--state', state, '--repo', repo, '--train', `swarm/calls${count}`),
      calls('launch', plan, '--state', join(base, `next-${count}`), '--script', script, '--out', join(base, `next-${count}.js`), '--after', state, '--repo', repo)];
  };
  const [few, many] = [counted(2), counted(9)];
  assert.deepEqual(many, few);
  assert.ok(few.every((calls) => calls <= 12), few.join());
});

test('clean keeps a worktree the train does not hold, and removes the one it holds', () => {
  const { repo, from } = start('cleaning');
  const git = gitAt(repo);
  const { state, ids } = finished(repo, 'cleaning', from, 3);
  const places = ids.map((id) => { const path = join(base, `wt-${id}`); git('worktree', 'add', '-q', path, `node/${id}`); mark({ state, kind: 'started', id, sha: from, branch: `node/${id}`, worktree: path }); return path; });
  gitAt(places[1])('commit', '-q', '--allow-empty', '-m', 'later');
  writeFileSync(join(places[2], 'left.txt'), 'x');
  const told = JSON.parse(execFileSync(process.execPath, [tool, 'clean', '--state', state, '--repo', repo, '--train', 'swarm/cleaning'], { encoding: 'utf8' }));
  assert.deepEqual(told.map((row) => row.status), ['retired', 'retained', 'retained']);
  assert.deepEqual(places.map((path) => existsSync(path)), [false, true, true], 'a later commit and an open file both stay');
});

test('a third train stands on the second and the first: neither is built again', () => {
  const { repo, from } = start('chain');
  const one = finished(repo, 'one', from, 2);
  const plan = planOf('chain', ['one-1', 'one-2', 'two-1', 'three-1']);
  const { batch, parts } = closeReview(one.state, plan);
  recordReview(one.state, json('chain-r', { records: [{ batch, kind: 'part', part: 1, fixes: [], verdicts: parts[0].nodes.map(({ id, demand }) => ({ id, demand, verdict: 'pass', findings: [] })) }] }));
  const second = join(base, 'state-two');
  assert.deepEqual(launch(plan, second, '--after', one.state, '--repo', repo).after, ['state-one']);
  // A copy without the chain would build the first train a second time.
  assert.throws(() => launch(plan, second), /this run follows state-one, which holds one-1, one-2: give --after/);
  const two = finished(repo, 'two', one.head, 1);
  const third = launch(plan, join(base, 'state-three'), '--after', two.state, '--repo', repo);
  assert.deepEqual(third.after, ['state-one', 'state-two']);
  assert.deepEqual(third.given.nodes.map((n) => [n.id, n.status]), [['one-1', 'done'], ['one-2', 'done'], ['two-1', 'done'], ['three-1', 'pending']]);
  assert.deepEqual([third.given.bases, third.given.planReview.nodes.length], [{ '': two.head }, 4]);
  // And a fourth on all three.
  finished(repo, 'three', two.head, 1);
  assert.deepEqual(earlierTrain(join(base, 'state-three'), { repo }).held, ['one-1', 'one-2', 'two-1', 'three-1']);
  assert.throws(() => launch(plan, one.state, '--after', two.state, '--repo', repo), /state folder of its own/);
});

test('a break in the chain is refused with its name', () => {
  const { repo, from } = start('breaks');
  const other = start('elsewhere').repo;
  const plan = planOf('breaks', ['low-1', 'low-2', 'mid-1', 'top-1']);
  const low = finished(repo, 'low', from, 2);
  assert.throws(() => earlierTrain(low.state, { repo: other }), /does not know [0-9a-f]+, the last joined state/, 'another checkout proves nothing');
  const middle = join(base, 'state-mid');
  launch(plan, middle, '--after', low.state, '--repo', repo);
  const mid = finished(repo, 'mid', low.head, 1);
  const next = () => earlierTrain(middle, { repo });
  assert.deepEqual(next().held, ['low-1', 'low-2', 'mid-1']);
  const without = (path, why) => {
    const text = readFileSync(join(low.state, path), 'utf8');
    rmSync(join(low.state, path));
    assert.throws(next, why, path);
    writeFileSync(join(low.state, path), text);
    assert.doesNotThrow(next);
  };
  const name = /state-mid stands on the train state-low \(.*\), and that link of the chain is broken: /;
  const broken = (why) => new RegExp(name.source + why.source);
  without('review/low-2.json', broken(/.*without a finished critic/));
  without('finding/seam-alpha-between-areas-1.json', broken(/.*reading of its repair/));
  without('join/alpha-1.json', broken(/.*holds no joined state/));
  // The first train went on after the second one had started: the second does not hold that.
  const git = gitAt(repo);
  const later = git('commit-tree', `${from}^{tree}`, '-p', low.head, '-m', 'later');
  const joinOf = (n, sha, merged) => mark({ state: low.state, kind: 'join', id: `alpha-${n}`, sha, file: json('later', { status: 'done', compiles: true, ran: ['unit'], failures: [], merged }) });
  joinOf(2, later, []);
  assert.throws(next, new RegExp(`broken between state-low and state-mid: the joined state ${mid.head} of state-mid does not hold ${later}`));
  rmSync(join(low.state, 'join', 'alpha-2.json'));
  // A forest that the second train counted as done and the first no longer names.
  const text = readFileSync(join(low.state, 'join', 'alpha-1.json'), 'utf8');
  writeFileSync(join(low.state, 'join', 'alpha-1.json'), text.replace('"low-1",', ''));
  assert.throws(next, broken(/its joined states no longer hold low-1/));
  writeFileSync(join(low.state, 'join', 'alpha-1.json'), text);
  const chain = readFileSync(join(middle, 'chain.json'), 'utf8');
  writeFileSync(join(middle, 'chain.json'), chain.slice(0, 20));
  assert.throws(next, /the chain of earlier trains of state-mid is damaged/);
  writeFileSync(join(middle, 'chain.json'), chain.replaceAll('state-low', 'state-gone'));
  assert.throws(next, /stands on the train state-gone .*holds no joined state/);
});

test('a chain over two repositories keeps the head of the one the second train left alone', () => {
  const alpha = start('chain-alpha');
  const beta = start('chain-beta');
  const state = join(base, 'state-both');
  for (const [name, { from }] of [['alpha', alpha], ['beta', beta]]) mark({ state, kind: 'join', id: `${name}-1`, sha: from, 'repo-name': name, file: json('both', { status: 'done', compiles: true, ran: ['unit'], failures: [], merged: [] }) });
  const repos = `alpha=${alpha.repo},beta=${beta.repo}`;
  const plan = planOf('both', ['x']);
  const next = join(base, 'state-only-alpha');
  launch(plan, next, '--after', state, '--repos', repos);
  const head = gitAt(alpha.repo)('commit-tree', `${alpha.from}^{tree}`, '-p', alpha.from, '-m', 'on');
  mark({ state: next, kind: 'join', id: 'alpha-1', sha: head, 'repo-name': 'alpha', file: json('only', { status: 'done', compiles: true, ran: ['unit'], failures: [], merged: [] }) });
  assert.deepEqual(earlierTrain(next, { repos }).bases, { beta: beta.from, alpha: head });
  assert.throws(() => earlierTrain(next, { repo: alpha.repo }), /state-only-alpha stands on the train state-both .*name the checkout of/);
});

test('clean ends after its time and names the rest; the next one goes on', () => {
  const { repo, from } = start('parts');
  const { state, ids } = finished(repo, 'parts', from, 3);
  for (const id of ids) { const path = join(base, `part-${id}`); gitAt(repo)('worktree', 'add', '-q', path, `node/${id}`); mark({ state, kind: 'started', id, sha: from, branch: `node/${id}`, worktree: path }); }
  const once = () => JSON.parse(execFileSync(process.execPath, [tool, 'clean', '--state', state, '--repo', repo, '--train', 'swarm/parts', '--seconds', '0'], { encoding: 'utf8' })).map((row) => row.status);
  assert.deepEqual([once(), once(), once(), once()], [['retired', 'later', 'later'], ['retired', 'later'], ['retired'], []]);
});
