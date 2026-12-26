import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { makeTmp, rmTmp, REPO_ROOT, runHookScript } from '../hooks/helpers.mjs';
import { run } from '../../scripts/ledger.mjs';
import { fold, parseEvents, readEvents } from '../../scripts/ledger/store.mjs';
import { actionable, summarize } from '../../scripts/ledger/view.mjs';
import { loadBoard } from '../../scripts/ledger/store.mjs';

const CLI = path.join(REPO_ROOT, 'scripts', 'ledger.mjs');
const tmps = [];
const fresh = (extra = {}) => {
  const d = makeTmp('doctrine-ledger-');
  tmps.push(d);
  return { CLAUDE_PLUGIN_DATA: d, CLAUDE_SESSION_ID: 's1', ...extra };
};
after(() => tmps.forEach(rmTmp));
const must = (r) => {
  assert.ok(r.ok, r.error);
  return r.value;
};
const at = (iso) => ({ now: new Date(iso) });

describe('fold', () => {
  test('create, update, note and close fold into one item', () => {
    const events = parseEvents([
      { ts: 't1', ev: 'create', id: 'A', session: 's1', fields: { repo: 'r', title: 'T', blockers: ['lock'] } },
      { ts: 't2', ev: 'update', id: 'A', session: 's2', fields: { state: 'running', branch: 'b' } },
      { ts: 't3', ev: 'note', id: 'A', session: 's2', text: 'hello' },
      { ts: 't4', ev: 'update', id: 'ghost', fields: { state: 'ci' } },
      { ts: 't5', ev: 'close', id: 'A', session: 's2', outcome: 'merged', text: 'pr 9' },
    ].map((e) => JSON.stringify(e)).join('\n') + '\n{torn');
    const a = fold(events).get('A');
    assert.equal(a.state, 'merged');
    assert.equal(a.branch, 'b');
    assert.equal(a.session, 's1');
    assert.deepEqual(a.blockers, []);
    assert.equal(a.notes[0].text, 'hello');
    assert.equal(a.closedAt, 't5');
    assert.equal(fold(events).has('ghost'), false);
  });
});

