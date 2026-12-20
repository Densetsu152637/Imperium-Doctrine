import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTmp, rmTmp, runHookScript } from './helpers.mjs';

const trim = (resp, env = {}, extra = {}) => runHookScript('output-trim', {
  hook_event_name: 'PostToolUse', tool_name: 'Bash', session_id: 'sess1', tool_use_id: 'toolu_1',
  tool_input: { command: 'x' }, tool_response: resp, ...extra,
}, env);
const big = (n, c = 'a') => c.repeat(n);
const SHAPE = { stdout: '', stderr: '', interrupted: false, isImage: false };

describe('output-trim', () => {
  test('below the threshold nothing changes', () => {
    const d = makeTmp();
    try {
      const r = trim({ ...SHAPE, stdout: big(5000) }, { CLAUDE_PLUGIN_DATA: d });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
      assert.equal(fs.existsSync(path.join(d, 'tool-output')), false);
    } finally { rmTmp(d); }
  });

  for (const tool of ['Bash', 'PowerShell']) {
    test(`${tool}: above the threshold keeps the shape, head, tail and a marker, and saves the full output`, () => {
      const d = makeTmp();
      try {
        const out = big(5000, 'h') + big(10000, 'm') + big(5000, 't');
        const r = trim({ ...SHAPE, stdout: out, stderr: 'warn' }, { CLAUDE_PLUGIN_DATA: d }, { tool_name: tool });
        const u = r.json.hookSpecificOutput.updatedToolOutput;
        assert.equal(r.json.hookSpecificOutput.hookEventName, 'PostToolUse');
        assert.deepEqual(Object.keys(u).sort(), Object.keys(SHAPE).sort());
        assert.equal(u.interrupted, false);
        assert.equal(u.isImage, false);
        assert.equal(u.stderr, 'warn');
        assert.ok(u.stdout.startsWith(big(3000, 'h')));
        assert.ok(u.stdout.includes(big(3000, 't')));
        assert.ok(!u.stdout.includes('mmm'));
        const m = u.stdout.match(/\[trimmed (\d+) chars; full output: (.+); read it with tail\/grep\]$/);
        assert.ok(m, u.stdout.slice(-200));
        assert.equal(Number(m[1]), 20000 - 6000);
        assert.equal(fs.readFileSync(m[2], 'utf8').includes(big(10000, 'm')), true);
        assert.ok(m[2].includes(path.join('tool-output', 'sess1')) && m[2].endsWith('-toolu_1.txt'));
      } finally { rmTmp(d); }
    });
  }

  test('stderr is trimmed too', () => {
    const d = makeTmp();
    try {
      const r = trim({ ...SHAPE, stdout: 'ok', stderr: big(20000, 'e') }, { CLAUDE_PLUGIN_DATA: d });
      const u = r.json.hookSpecificOutput.updatedToolOutput;
      assert.ok(u.stderr.length < 7000 && u.stderr.includes('chars omitted'));
      assert.ok(u.stdout.startsWith('ok\n[trimmed '));
    } finally { rmTmp(d); }
  });

  test('trimChars sets the threshold; 0 disables', () => {
    const d = makeTmp();
    try {
      const resp = { ...SHAPE, stdout: big(8000) };
      assert.equal(trim(resp, { CLAUDE_PLUGIN_DATA: d, CLAUDE_PLUGIN_OPTION_TRIMCHARS: '9000' }).stdout, '');
      assert.ok(trim(resp, { CLAUDE_PLUGIN_DATA: d, CLAUDE_PLUGIN_OPTION_TRIMCHARS: '7000' }).json);
      const long = { ...SHAPE, stdout: big(50000) };
      assert.equal(trim(long, { CLAUDE_PLUGIN_DATA: d, CLAUDE_PLUGIN_OPTION_TRIMCHARS: '0' }).stdout, '');
      assert.ok(trim(long, { CLAUDE_PLUGIN_DATA: d, CLAUDE_PLUGIN_OPTION_TRIMCHARS: 'junk' }).json);
    } finally { rmTmp(d); }
  });

  test('other tools, images and odd shapes are left alone', () => {
    const d = makeTmp();
    const env = { CLAUDE_PLUGIN_DATA: d };
    try {
      assert.equal(trim({ ...SHAPE, stdout: big(50000) }, env, { tool_name: 'Read' }).stdout, '');
      assert.equal(trim({ ...SHAPE, stdout: big(50000), isImage: true }, env).stdout, '');
      assert.equal(trim('a string', env).stdout, '');
      assert.equal(trim(null, env).stdout, '');
      assert.equal(trim({ stdout: 5 }, env).stdout, '');
    } finally { rmTmp(d); }
  });

  test('files older than seven days are deleted when writing', () => {
    const d = makeTmp();
    try {
      const old = path.join(d, 'tool-output', 'old-session', 'old.txt');
      fs.mkdirSync(path.dirname(old), { recursive: true });
      fs.writeFileSync(old, 'x');
      const t = new Date(Date.now() - 8 * 24 * 3600 * 1000);
      fs.utimesSync(old, t, t);
      trim({ ...SHAPE, stdout: big(20000) }, { CLAUDE_PLUGIN_DATA: d });
      assert.equal(fs.existsSync(old), false);
      assert.equal(fs.existsSync(path.dirname(old)), false);
    } finally { rmTmp(d); }
  });

  test('a stray file in tool-output does not stop pruning of later session folders', () => {
    const d = makeTmp();
    try {
      const root = path.join(d, 'tool-output');
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, '0-stray-file'), 'x');
      const old = path.join(root, 'z-old-session', 'old.txt');
      fs.mkdirSync(path.dirname(old), { recursive: true });
      fs.writeFileSync(old, 'x');
      const t = new Date(Date.now() - 8 * 24 * 3600 * 1000);
      fs.utimesSync(old, t, t);
      trim({ ...SHAPE, stdout: big(20000) }, { CLAUDE_PLUGIN_DATA: d });
      assert.equal(fs.existsSync(old), false);
      assert.equal(fs.existsSync(path.join(root, '0-stray-file')), true);
    } finally { rmTmp(d); }
  });

  test('fails open when the data directory cannot be written', () => {
    const d = makeTmp();
    try {
      const blocker = path.join(d, 'file');
      fs.writeFileSync(blocker, 'x');
      const r = trim({ ...SHAPE, stdout: big(20000) }, { CLAUDE_PLUGIN_DATA: path.join(blocker, 'sub') });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    } finally { rmTmp(d); }
  });
});

