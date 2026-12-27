// shepherd-local workflow logic with scripted agents. The script is escalate-only: it never allows, no stage prompt
// hands an agent respond_permission, every request returns to root, and Close runs on every path.
import '../sandbox-home.mjs';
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
  const prompts = [];
  const hooks = {
    agent: async (prompt, opts = {}) => { labels.push(opts.label); prompts.push(prompt); return handler(opts.label, prompt); },
    parallel: (t) => Promise.all(t.map((f) => f())), pipeline: async () => [], phase: () => {}, log: () => {}, workflow: async () => null,
    budget: { total: null, spent: () => 0, remaining: () => Infinity },
  };
  const result = await new AsyncFunction(...Object.keys(hooks), 'args', src)(...Object.values(hooks), args);
  return { result, labels, prompts };
}
const req = (id, extra = {}) => ({ request_id: id, tool: 'write_file', summary: 'write a.txt', ...extra });
const ok = { ok: true, folders: ['/f'] };
const setup = { session: 'S', envCheck: ok, leased: true };
const START = { start: { env: 'e', profile: 'p', model: 'm', prompt: 'x' }, worktree: '/w' };

test('every pending request is escalated, none answered, and the run stops at the first one', async () => {
  const { result, labels } = await run(START, (l) => {
    if (l === 'setup') return setup;
    if (l === 'turn:1') return { outcome: 'permission_required', requests: [req(1), req(2, { user_only: true })], calls: [] };
    return l === 'close' ? { released: true } : { loop: false };
  });
  assert.deepEqual(result.answered, []);
  assert.deepEqual(result.escalated.map((x) => [x.request.request_id, x.reason]), [[1, 'allow-disabled: no structured arguments to classify'], [2, 'user-only']]);
  assert.equal(result.outcome, 'needs-root');
  assert.ok(!labels.includes('turn:2'), 'does not keep waiting on a blocked session');
  assert.ok(!labels.some((x) => x.startsWith('answer')));
  assert.equal(result.metrics.leaseReleased, true);
  assert.equal(result.pushed, false);
});

test('no stage prompt gives an agent respond_permission to use', async () => {
  const { prompts } = await run(START, (l) => (l === 'setup' ? setup : l === 'close' ? { released: true } : l === 'turn:1' ? { outcome: 'done', requests: [], calls: [] } : { loop: false }));
  assert.ok(prompts.length >= 3);
  for (const p of prompts) {
    assert.match(p, /doctrine-result\/1 fenced JSON block/);
    assert.match(p, /Never call respond_permission/);
    assert.doesNotMatch(p, /call respond_permission for/);
    assert.doesNotMatch(p, /allow_for_session/);
  }
  assert.doesNotMatch(src, /decision "allow"|responded/);
});

test('a question stops the run for root', async () => {
  const { result } = await run(START, (l) => (l === 'setup' ? setup : l === 'turn:1' ? { outcome: 'questions_asked', requests: [], calls: [] } : l === 'close' ? { released: true } : { loop: false }));
  assert.equal(result.outcome, 'needs-root');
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
  assert.equal((await run({ start: START.start }, mk('abc1234deadbeef', false))).result.claimsVerified, false);
  assert.equal((await run(START, mk('abc1234 invalid', false))).result.claimsVerified, false);
});

test('close runs git with fsmonitor and hooks off', async () => {
  const { prompts, labels } = await run(START, (l) => (l === 'setup' ? setup : l === 'close' ? { released: true } : l === 'turn:1' ? { outcome: 'done', requests: [], calls: [] } : { loop: false }));
  assert.match(prompts[labels.indexOf('close')], /core\.fsmonitor=false/);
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
    if (l === 'drive') return { outcome: 'permission_required', turns: 2, requests: [req(2)], calls: [] };
    return { released: true };
  });
  assert.deepEqual(labels, ['setup', 'drive', 'close']);
  assert.deepEqual(result.answered, []);
  assert.equal(result.escalated.length, 1);
  assert.equal(result.outcome, 'needs-root');
});

test('tier 1 permission_required with no listed request still needs root; the worktree path is quoted', async () => {
  const { result, prompts, labels } = await run({ ...START, tier: 1 }, (l) => (l === 'setup' ? setup : l === 'drive' ? { outcome: 'permission_required', turns: 1, requests: [], calls: [] } : { released: true }));
  assert.equal(result.outcome, 'needs-root');
  assert.match(prompts[labels.indexOf('close')], /-C "\/w"/);
});
