// P3 replays: exact-match CI failure signatures are classified with their owning fix and expire with that PR; any
// mismatch or hook error leaves the failure for the model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cli, fixture, hook, makeTmp, replay, rmTmp } from './helpers.mjs';

const FIX = fixture('sig.json');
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
      fs.mkdirSync(path.join(dir, 'pursue'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'pursue', 'signatures.jsonl'), entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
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
    assert.equal(cli(['sig', 'expire', '--states', states], dir).out, 'no change');
  })),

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
  }),

  replay('sig-near-miss', () => withRegister(FIX.register, (dir) => {
    const r = hook('pursue-ci', postToolUse(ghLog(FIX.nearMisses)), dir);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '', `a near miss classified: ${shown(r)}`);
    const one = cli(['sig', 'match'], dir, ghLog(FIX.nearMisses));
    for (const n of ['NEAR-1', 'NEAR-2', 'NEAR-3', 'NEAR-4', 'NEAR-5']) assert.ok(one.out.includes(n), n);
  })),
];
