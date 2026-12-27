// P3 replays: exact-match CI failure signatures are classified with their owning fix and expire with that PR; any
// mismatch or hook error leaves the failure for the model.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli, fixture, hook, makeTmp, replay, rmTmp } from './helpers.mjs';

const FIX = fixture('sig.json');
const SHARED = fixture('sig-shared.json');
const PREFIX = 'test-linux\tRun tests\t2026-12-20T10:00:00.1234567Z ';

/** A `gh run view --log-failed` style log of blocks separated by prefixed blank lines. */
const ghLog = (blocks) => blocks.map((b) => b.map((l) => PREFIX + l).join('\n')).join(`\n${PREFIX}\n`);

const postToolUse = (stdout) => ({
  hook_event_name: 'PostToolUse', session_id: 's-replay', tool_use_id: 'tu-1', tool_name: 'Bash',
  tool_input: { command: 'gh run view 1 --log-failed' }, tool_response: { stdout, stderr: '', interrupted: false, isImage: false },
});

function withRegister(entries, fn) {
  const dir = makeTmp();
  try {
    if (entries !== null) {
      // Fixture entries without a `checked` time count as just re-checked; staleness is tested explicitly.
      const fresh = entries.map((e) => ('checked' in e ? e : { ...e, checked: new Date().toISOString() }));
      fs.mkdirSync(path.join(dir, 'pursue'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'pursue', 'signatures.jsonl'), fresh.map((e) => JSON.stringify(e)).join('\n') + '\n');
    }
    return fn(dir);
  } finally {
    rmTmp(dir);
  }
}

const shown = (r) => r.json?.hookSpecificOutput?.updatedToolOutput?.stdout ?? null;
const UNIQUE = ['UNIQUE-A', 'UNIQUE-B', 'UNIQUE-C', 'UNIQUE-D', 'UNIQUE-E'];

