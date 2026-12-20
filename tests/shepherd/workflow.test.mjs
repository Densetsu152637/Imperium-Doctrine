// shepherd-local workflow logic with scripted agents: the script, not the agents, decides foreign sessions, violations,
// refusals, loop suspicion and git-verified claims, and always runs the close stage (lease release).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../workflows/shepherd-local.js'), 'utf8').replace(/^export const meta = \{/, 'const meta = {');
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

/** Run the script; `handler(label, prompt)` returns each agent's value. */
async function run(args, handler) {
  const labels = [];
  const hooks = {
    agent: async (prompt, opts = {}) => { labels.push(opts.label); return handler(opts.label, prompt); },
    parallel: (t) => Promise.all(t.map((f) => f())), pipeline: async () => [], phase: () => {}, log: () => {}, workflow: async () => null,
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', src)(...Object.values(hooks), args);
  return { result, labels };
}
const req = (id, session = 'S') => ({ request_id: id, session_id: session, tool: 'read_file', args_json: '{}' });
const ok = { ok: true, folders: ['/f'] };
const setup = { session: 'S', envCheck: ok, leased: true };
const START = { start: { env: 'e', profile: 'p', model: 'm', prompt: 'x' }, worktree: '/w' };

test('answers only a confined, responded request; foreign sessions are never sent to an answer agent', async () => {
  const { result, labels } = await run(START, (l) => {
    if (l === 'setup') return setup;
    if (l === 'turn:1') return { outcome: 'done', requests: [req(1), req(2, 'other')], calls: [] };
    if (l === 'answer:1') return { decision: 'confined', rule: 'confined-read', responded: true };
    if (l === 'close') return { released: true };
    return { loop: false };
  });
  assert.deepEqual(result.answered.map((x) => [x.request.request_id, x.rule]), [[1, 'confined-read']]);
  assert.deepEqual(result.escalated.map((x) => [x.request.request_id, x.reason]), [[2, 'foreign-session']]);
  assert.ok(!labels.includes('answer:2'));
  assert.equal(result.outcome, 'done');
  assert.equal(result.pushed, false);
  assert.equal(result.metrics.leaseReleased, true);
});

test('an agent that responded against the classifier is a violation and stops the run', async () => {
  const { result } = await run(START, (l) => {
    if (l === 'setup') return setup;
    if (l === 'turn:1') return { outcome: 'permission_required', requests: [req(1)], calls: [] };
    if (l === 'answer:1') return { decision: 'escalate', reason: 'network', responded: true };
    return l === 'close' ? { released: true } : { loop: false };
  });
  assert.equal(result.outcome, 'violation');
  assert.equal(result.answered.length, 0);
  assert.equal(result.escalated[0].reason, 'answered-against-classifier');
});

test('an unrecognised rule name is not an answer', async () => {
  const { result } = await run(START, (l) => {
    if (l === 'setup') return setup;
    if (l === 'turn:1') return { outcome: 'done', requests: [req(1)], calls: [] };
    if (l === 'answer:1') return { decision: 'confined', rule: 'trust-me', responded: true };
    return l === 'close' ? { released: true } : { loop: false };
  });
  assert.equal(result.answered.length, 0);
  assert.equal(result.escalated[0].reason, 'answered-against-classifier');
});

test('an over-broad or mismatched folder set refuses and the leases are still released', async () => {
  for (const [args, s] of [
    [START, { ...setup, envCheck: { ok: false, reason: 'is a filesystem root' } }],
    [{ ...START, folders: ['/g'] }, { ...setup, givenCheck: { ok: true, folders: ['/g'] } }],
    [START, { ...setup, leased: false }],
  ]) {
    const { result, labels } = await run(args, (l) => (l === 'setup' ? s : l === 'close' ? { released: true } : null));
    assert.equal(result.outcome, 'refused');
    assert.ok(labels.includes('close'), 'close runs on every exit path');
    assert.ok(!labels.some((x) => x.startsWith('turn')));
  }
});

test('an exception in a stage still runs close', async () => {
  const { result, labels } = await run(START, (l) => { if (l === 'setup') throw new Error('boom'); return l === 'close' ? { released: true } : null; });
  assert.equal(result.outcome, 'error');
  assert.ok(labels.includes('close'));
});

test('claimsVerified comes from git, not the session report', async () => {
  const mk = (head, dirty) => (l) => {
    if (l === 'setup') return setup;
    if (l === 'turn:1') return { outcome: 'done', requests: [], calls: [], text: 'committed abc1234 all done' };
    if (l === 'close') return { released: true, head, dirty };
    return { loop: false };
  };
  assert.equal((await run(START, mk('abc1234deadbeef', false))).result.claimsVerified, true);
  assert.equal((await run(START, mk('fffffff0000000', false))).result.claimsVerified, false);
  assert.equal((await run(START, mk('abc1234deadbeef', true))).result.claimsVerified, false);
  assert.equal((await run({ start: START.start }, mk(undefined, undefined))).result.claimsVerified, false);
});

test('loopSuspected on repeated identical tool calls', async () => {
  const call = { name: 'read_file', args_json: '{"path":"a"}' };
  const { result } = await run(START, (l) => {
    if (l === 'setup') return setup;
    if (l.startsWith('turn')) return { outcome: 'timeout', requests: [], calls: [call, call, call] };
    return l === 'close' ? { released: true } : { loop: false };
  });
  assert.equal(result.loopSuspected, true);
  assert.equal(result.outcome, 'maxTurns');
});

test('tier 1 uses three agents: setup, drive, close', async () => {
  const { result, labels } = await run({ ...START, tier: 1 }, (l) => {
    if (l === 'setup') return setup;
    if (l === 'drive') return { outcome: 'done', turns: 2, answered: [{ request: req(1), rule: 'confined-write' }], escalated: [{ request: req(2, 'x'), reason: 'network' }], calls: [] };
    return { released: true };
  });
  assert.deepEqual(labels, ['setup', 'drive', 'close']);
  assert.equal(result.answered.length, 1);
  assert.equal(result.escalated[0].reason, 'foreign-session');
});