describe('pre-compact', () => {
  const run = (input, env = {}) => runHookScript('pre-compact', { hook_event_name: 'PreCompact', trigger: 'manual', custom_instructions: null, ...input }, env);

  test('without a ledger it prints short generic instructions', () => {
    const d = makeTmp();
    try {
      const r = run({ session_id: 's1' }, { CLAUDE_PLUGIN_DATA: d });
      assert.equal(r.status, 0);
      assert.match(r.stdout, /live tasks/);
      assert.match(r.stdout, /finished task/);
      assert.ok(r.stdout.length < 2000);
    } finally { rmTmp(d); }
  });

  for (const trigger of ['manual', 'auto']) {
    test(`${trigger}: with a ledger it includes it, capped near 2,000 characters`, () => {
      const d = makeTmp();
      try {
        fs.mkdirSync(path.join(d, 'context'), { recursive: true });
        fs.writeFileSync(path.join(d, 'context', 's1.md'), `LIVE T1 branch feat/x\n${'filler line\n'.repeat(500)}`);
        const r = run({ session_id: 's1', trigger }, { CLAUDE_PLUGIN_DATA: d });
        assert.match(r.stdout, /LIVE T1 branch feat\/x/);
        assert.match(r.stdout, /ledger truncated/);
        assert.match(r.stdout, /Ledger written \d{4}-\d\d-\d\dT[\d:.]+Z:\nLIVE T1/);
        assert.ok(r.stdout.length <= 2100, String(r.stdout.length));
      } finally { rmTmp(d); }
    });
  }

  test('a short ledger is included whole; another session gets the generic text', () => {
    const d = makeTmp();
    try {
      fs.mkdirSync(path.join(d, 'context'), { recursive: true });
      fs.writeFileSync(path.join(d, 'context', 's1.md'), 'ONLY-MINE');
      assert.match(run({ session_id: 's1' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /ONLY-MINE/);
      assert.doesNotMatch(run({ session_id: 's2' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /ONLY-MINE/);
    } finally { rmTmp(d); }
  });

  test('a path-like session id cannot escape the context folder', () => {
    const d = makeTmp();
    try {
      fs.writeFileSync(path.join(d, 'secret.md'), 'SECRET');
      assert.doesNotMatch(run({ session_id: '../secret' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /SECRET/);
    } finally { rmTmp(d); }
  });
});

describe('flush fallbacks and small thresholds', () => {
  const pc = (input, env) => runHookScript('pre-compact', { hook_event_name: 'PreCompact', ...input }, env);

  test('latest.md is used when the session file is absent, only within the hour', () => {
    const d = makeTmp();
    try {
      fs.mkdirSync(path.join(d, 'context'), { recursive: true });
      const a = path.join(d, 'context', 'latest.md');
      fs.writeFileSync(a, 'Session: nope\nLATEST-LEDGER');
      assert.match(pc({ session_id: 'nope' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /LATEST-LEDGER/);
      const stale = new Date(Date.now() - 2 * 3600000);
      fs.utimesSync(a, stale, stale);
      assert.doesNotMatch(pc({ session_id: 'nope' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /LATEST-LEDGER/);
    } finally { rmTmp(d); }
  });

  test('latest.md that does not name this session is not used (another session wrote it)', () => {
    const d = makeTmp();
    try {
      fs.mkdirSync(path.join(d, 'context'), { recursive: true });
      fs.writeFileSync(path.join(d, 'context', 'latest.md'), 'Session: sess-a\nA-LEDGER');
      assert.doesNotMatch(pc({ session_id: 'sess-b' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /A-LEDGER/);
      assert.doesNotMatch(pc({}, { CLAUDE_PLUGIN_DATA: d }).stdout, /A-LEDGER/);
    } finally { rmTmp(d); }
  });

  test('a subagent (agent_id set) gets the generic text, never root\'s ledger', () => {
    const d = makeTmp();
    try {
      fs.mkdirSync(path.join(d, 'context'), { recursive: true });
      fs.writeFileSync(path.join(d, 'context', 'root.md'), 'ROOT-LEDGER');
      fs.writeFileSync(path.join(d, 'context', 'latest.md'), 'root ROOT-LATEST');
      const r = pc({ session_id: 'root', agent_id: 'agent-1' }, { CLAUDE_PLUGIN_DATA: d });
      assert.equal(r.status, 0);
      assert.match(r.stdout, /live tasks/);
      assert.doesNotMatch(r.stdout, /ROOT-LEDGER|ROOT-LATEST|Ledger written/);
      assert.match(pc({ session_id: 'root' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /ROOT-LEDGER/);
    } finally { rmTmp(d); }
  });

  test('no other session ledger is ever used', () => {
    const d = makeTmp();
    try {
      fs.mkdirSync(path.join(d, 'context'), { recursive: true });
      fs.writeFileSync(path.join(d, 'context', 'other.md'), 'OTHER-SESSION');
      assert.doesNotMatch(pc({ session_id: 'mine' }, { CLAUDE_PLUGIN_DATA: d }).stdout, /OTHER-SESSION/);
    } finally { rmTmp(d); }
  });

  test('a dots-only session id cannot name a path', () => {
    const d = makeTmp();
    try {
      fs.mkdirSync(path.join(d, 'context'), { recursive: true });
      assert.equal(pc({ session_id: '..' }, { CLAUDE_PLUGIN_DATA: d }).status, 0);
      const r = trim({ ...SHAPE, stdout: big(20000) }, { CLAUDE_PLUGIN_DATA: d }, { session_id: '..' });
      assert.ok(r.json.hookSpecificOutput.updatedToolOutput.stdout.includes(path.join('tool-output', '_')));
    } finally { rmTmp(d); }
  });

  test('a threshold under 6000 still trims, within the threshold', () => {
    const d = makeTmp();
    try {
      const r = trim({ ...SHAPE, stdout: big(5000) }, { CLAUDE_PLUGIN_DATA: d, CLAUDE_PLUGIN_OPTION_TRIMCHARS: '2000' });
      const u = r.json.hookSpecificOutput.updatedToolOutput;
      assert.ok(u.stdout.length < 2500 && u.stdout.includes('[trimmed '), String(u.stdout.length));
    } finally { rmTmp(d); }
  });

  test('an unexpected tool_response shape is traced, not trimmed', () => {
    const d = makeTmp();
    try {
      const r = trim({ output: big(50000) }, { CLAUDE_PLUGIN_DATA: d, DOCTRINE_HOOK_TRACE: '1' });
      assert.equal(r.stdout, '');
      assert.match(fs.readFileSync(path.join(d, 'hook-trace.jsonl'), 'utf8'), /unexpected tool_response.*output/);
    } finally { rmTmp(d); }
  });
});

describe('ledger label and source trace', () => {
  const trc = (d) => fs.existsSync(path.join(d, 'hook-trace.jsonl'))
    ? fs.readFileSync(path.join(d, 'hook-trace.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.hook === 'pre-compact')
    : [];
  const pc = (sid, d) => runHookScript('pre-compact', { hook_event_name: 'PreCompact', session_id: sid }, { CLAUDE_PLUGIN_DATA: d, DOCTRINE_HOOK_TRACE: '1' });

  test('own, latest and none are traced; both ledgers carry the written label', () => {
    const d = makeTmp();
    try {
      fs.mkdirSync(path.join(d, 'context'), { recursive: true });
      assert.doesNotMatch(pc('s1', d).stdout, /Ledger written/);
      fs.writeFileSync(path.join(d, 'context', 'latest.md'), 'LAT s1');
      assert.match(pc('s1', d).stdout, /Ledger written \S+Z:\nLAT s1/);
      fs.writeFileSync(path.join(d, 'context', 's1.md'), 'OWN');
      assert.match(pc('s1', d).stdout, /Ledger written \S+Z:\nOWN/);
      assert.deepEqual(trc(d).map((e) => e.ledger), ['none', 'latest', 'own']);
    } finally { rmTmp(d); }
  });
});