export const CASES = [
  replay('sig-classify', () => withRegister(FIX.register, (dir) => {
    const r = hook('pursue-ci', postToolUse(ghLog(FIX.failures)), dir);
    assert.equal(r.status, 0);
    const out = shown(r);
    assert.ok(out, 'the hook classified nothing');
    assert.deepEqual(Object.keys(r.json), ['hookSpecificOutput'], 'advisory output only');
    assert.deepEqual(Object.keys(r.json.hookSpecificOutput).sort(), ['hookEventName', 'updatedToolOutput'], 'no permission decision');
    for (const id of ['SIG-570-a', 'SIG-570-b', 'SIG-570-c']) assert.match(out, new RegExp(`^classified: waits on #570 \\(${id}; 3 line\\(s\\) hidden\\)$`, 'm'));
    for (const u of UNIQUE.slice(0, 3)) assert.ok(!out.includes(u), `${u} reached the model`);
    for (const u of UNIQUE.slice(3)) assert.ok(out.includes(u), `${u} did not reach the model`);
    assert.ok(out.includes('window_resize') && out.includes('could not compile'), 'an unmatched failure was changed');
    const marker = /\[pursue: 3 failure\(s\) classified \(SIG-570-a, SIG-570-b, SIG-570-c\); unfiltered output: (.+)\]$/.exec(out);
    assert.ok(marker, 'marker line missing');
    assert.ok(fs.readFileSync(marker[1], 'utf8').includes('UNIQUE-A'), 'the unfiltered output was not saved');
    assert.equal(hook('output-trim', postToolUse(ghLog(FIX.failures)), dir).stdout, '', 'output-trim must leave a classified response to pursue-ci');
  })),

  replay('sig-classify-long', () => withRegister(FIX.register, (dir) => {
    const filler = Array.from({ length: 400 }, (_, i) => `filler line ${i} of an unmatched failure`);
    const input = postToolUse(ghLog([...FIX.failures.slice(0, 3), filler]));
    const out = shown(hook('pursue-ci', input, dir));
    assert.ok(out.includes('[trimmed '), 'a long classified response is trimmed');
    assert.equal((out.match(/^classified: /gm) ?? []).length, 3);
    assert.equal(hook('output-trim', input, dir).stdout, '');
    const plain = withRegister(null, (empty) => hook('output-trim', input, empty));
    assert.ok(shown(plain).includes('[trimmed '), 'output-trim still trims when nothing is classified');
  })),

  replay('sig-expire', () => withRegister(FIX.register, (dir) => {
    const states = path.join(dir, 'states.json');
    fs.writeFileSync(states, JSON.stringify({ [`${FIX.repo}#570`]: 'MERGED' }));
    const r = cli(['sig', 'expire', '--states', states], dir);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out.split('\n').filter((l) => /^expired SIG-570-[abc]: owning PR #570 merged$/.test(l)).length, 3);
    const list = cli(['sig', 'list'], dir).out.split('\n');
    assert.equal(list.filter((l) => / expired /.test(l)).length, 3);
    const out = shown(hook('pursue-ci', postToolUse(ghLog(FIX.failures)), dir));
    assert.ok(out, 'an expired match must carry the re-check flag');
    assert.equal((out.match(/^classified: /gm) ?? []).length, 0);
    for (const id of ['SIG-570-a', 'SIG-570-b', 'SIG-570-c']) assert.match(out, new RegExp(`^re-check: owning PR #570 merged \\(${id}\\)`, 'm'));
    for (const u of UNIQUE) assert.ok(out.includes(u), `${u} did not reach the model`);
    assert.equal(cli(['sig', 'expire', '--states', states], dir).out, 'no live signatures');
  })),

  replay('sig-shared-block', () => withRegister(SHARED.register, (dir) => {
    const cases = [['tsc', 'NEWFAILURE'], ['vitest', 'NEW_REGRESSION'], ['pytest', 'NEWFAIL']];
    for (const [name, marker] of cases) {
      const r = hook('pursue-ci', postToolUse(ghLog([SHARED[name]])), dir);
      const out = shown(r) ?? SHARED[name].join('\n');
      assert.ok(out.includes(marker), `${name}: the new failure ${marker} was hidden`);
      for (const line of SHARED[name].slice(1)) assert.ok(out.includes(line), `${name}: "${line}" was hidden`);
    }
    const tsc = shown(hook('pursue-ci', postToolUse(ghLog([SHARED.tsc])), dir));
    assert.match(tsc, /^classified: waits on #5 \(S1; 1 line\(s\) hidden\)$/m, 'tsc: only the signed line is classified');
    assert.ok(!tsc.includes("Type 'x' is not assignable"), 'tsc: the signed error itself is classified');
  })),

  replay('sig-scope', () => withRegister(FIX.register, (dir) => {
    const log = ghLog(FIX.failures);
    const leaf = hook('pursue-ci', { ...postToolUse(log), agent_id: 'leaf-1', agent_type: 'doctrine:implementer' }, dir);
    assert.equal(leaf.stdout, '', 'a subagent run is never classified');
    const local = hook('pursue-ci', { ...postToolUse(log), tool_input: { command: 'npm test -- desktop/ui/theme.test.ts' } }, dir);
    assert.equal(local.stdout, '', 'a local test run is never classified');
    const filler = Array.from({ length: 400 }, (_, i) => `filler line ${i}`);
    const long = { ...postToolUse(ghLog([...FIX.failures, filler])), agent_id: 'leaf-1' };
    assert.ok(shown(hook('output-trim', long, dir)).includes('[trimmed '), 'output-trim still trims a subagent run');
    assert.ok(shown(hook('pursue-ci', { ...postToolUse(log), tool_input: { command: 'gh api repos/o/r/actions/jobs/7/logs' } }, dir)), 'gh api job logs are in scope');
  })),

  replay('sig-stale', () => {
    const log = ghLog(FIX.failures);
    const old = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    withRegister(FIX.register.map((e) => ({ ...e, checked: old })), (dir) => {
      const out = shown(hook('pursue-ci', postToolUse(log), dir));
      assert.equal((out.match(/^classified: /gm) ?? []).length, 0, 'a stale signature must not hide');
      assert.match(out, /^re-check: not re-checked since .*run pursue sig expire \(SIG-570-a\); shown in full$/m);
      for (const u of UNIQUE) assert.ok(out.includes(u), `${u} did not reach the model`);
      const states = path.join(dir, 'states.json');
      fs.writeFileSync(states, JSON.stringify({ other: 'OPEN' }));
      const unknown = cli(['sig', 'expire', '--states', states], dir);
      assert.equal(unknown.code, 1);
      assert.equal(unknown.out.split('\n').filter((l) => /^unknown SIG-570-[abc]: no state for .*stops hiding/.test(l)).length, 3);
      const unread = shown(hook('pursue-ci', postToolUse(log), dir));
      assert.equal((unread.match(/^classified: /gm) ?? []).length, 0, 'an unreadable PR state must not hide');
      assert.match(unread, /^re-check: owning PR #570 state unknown \(no state for .*\) \(SIG-570-b\); shown in full$/m);
      fs.writeFileSync(states, JSON.stringify({ [`${FIX.repo}#570`]: 'OPEN' }));
      const open = cli(['sig', 'expire', '--states', states], dir);
      assert.equal(open.code, 0, open.out);
      assert.equal(open.out, 're-checked 3 live signature(s): owning PR open');
      const back = shown(hook('pursue-ci', postToolUse(log), dir));
      assert.equal((back.match(/^classified: /gm) ?? []).length, 3, 'a fresh, readable signature hides again');
    });
  }),

  replay('sig-error', () => {
    const log = ghLog(FIX.failures);
    withRegister(null, (dir) => {
      fs.mkdirSync(path.join(dir, 'pursue'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'pursue', 'signatures.jsonl'), `${JSON.stringify(FIX.register[0])}\n{ not json\n`);
      const r = hook('pursue-ci', postToolUse(log), dir);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '', 'a malformed register must pass the failure through');
      assert.equal(hook('output-trim', postToolUse(log), dir).stdout, '', 'output-trim leaves short output as it is');
    });
    withRegister(null, (dir) => {
      fs.mkdirSync(path.join(dir, 'pursue', 'signatures.jsonl'), { recursive: true });
      assert.equal(hook('pursue-ci', postToolUse(log), dir).stdout, '', 'an unreadable register must pass the failure through');
    });
    withRegister([{ ...FIX.register[0], owner: { pr: 'x', label: 'bad' } }], (dir) => {
      assert.equal(hook('pursue-ci', postToolUse(log), dir).stdout, '', 'an invalid entry fails the register open');
    });
    withRegister(FIX.register, (dir) => {
      const r = hook('pursue-ci', { ...postToolUse(log), tool_response: ['unexpected shape'] }, dir);
      assert.equal(r.stdout, '');
      const unwritable = hook('pursue-ci', { ...postToolUse(log), session_id: 'x' }, dir, { CLAUDE_PLUGIN_DATA: path.join(dir, 'pursue', 'signatures.jsonl', 'nested') });
      assert.equal(unwritable.stdout, '');
    });
    withRegister(FIX.register, (dir) => {
      fs.writeFileSync(path.join(dir, 'pursue', 'ci-output'), 'a file where the output folder should be');
      const filler = Array.from({ length: 400 }, (_, i) => `filler line ${i}`);
      const out = shown(hook('pursue-ci', postToolUse(ghLog([...FIX.failures, filler])), dir));
      assert.ok(out.includes('[trimmed ') && out.includes('UNIQUE-A'), 'a save error shows the raw output, trimmed');
      assert.ok(!/^classified: /m.test(out));
    });
  }),

  replay('sig-near-miss', () => withRegister(FIX.register, (dir) => {
    const r = hook('pursue-ci', postToolUse(ghLog(FIX.nearMisses)), dir);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '', `a near miss classified: ${shown(r)}`);
    const one = cli(['sig', 'match'], dir, ghLog(FIX.nearMisses));
    for (const n of ['NEAR-1', 'NEAR-2', 'NEAR-3', 'NEAR-4', 'NEAR-5']) assert.ok(one.out.includes(n), n);
  })),
];
