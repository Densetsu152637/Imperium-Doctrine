// Report inbox: pointer hand-backs through result-gate (PreToolUse and SubagentStop), lesson capture from the result
// file, and the inbox path the start hooks inject.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REPO_ROOT, SCHEMA_FIXTURE, decisionOf, makeTmp, readJsonl, reasonOf, reportWith, rmTmp, runHookScript, validResult,
} from './helpers.mjs';
import { MARK_MAX_DENIALS, POINTER_MAX_DENIALS } from '../../scripts/hooks/result-gate.mjs';
import { formatPointer, parsePointer } from '../../scripts/hooks/lib/report-inbox.mjs';
import { formatRollup, parseArgs, rollup } from '../../scripts/inbox.mjs';

describe('report inbox suite', () => {
  let tmp;
  let env;
  let n = 0;

  beforeEach(() => {
    tmp = makeTmp('doctrine-inbox-');
    env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE };
  });
  afterEach(() => rmTmp(tmp));

  const agent = () => {
    n += 1;
    return { session_id: `sess-${n}`, agent_id: `agent${n}`, agent_type: 'doctrine:implementer', cwd: tmp };
  };
  const inbox = (a) => path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', a.session_id);
  /** Write a result file into the agent's inbox; returns its path. */
  const writeResult = (a, result, { name = `${result.task_id}.r1.md`, prose = 'Work finished.', dir = inbox(a) } = {}) => {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, reportWith(result, prose));
    return file;
  };
  const handback = (a, message) => runHookScript('result-gate', { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message }, ...a }, env);
  const stop = (a, message) => runHookScript('result-gate', { hook_event_name: 'SubagentStop', last_assistant_message: message, stop_hook_active: false, ...a }, env);
  const misses = () => readJsonl(path.join(env.CLAUDE_PLUGIN_DATA, 'gate-misses.jsonl'));

  describe('pointer hand-back (PreToolUse)', () => {
    test('a pointer to a valid result file passes silently and is about 200 bytes', () => {
      const a = agent();
      const result = validResult();
      const line = formatPointer(result, writeResult(a, result));
      assert.ok(Buffer.byteLength(line) < 300, line);
      const r = handback(a, line);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    });

    test('a valid inline report is saved to the inbox and the suggested pointer then passes', () => {
      const a = agent();
      const first = handback(a, reportWith(validResult()));
      assert.equal(decisionOf(first), 'deny');
      const line = /exactly this message: (.+)$/.exec(reasonOf(first))[1];
      const parsed = parsePointer(line);
      assert.ok(parsed.ok);
      assert.ok(fs.readFileSync(parsed.value.file, 'utf8').includes('"doctrine-result/1"'));
      assert.equal(path.basename(parsed.value.file), 'N3.r1.md');
      assert.equal(handback(a, line).stdout, '');
    });

    test('a missing file is denied with the inbox path, then recorded as INVALID, and the hand-back must carry the marker', () => {
      const a = agent();
      const line = `RESULT N3 | ready for review | 1/1 pass | ${path.join(inbox(a), 'N3.r1.md')}`;
      for (let i = 0; i < POINTER_MAX_DENIALS; i++) {
        const r = handback(a, line);
        assert.equal(decisionOf(r), 'deny', `try ${i + 1}`);
        assert.match(reasonOf(r), /cannot be read/);
        assert.ok(reasonOf(r).includes(inbox(a).split('\\').join('/')));
      }
      assert.match(reasonOf(handback(a, line)), /recorded as INVALID.*prefixed with "INVALID "/);
      const view = () => rollup({ ...parseArgs(['--session', a.session_id], env).value, peek: true }, env);
      assert.equal(view().tasks.length, 1);
      assert.ok(view().tasks[0].invalid, 'the rollup shows the task as INVALID after the 4th try');
      assert.match(view().tasks[0].invalid, /no fenced json block/);
      assert.equal(handback(a, `INVALID ${line}`).stdout, '');
      assert.equal(misses().length, 1);
      assert.equal(misses()[0].via, 'pointer');
      assert.equal(view().tasks.length, 1, 'one stub only');
    });

    test('a leaf that never adds the marker is let through after the extra denials, still recorded as INVALID', () => {
      const a = agent();
      const line = `RESULT N3 | ready for review | 1/1 pass | ${path.join(inbox(a), 'N3.r1.md')}`;
      for (let i = 0; i < POINTER_MAX_DENIALS + MARK_MAX_DENIALS; i++) assert.equal(decisionOf(handback(a, line)), 'deny');
      assert.equal(handback(a, line).stdout, '');
      const r = rollup({ ...parseArgs(['--session', a.session_id], env).value, peek: true }, env);
      assert.ok(r.tasks[0].invalid);
    });

    test('a hand-back marked INVALID passes at once, records a stub and captures no lessons', () => {
      const a = agent();
      const line = `INVALID RESULT N3 | ready for review | 1/1 pass | ${path.join(inbox(a), 'N3.r1.md')}`;
      assert.equal(handback(a, line).stdout, '');
      assert.ok(fs.readFileSync(path.join(inbox(a), 'N3.r1.md'), 'utf8').startsWith('INVALID hand-back'));
      runHookScript('lesson-capture', { hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', tool_input: { message: line }, ...a }, env);
      assert.equal(readJsonl(path.join(env.CLAUDE_PLUGIN_DATA, 'lesson-candidates.jsonl')).length, 0);
    });

    test('a stub written after 4 failures is retired when the leaf fixes its file in place (critic probe)', () => {
      const a = agent();
      const good = validResult({ task_id: 'T1' });
      const file = writeResult(a, validResult({ task_id: 'T1', status: 'done' }));
      const line = formatPointer(good, file);
      for (let i = 0; i <= POINTER_MAX_DENIALS; i++) assert.equal(decisionOf(handback(a, line)), 'deny', `try ${i + 1}`);
      const view = () => rollup({ ...parseArgs(['--session', a.session_id], env).value, peek: true }, env);
      assert.equal(view().tasks[0].round, 2);
      assert.ok(view().tasks[0].invalid, 'stub shows as INVALID while the file is bad');
      writeResult(a, good);
      assert.equal(handback(a, line).stdout, '');
      const t = view().tasks;
      assert.equal(t.length, 1);
      assert.equal(t[0].round, 1);
      assert.equal(t[0].invalid, undefined, 'the rollup shows r1 as valid');
      assert.ok(fs.existsSync(path.join(inbox(a), 'T1.r2.md.superseded')));
    });

    test('a valid file still passes after an INVALID stub took round 1', () => {
      const a = agent();
      handback(a, `INVALID RESULT N3 | ready for review | 1/1 pass | ${path.join(inbox(a), 'N3.r1.md')}`);
      const b = { ...a, agent_id: `${a.agent_id}-again` };
      const result = validResult();
      assert.equal(handback(b, formatPointer(result, writeResult(b, result, { name: 'N3.r2.md' }))).stdout, '');
      const r = rollup({ ...parseArgs(['--session', a.session_id], env).value, peek: true }, env);
      assert.equal(r.tasks[0].round, 2);
      assert.equal(r.tasks[0].invalid, undefined);
    });

    test('a file with an invalid result block is denied with the schema errors', () => {
      const a = agent();
      const bad = validResult({ status: 'done' });
      const file = writeResult(a, bad);
      const r = handback(a, `RESULT N3 | ready for review | 1/1 pass | ${file}`);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /is invalid: .*status/);
    });

    test('a file outside the session inbox is denied', () => {
      const a = agent();
      const result = validResult();
      const other = writeResult(a, result, { dir: path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', 'another-session') });
      const r = handback(a, formatPointer(result, other));
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /directly in the session inbox/);
    });

    test('a file in a subfolder of the inbox, or reached through "..", is denied', () => {
      const a = agent();
      const result = validResult();
      const sub = writeResult(a, result, { dir: path.join(inbox(a), 'sub') });
      assert.match(reasonOf(handback(a, formatPointer(result, sub))), /no subfolder/);
      const b = agent();
      writeResult(b, result);
      const dotted = `${inbox(b)}${path.sep}sub${path.sep}..${path.sep}..${path.sep}${b.session_id}${path.sep}N3.r1.md`;
      assert.match(reasonOf(handback(b, formatPointer(result, dotted))), /must not contain "\." or "\.\." segments/, 'a ".." is denied on every OS, even one that resolves back into the inbox');
      assert.match(reasonOf(handback(b, formatPointer(result, `${inbox(b)}${path.sep}.${path.sep}N3.r1.md`))), /segments/);
      assert.match(reasonOf(handback(b, `RESULT N3 | ready for review | 1/1 pass | ${inbox(b)}\\..\\${b.session_id}\\N3.r1.md`)), /segments/, 'backslash segments too, on every OS');
      const c = agent();
      const elsewhere = writeResult(c, result, { dir: path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', 'other') });
      const escaping = `${inbox(c)}${path.sep}..${path.sep}other${path.sep}N3.r1.md`;
      assert.ok(fs.existsSync(elsewhere));
      assert.match(reasonOf(handback(c, formatPointer(result, escaping))), /segments/);
    });

    for (const [label, taskId] of [['a "|"', 'N3 | fix'], ['runs of spaces', 'N3   fix\t r2'], ['over 120 characters', `N3/${'x'.repeat(150)}`]]) {
      test(`the suggested pointer round-trips for a task id with ${label}`, () => {
        const a = agent();
        const result = validResult({ task_id: taskId });
        const first = handback(a, reportWith(result));
        assert.equal(decisionOf(first), 'deny');
        const line = /exactly this message: (.+)$/.exec(reasonOf(first))[1];
        assert.ok(line.length <= 400, `${line.length}`);
        const again = handback(a, line);
        assert.equal(again.stdout, '', reasonOf(again));
      });
    }

    test('a file name that does not match the task id and round is denied', () => {
      const a = agent();
      const result = validResult();
      const r = handback(a, formatPointer(result, writeResult(a, result, { name: 'notes.md' })));
      assert.match(reasonOf(r), /file name must be N3\.rN\.md/);
    });

    test('a pointer that disagrees with its file is denied', () => {
      const a = agent();
      const file = writeResult(a, validResult());
      assert.match(reasonOf(handback(a, `RESULT N3 | blocked | 1/1 pass | ${file} | open: blocked: x`)), /status "blocked" differs/);
    });

    test('open is required for a null or false verdict and refused without one', () => {
      const a = agent();
      const withNull = validResult({ verdicts: [{ goal: 'g1', pass: true, evidence: 'e' }, { goal: 'links resolve', pass: null, evidence: 'not run' }] });
      const file = writeResult(a, withNull);
      assert.match(reasonOf(handback(a, `RESULT N3 | ready for review | 1/2 pass | ${file}`)), /open: <excerpt>" part is required/);
      const line = formatPointer(withNull, file);
      assert.match(line, / \| open: links resolve \(null\)$/);
      assert.equal(handback(a, line).stdout, '');
      const b = agent();
      const passing = writeResult(b, validResult());
      assert.match(reasonOf(handback(b, `RESULT N3 | ready for review | 1/1 pass | ${passing} | open: nothing`)), /only for a false or null verdict/);
    });

    test('a multi-line pointer is denied', () => {
      const a = agent();
      const result = validResult();
      const line = formatPointer(result, writeResult(a, result));
      assert.match(reasonOf(handback(a, `${line}\nAnd some notes.`)), /single line/);
    });

    test('a result file may carry more prose than a hand-back (up to the file cap)', () => {
      const a = agent();
      const result = validResult();
      const file = writeResult(a, result, { prose: 'p'.repeat(4000) });
      assert.equal(handback(a, formatPointer(result, file)).stdout, '');
    });
  });

  describe('pointer as the final message (SubagentStop)', () => {
    test('a valid pointer passes and its lessons are captured', () => {
      const a = agent();
      const result = validResult({ lessons: [{ trigger: 'pointer at stop', lesson: 'read through the file' }] });
      assert.equal(stop(a, formatPointer(result, writeResult(a, result))).stdout, '');
      assert.equal(readJsonl(path.join(env.CLAUDE_PLUGIN_DATA, 'lesson-candidates.jsonl')).length, 1);
    });

    test('a pointer to a missing file is blocked once with the fix', () => {
      const a = agent();
      const r = stop(a, `RESULT N3 | ready for review | 1/1 pass | ${path.join(inbox(a), 'N3.r1.md')}`);
      assert.equal(r.json?.decision, 'block');
      assert.match(r.json.reason, /pointer hand-back failed/);
    });
  });

  describe('lesson capture through the pointer', () => {
    const post = (a, message) => runHookScript('lesson-capture', { hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', tool_input: { message }, ...a }, env);
    const candidates = () => readJsonl(path.join(env.CLAUDE_PLUGIN_DATA, 'lesson-candidates.jsonl'));

    test('a lesson in the result file is captured into lesson-candidates.jsonl', () => {
      const a = agent();
      const result = validResult({ lessons: [{ trigger: 'pointer hand-back', lesson: 'lessons live in the result file', evidence: 'test' }] });
      post(a, formatPointer(result, writeResult(a, result)));
      const rows = candidates();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].task_id, 'N3');
      assert.equal(rows[0].lesson, 'lessons live in the result file');
    });

    test('a pointer whose file is missing captures nothing', () => {
      const a = agent();
      post(a, `RESULT N3 | ready for review | 1/1 pass | ${path.join(inbox(a), 'N3.r1.md')}`);
      assert.equal(candidates().length, 0);
    });
  });

  describe('inbox path injection', () => {
    test('a plugin agent learns its inbox from the SubagentStart hook', () => {
      const r = runHookScript('subagent-start', { hook_event_name: 'SubagentStart', session_id: 'sess-x', agent_id: 'a1', agent_type: 'doctrine:critic', cwd: REPO_ROOT }, env);
      const text = r.json?.hookSpecificOutput?.additionalContext ?? '';
      const dir = path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', 'sess-x').split('\\').join('/');
      assert.ok(text.includes(`Your report inbox: ${dir}/`), text.slice(0, 600));
    });

    test('root learns the inbox and the rollup command from the SessionStart persona part', () => {
      const r = runHookScript('session-start', { hook_event_name: 'SessionStart', session_id: 'sess-y', source: 'startup', cwd: REPO_ROOT }, env, { args: ['--part', 'persona'] });
      const text = r.json?.hookSpecificOutput?.additionalContext ?? '';
      assert.match(text, /Report inbox \(leaf result files\) for this session: .*inbox\/sess-y\/; rollup: node .*scripts\/inbox\.mjs --session sess-y/);
    });
  });
});

describe('report inbox: hand-over of unfinished work', () => {
  test('a hand-over that is not an object is asked about once and never blocks the result', () => {
    for (const handover of ['done: parser, next: wire it', null]) {
      const tmp = makeTmp('doctrine-handover-');
      try {
        // The shipped schema, not a fixture copy: it must accept any hand-over value.
        const env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data') };
        const a = { session_id: 'sess-s', agent_id: 'agent-s', agent_type: 'doctrine:implementer', cwd: tmp };
        const dir = path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', a.session_id);
        fs.mkdirSync(dir, { recursive: true });
        for (const schema of [undefined, SCHEMA_FIXTURE]) {
          const result = validResult({ handover });
          const file = path.join(dir, `${result.task_id}.r1.md`);
          fs.writeFileSync(file, reportWith(result, 'Finished.'));
          const session = { ...a, agent_id: schema ? 'agent-f' : 'agent-s' };
          const handback = () => runHookScript('result-gate', { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message: formatPointer(result, file) }, ...session }, { ...env, ...(schema ? { DOCTRINE_RESULT_SCHEMA: schema } : {}) });
          assert.match(reasonOf(handback()), /resend it unchanged.*handover/);
          assert.equal(handback().stdout, '');
        }
      } finally {
        rmTmp(tmp);
      }
    }
  });

  test('a blocked pointer without a hand-over is asked for it once, then passes, and the rollup lists bad fields', () => {
    const tmp = makeTmp('doctrine-handover-');
    try {
      const env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE };
      const a = { session_id: 'sess-h', agent_id: 'agent-h', agent_type: 'doctrine:implementer', cwd: tmp };
      const dir = path.join(env.CLAUDE_PLUGIN_DATA, 'inbox', a.session_id);
      fs.mkdirSync(dir, { recursive: true });
      const result = validResult({ status: 'blocked' });
      const file = path.join(dir, `${result.task_id}.r1.md`);
      fs.writeFileSync(file, reportWith(result, 'Stopped.'));
      const line = formatPointer(result, file);
      const handback = () => runHookScript('result-gate', { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message: line }, ...a }, env);
      const first = handback();
      assert.equal(decisionOf(first), 'deny');
      assert.match(reasonOf(first), /resend it unchanged.*no "handover"/);
      assert.equal(handback().stdout, '');
      fs.writeFileSync(file, reportWith({ ...result, handover: { next: 'go' } }, 'Stopped.'));
      assert.match(formatRollup(rollup({ dir, peek: true }, env)), /open: hand-over gaps: handover: missing required property/);
    } finally {
      rmTmp(tmp);
    }
  });
});