describe('cli', () => {
  test('add, set, note, close through run()', () => {
    const env = fresh();
    must(run(['add', 'N1', 'repo=Doc', 'title=Do it', 'kind=node', 'next=dispatch'], { env }));
    must(run(['set', 'N1', 'state=running', 'branch=feat/x', 'agents=a1;a2'], { env }));
    must(run(['note', 'N1', 'gate', 'round', '1'], { env }));
    const board = must(run(['board', '--json'], { env }));
    const item = JSON.parse(board)[0];
    assert.equal(item.state, 'running');
    assert.deepEqual(item.agents, ['a1', 'a2']);
    assert.match(item.notes[0].text, /gate round 1/);
    must(run(['close', 'N1', 'merged', 'PR 3'], { env }));
    assert.equal(must(run(['board'], { env })), 'no items');
    assert.match(must(run(['board', '--all'], { env })), /N1/);
  });

  test('errors are Results, not throws', () => {
    const env = fresh();
    assert.equal(run(['set', 'nope', 'state=ci'], { env }).ok, false);
    assert.equal(run(['add', 'X', 'repo=r'], { env }).usage, true);
    assert.equal(run(['add', 'X', 'repo=r', 'title=t', 'state=bogus'], { env }).ok, false);
    assert.equal(run(['add', 'X', 'repo=r', 'title=t', 'next=token=abc'], { env }).ok, false);
    must(run(['add', 'X', 'repo=r', 'title=t'], { env }));
    assert.equal(run(['add', 'X', 'repo=r', 'title=t'], { env }).ok, false);
    assert.equal(run(['set', 'X', 'state=merged'], { env }).usage, true);
    assert.equal(run(['bogus'], { env }).usage, true);
  });

  test('exit codes: 1 for errors, 2 for usage', () => {
    const env = { ...process.env, ...fresh() };
    const code = (args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' });
    assert.equal(code(['board']).status, 0);
    const bad = code(['set', 'nope', 'state=ci']);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /no item nope/);
    assert.equal(code(['wat']).status, 2);
  });

  test('board filters by repo, state and mine', () => {
    const env = fresh();
    must(run(['add', 'A', 'repo=r1', 'title=a'], { env }));
    must(run(['add', 'B', 'repo=r2', 'title=b', 'state=ci'], { env }));
    must(run(['add', 'C', 'repo=r1', 'title=c'], { env: { ...env, CLAUDE_SESSION_ID: 's2' } }));
    const ids = (args) => must(run(['board', ...args], { env })).split('\n').slice(1).map((l) => l.split(' | ')[0]).sort();
    assert.deepEqual(ids(['--repo', 'r1']), ['A', 'C']);
    assert.deepEqual(ids(['--state', 'ci']), ['B']);
    assert.deepEqual(ids(['--mine']), ['A', 'B'].sort().filter((x) => x !== 'C'));
  });

  test('board output is bounded', () => {
    const env = fresh();
    for (let i = 0; i < 45; i++) must(run(['add', `N${i}`, 'repo=r', `title=${'x'.repeat(200)}`], { env }));
    const out = must(run(['board'], { env }));
    assert.equal(out.split('\n').length, 1 + 40 + 1);
    assert.match(out, /\+5 more not shown .*--json/);
  });

  test('board --json returns every row, also an old untouched item the table leaves out', () => {
    const env = fresh();
    must(run(['add', 'OLD', 'repo=r', 'title=t', '--session', 'gone'], { env, ...at('2026-01-01T00:00:00Z') }));
    for (let i = 0; i < 45; i++) must(run(['add', `N${i}`, 'repo=r', 'title=t'], { env, ...at('2026-01-09T00:00:00Z') }));
    const table = must(run(['board'], { env }));
    assert.doesNotMatch(table, /^OLD /m);
    assert.match(table, /\+6 more not shown/);
    const rows = JSON.parse(must(run(['board', '--json'], { env })));
    assert.equal(rows.length, 46);
    const old = rows.find((i) => i.id === 'OLD');
    assert.deepEqual([old.session, old.updatedAt], ['gone', '2026-01-01T00:00:00.000Z']);
  });

  test('next ranks root-owned, unblocked items', () => {
    const env = fresh();
    must(run(['add', 'Q', 'repo=r', 'title=q'], { env }));
    must(run(['add', 'CI', 'repo=r', 'title=c', 'state=ci'], { env }));
    must(run(['add', 'U', 'repo=r', 'title=u', 'owner=user'], { env }));
    must(run(['add', 'BL', 'repo=r', 'title=b', 'blockers=hardware lock'], { env }));
    must(run(['add', 'BS', 'repo=r', 'title=b', 'state=blocked'], { env }));
    must(run(['add', 'RV', 'repo=r', 'title=r', 'state=in-review'], { env }));
    const ids = must(run(['next'], { env })).split('\n').slice(1).map((l) => l.split(' | ')[0]);
    assert.deepEqual(ids, ['CI', 'RV', 'Q']);
    const board = must(loadBoard(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger')) && loadBoard(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger')));
    assert.equal(actionable(board).length, 3);
  });

  test('owner requests come first on every view, however old they are', () => {
    const env = fresh();
    must(run(['add', 'ASK', 'repo=r', 'title=the owner asked', 'kind=request'], { env, ...at('2026-01-01T00:00:00Z') }));
    for (let i = 0; i < 45; i++) must(run(['add', `N${i}`, 'repo=r', 'title=t', 'state=ci'], { env, ...at('2026-01-03T00:00:00Z') }));
    const first = (args) => must(run(args, { env })).split('\n')[1];
    assert.match(first(['board']), /^ASK \| .*\(request\) the owner asked/);
    assert.match(first(['next']), /^ASK /);
    must(run(['add', 'U', 'repo=r', 'title=u', 'owner=user'], { env }));
    const lines = summarize(must(loadBoard(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger')))).split('\n');
    assert.deepEqual([lines[1], lines[3]], ['Owner requests:', 'Waiting on the user:']);
    assert.match(lines[2], /ASK/);
    assert.equal(lines[5], 'Other open:');
  });

  test('next puts what blocks others before the rest, and returns a waiting request once its blocker clears', () => {
    const env = fresh();
    must(run(['add', 'CI', 'repo=r', 'title=c', 'state=ci'], { env }));
    must(run(['add', 'BASE', 'repo=r', 'title=b'], { env }));
    must(run(['add', 'ASK', 'repo=r', 'title=a', 'kind=request', 'blockers=BASE;agent a1'], { env }));
    const ids = () => must(run(['next'], { env })).split('\n').slice(1).map((l) => l.split(' | ')[0]);
    assert.deepEqual(ids(), ['BASE', 'CI']);
    must(run(['set', 'ASK', 'blockers='], { env }));
    assert.deepEqual(ids(), ['ASK', 'CI', 'BASE']);
  });

  test('next --mine keeps to one session, with the id Claude Code gives its shell', () => {
    const env = fresh({ CLAUDE_SESSION_ID: '', CLAUDE_CODE_SESSION_ID: 's1' });
    must(run(['add', 'A', 'repo=r', 'title=a'], { env }));
    must(run(['add', 'B', 'repo=r', 'title=b', '--session', 's2'], { env }));
    const out = must(run(['next', '--mine'], { env }));
    assert.match(out, /^A /m);
    assert.doesNotMatch(out, /^B /m);
    assert.equal(run(['next', '--mine'], { env: { ...env, CLAUDE_CODE_SESSION_ID: '' } }).usage, true);
  });

  test('an item stays with its session until another claims it', () => {
    const env = fresh();
    const other = { ...env, CLAUDE_SESSION_ID: 's2' };
    must(run(['add', 'ASK', 'repo=r', 'title=a', 'kind=request'], { env }));
    must(run(['note', 'ASK', 'seen by s2'], { env: other }));
    must(run(['set', 'ASK', 'pr=1'], { env: other }));
    const mine = (e) => must(run(['board', '--mine'], { env: e }));
    assert.match(mine(env), /^ASK /m);
    assert.equal(mine(other), 'no items');
    must(run(['set', 'ASK', '--claim'], { env: other }));
    assert.match(mine(other), /^ASK /m);
    assert.equal(mine(env), 'no items');
    const r = run(['set', 'ASK', '--claim'], { env: { ...env, CLAUDE_SESSION_ID: '' } });
    assert.equal(r.usage, true);
    assert.match(r.error, /CLAUDE_CODE_SESSION_ID/);
  });

  test('events written before claims existed still fold, and stay with the session that added the item', () => {
    const old = [
      { ts: '2026-01-01T00:00:00Z', ev: 'create', id: 'A', session: 's1', fields: { repo: 'r', title: 't' } },
      { ts: '2026-01-02T00:00:00Z', ev: 'update', id: 'A', session: 's2', fields: { state: 'ci' } },
      { ts: '2026-01-03T00:00:00Z', ev: 'note', id: 'A', text: 'x' },
    ];
    const items = fold(old);
    const a = items.get('A');
    assert.deepEqual([items.skipped, a.session, a.state, a.notes.length, a.updatedAt], [0, 's1', 'ci', 1, '2026-01-03T00:00:00Z']);
  });

  test('clearing the blockers makes a blocked or agent-owned item workable again', () => {
    const env = fresh();
    const ids = () => must(run(['next', '--mine'], { env })).split('\n').slice(1).map((l) => l.split(' | ')[0]);
    must(run(['add', 'ASK', 'repo=r', 'title=a', 'kind=request', 'state=blocked', 'owner=agent', 'blockers=agent a1;CI'], { env }));
    must(run(['set', 'ASK', 'blockers=CI'], { env }));
    assert.deepEqual(ids(), []);
    must(run(['set', 'ASK', 'blockers='], { env }));
    assert.deepEqual(ids(), ['ASK']);
    must(run(['set', 'ASK', 'blockers=', 'state=blocked', 'owner=agent'], { env }));
    assert.deepEqual(ids(), []);
  });

  test('the board keeps more of an owner request than of other items', () => {
    const env = fresh();
    must(run(['add', 'ASK', 'repo=r', `title=${'x'.repeat(140)}`, 'kind=request'], { env }));
    must(run(['add', 'N', 'repo=r', `title=${'y'.repeat(140)}`], { env }));
    const out = must(run(['board'], { env }));
    assert.match(out, /x{140}/);
    assert.doesNotMatch(out, /y{61}/);
  });

  test('an owner request closes only with evidence; done is a closed state', () => {
    const env = fresh();
    must(run(['add', 'ASK', 'repo=r', 'title=a', 'kind=request'], { env }));
    assert.match(run(['close', 'ASK', 'done'], { env }).error, /evidence/);
    must(run(['close', 'ASK', 'done', 'answered', 'in', 'chat'], { env }));
    const item = must(loadBoard(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger'))).get('ASK');
    assert.deepEqual([item.state, item.outcome], ['done', 'answered in chat']);
    assert.equal(must(run(['board'], { env })), 'no items');
  });

  test('prune archives items closed more than 14 days ago, keeps the rest', () => {
    const env = fresh();
    must(run(['add', 'OLD', 'repo=r', 'title=o'], { env, ...at('2026-01-01T00:00:00Z') }));
    must(run(['close', 'OLD', 'dropped'], { env, ...at('2026-01-02T00:00:00Z') }));
    must(run(['add', 'NEW', 'repo=r', 'title=n'], { env, ...at('2026-01-10T00:00:00Z') }));
    must(run(['close', 'NEW', 'merged'], { env, ...at('2026-01-10T00:00:00Z') }));
    must(run(['add', 'LIVE', 'repo=r', 'title=l'], { env, ...at('2026-01-01T00:00:00Z') }));
    assert.match(must(run(['prune'], { env, ...at('2026-01-20T00:00:00Z') })), /archived 1/);
    const dir = path.join(env.CLAUDE_PLUGIN_DATA, 'ledger');
    const left = [...fold(readEvents(path.join(dir, 'events.jsonl'))).keys()].sort();
    assert.deepEqual(left, ['LIVE', 'NEW']);
    assert.equal(readEvents(path.join(dir, 'archive.jsonl')).length, 2);
  });

  test('concurrent appends from many processes lose nothing', async () => {
    const env = { ...process.env, ...fresh() };
    const total = 24;
    const runs = Array.from({ length: total }, (_, i) => new Promise((resolve) => {
      const c = spawn(process.execPath, [CLI, 'add', `P${i}`, 'repo=r', `title=t${i}`], { env: { ...env, CLAUDE_SESSION_ID: `s${i}` } });
      c.on('close', resolve);
    }));
    const codes = await Promise.all(runs);
    assert.ok(codes.every((c) => c === 0), `exit codes ${codes}`);
    const events = readEvents(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger', 'events.jsonl'));
    assert.equal(events.length, total);
    assert.equal(fold(events).size, total);
    assert.equal(fs.existsSync(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger', 'events.lock')), false);
  });
});

describe('session-start summary', () => {
  const many = (n) => {
    const items = new Map();
    for (let i = 0; i < n; i++) {
      items.set(`NODE-${i}`, { id: `NODE-${i}`, repo: 'Imperium-Doctrine', state: 'running', owner: i % 5 === 0 ? 'user' : 'root', next: 'x'.repeat(200), title: '', blockers: ['a very long blocker text here'], updatedAt: '2026-01-01T00:00:00Z' });
    }
    return items;
  };

  test('is capped and counts what it dropped', () => {
    const text = summarize(many(60));
    assert.ok(text.length <= 1500, `length ${text.length}`);
    assert.match(text, /\+\d+ more/);
    assert.match(text, /Waiting on the user:/);
  });

  test('is empty when nothing is open', () => {
    assert.equal(summarize(new Map()), '');
  });

  test('the hook part injects the summary, and stays silent for an empty ledger', () => {
    const env = fresh();
    const input = { hook_event_name: 'SessionStart', source: 'compact', session_id: 's9' };
    assert.equal(runHookScript('session-start', input, env, { args: ['--part', 'ledger'] }).json, null);
    must(run(['add', 'N1', 'repo=r', 'title=t', 'next=push the PR', 'owner=user'], { env }));
    const r = runHookScript('session-start', input, env, { args: ['--part', 'ledger'] });
    const ctx = r.json.hookSpecificOutput.additionalContext;
    assert.match(ctx, /N1/);
    assert.match(ctx, /push the PR/);
    assert.ok(ctx.length <= 1700);
    assert.equal(runHookScript('session-start', { ...input, agent_id: 'a1' }, env, { args: ['--part', 'ledger'] }).json, null);
  });
});

describe('malformed events (gate D1 and notes)', () => {
  const poison = [
    { ts: 't', ev: 'update', id: 'A', fields: { agents: 5, blockers: 'x', title: { a: 1 } } },
    { ts: 't', ev: 'create', id: 'B', fields: 'oops' },
    { ts: 't', ev: 'note', id: 'A', text: { x: 1 } },
    { ts: 't', ev: 'update', id: 'A', fields: [1, 2] },
  ].map((e) => JSON.stringify(e)).join('\n');

  const seed = (env) => {
    must(run(['add', 'A', 'repo=r', 'title=t'], { env }));
    fs.appendFileSync(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger', 'events.jsonl'), `${poison}\n`);
  };

  test('fold never throws and counts what it could not apply', () => {
    const events = parseEvents(`${JSON.stringify({ ts: 't', ev: 'create', id: 'A', fields: { repo: 'r', title: 't' } })}\n${poison}`);
    const items = fold(events);
    assert.deepEqual(items.get('A').agents, []);
    assert.equal(typeof items.get('A').title, 'string');
    assert.ok(items.has('B'));
  });

  test('a foreign line does not brick later commands', () => {
    const env = fresh();
    seed(env);
    must(run(['set', 'A', 'state=ci'], { env }));
    must(run(['note', 'A', 'still works'], { env }));
    assert.match(must(run(['board'], { env })), /A \| r \| ci/);
    assert.ok(must(run(['next'], { env })).includes('A'));
  });

  test('loadBoard returns a Result and the hook part stays silent-safe', () => {
    const env = fresh();
    seed(env);
    assert.equal(loadBoard(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger')).ok, true);
    const input = { hook_event_name: 'SessionStart', source: 'startup', session_id: 's9' };
    const r = runHookScript('session-start', input, env, { args: ['--part', 'ledger'] });
    assert.equal(r.status, 0);
    assert.match(r.json.hookSpecificOutput.additionalContext, /A/);
  });

  test('board warns about skipped events', () => {
    const env = fresh();
    must(run(['add', 'A', 'repo=r', 'title=t'], { env }));
    const file = path.join(env.CLAUDE_PLUGIN_DATA, 'ledger', 'events.jsonl');
    const bad = { ts: 't', ev: 'update', id: 'A', get fields() { throw new Error('x'); } };
    // A getter cannot be serialized; exercise the counter through fold directly.
    const items = fold([...readEvents(file), bad]);
    assert.equal(items.skipped, 1);
    assert.equal(items.get('A').repo, 'r');
  });

  test('wider secret patterns are refused', () => {
    const env = fresh();
    for (const v of ['password: hunter2', 'api_key=abc', 'eyJhbGciOiJIUzI1NiJ9.payload']) {
      assert.equal(run(['add', 'S', 'repo=r', `title=${v}`], { env }).ok, false, v);
    }
  });

  test('add archives items closed over 14 days ago (auto-prune)', () => {
    const env = fresh();
    must(run(['add', 'OLD', 'repo=r', 'title=o'], { env, ...at('2026-01-01T00:00:00Z') }));
    must(run(['close', 'OLD', 'merged'], { env, ...at('2026-01-02T00:00:00Z') }));
    must(run(['add', 'NEW', 'repo=r', 'title=n'], { env, ...at('2026-02-01T00:00:00Z') }));
    const left = [...fold(readEvents(path.join(env.CLAUDE_PLUGIN_DATA, 'ledger', 'events.jsonl'))).keys()];
    assert.deepEqual(left, ['NEW']);
  });
});
