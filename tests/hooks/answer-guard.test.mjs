import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { handle } from '../../scripts/hooks/answer-guard.mjs';
import { decisionOf, makeTmp, reasonOf, rmTmp, runHookScript } from './helpers.mjs';

const base = fs.realpathSync.native(makeTmp('answer-guard-'));
const folder = path.join(base, 'env');
const outside = path.join(base, 'outside');
fs.mkdirSync(folder, { recursive: true });
fs.mkdirSync(outside, { recursive: true });
after(() => rmTmp(base));

const RESPOND = 'mcp__imperium__respond_permission';
const input = (ti, extra = { agent_id: 'a1' }) => ({ hook_event_name: 'PreToolUse', tool_name: RESPOND, tool_input: ti, session_id: 'root-s', ...extra });
const ALLOW = { session_id: 'S', request_id: 7, decision: 'allow' };
const record = (file, over = {}) => ({ request: { request_id: 7, session_id: 'S', tool: 'write_file', args: { path: file, content: 'x' }, ...over }, folders: [folder] });
const fetcher = (rec) => async () => rec;
const isDeny = (o) => o?.hookSpecificOutput?.permissionDecision === 'deny' && /^DOCTRINE-DENY:root-answers: /.test(o.hookSpecificOutput.permissionDecisionReason);

describe('answer-guard', () => {
  test('a subagent allow on an in-folder request, verified against the daemon record, passes', async () => {
    assert.equal(await handle(input(ALLOW), { fetchPending: fetcher(record(path.join(folder, 'a.txt'))) }), null);
  });
  test('an out-of-folder request is denied', async () => {
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: fetcher(record(path.join(outside, 'a.txt'))) })));
  });
  test('a mismatched request id or session is denied', async () => {
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: fetcher(record(path.join(folder, 'a.txt'), { request_id: 8 })) })));
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: fetcher(record(path.join(folder, 'a.txt'), { session_id: 'other' })) })));
  });
  test('an unparseable request is denied', async () => {
    for (const rec of [null, {}, { request: 'junk', folders: [folder] }, record(path.join(folder, 'a.txt'), { args: '{not json' }), record(path.join(folder, 'a.txt'), { tool: 'run_command' }), { ...record(path.join(folder, 'a.txt')), folders: [] }]) {
      assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: fetcher(rec) })), JSON.stringify(rec));
    }
    for (const ti of [null, 'x', { session_id: 'S', request_id: '7', decision: 'allow' }, { request_id: 7, decision: 'allow' }]) {
      assert.ok(isDeny(await handle(input(ti), { fetchPending: fetcher(record(path.join(folder, 'a.txt'))) })), JSON.stringify(ti));
    }
  });
  test('a hook exception is denied (fail closed)', async () => {
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: async () => { throw new Error('boom'); } })));
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: fetcher(record(path.join(folder, 'a.txt'))), protect: 5 })));
  });
  test('an over-broad folder set from the daemon is denied', async () => {
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: fetcher({ ...record(path.join(folder, 'a.txt')), folders: [path.parse(base).root] }) })));
  });
  test('deny passes; allow_for_session and answer_questions are denied', async () => {
    assert.equal(await handle(input({ ...ALLOW, decision: 'deny' })), null);
    assert.ok(isDeny(await handle(input({ ...ALLOW, decision: 'allow_for_session' }), { fetchPending: fetcher(record(path.join(folder, 'a.txt'))) })));
    assert.ok(isDeny(await handle({ ...input({}), tool_name: 'mcp__imperium__answer_questions' })));
  });
  test('a module that fails to load is denied for a subagent (fail closed), root stays unaffected', async () => {
    const broken = async () => ({ error: new Error('Cannot find module classify.mjs') });
    const fetchPending = fetcher(record(path.join(folder, 'a.txt')));
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending, load: broken })));
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending, load: async () => { throw new Error('boom'); } })));
    assert.equal(await handle(input(ALLOW, {}), { fetchPending, load: broken }), null);
  });
  test('a daemon read that never answers is denied after the timeout', async () => {
    assert.ok(isDeny(await handle(input(ALLOW), { fetchPending: () => new Promise(() => {}), timeoutMs: 20 })));
  });
  test('a never-settling daemon read in a child process still prints a deny and exits 0 (the timer holds the process)', () => {
    const guard = new URL('../../scripts/hooks/answer-guard.mjs', import.meta.url).href;
    const code = `const { handle } = await import(${JSON.stringify(guard)});
const out = await handle(${JSON.stringify(input(ALLOW))}, { fetchPending: () => new Promise(() => {}), timeoutMs: 50 });
process.stdout.write(JSON.stringify(out));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, `exit ${r.status}: ${r.stderr}`);
    assert.ok(isDeny(JSON.parse(r.stdout)), r.stdout);
    assert.match(r.stdout, /no answer within 50 ms/);
  });
  test('the hook process denies when its modules cannot be loaded', () => {
    const dir = path.join(base, 'broken-hook');
    fs.mkdirSync(dir, { recursive: true });
    const script = path.join(dir, 'answer-guard.mjs');
    fs.copyFileSync(new URL('../../scripts/hooks/answer-guard.mjs', import.meta.url), script);
    const r = spawnSync(process.execPath, [script], { input: JSON.stringify(input(ALLOW)), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(isDeny(JSON.parse(r.stdout)), r.stdout);
  });
  test('root is unaffected, as are other tools', async () => {
    assert.equal(await handle(input(ALLOW, {})), null);
    assert.equal(await handle(input(ALLOW, { agent_id: '' })), null);
    assert.equal(await handle({ ...input(ALLOW), tool_name: 'Read' }), null);
  });
});

describe('answer-guard as a process', () => {
  const run = (ti, extra) => runHookScript('answer-guard', input(ti, extra));
  test('with no daemon source every subagent allow is denied; deny passes; root is unaffected', () => {
    assert.equal(decisionOf(run(ALLOW)), 'deny');
    assert.match(reasonOf(run(ALLOW)), /DOCTRINE-DENY:root-answers/);
    assert.equal(run({ ...ALLOW, decision: 'deny' }).stdout, '');
    assert.equal(run(ALLOW, {}).stdout, '');
  });
  test('unreadable input fails closed', () => {
    assert.equal(decisionOf(runHookScript('answer-guard', 'not json')), 'deny');
    assert.equal(decisionOf(runHookScript('answer-guard', '')), 'deny');
  });
});
