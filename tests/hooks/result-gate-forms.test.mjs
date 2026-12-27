// Result gate: the corrected pointer line, forced output schemas and the form the start text shows.
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, makeTmp, reasonOf, reportWith, rmTmp, validResult } from './helpers.mjs';
import { POINTER_FORM, resultShortForm, validateResultText } from '../../scripts/hooks/lib/result-block.mjs';
import { FILE_NAME_RULE, OPEN_MAX_CHARS, POINTER_MAX_CHARS, inboxDir } from '../../scripts/hooks/lib/report-inbox.mjs';
import { handle as resultGate } from '../../scripts/hooks/result-gate.mjs';
import { buildStartPart } from '../../scripts/hooks/subagent-start.mjs';

describe('result-gate forms', () => {
  let tmp;
  let env;
  let n = 0;
  before(() => {
    tmp = makeTmp('doctrine-forms-');
    env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), CLAUDE_PLUGIN_ROOT: REPO_ROOT };
  });
  after(() => rmTmp(tmp));

  const agent = () => ({ session_id: `s${++n}`, agent_id: `a${n}`, agent_type: 'doctrine:implementer' });
  const handBack = (a, message) => reasonOf({
    json: resultGate({ ...a, hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message } }, env),
  });
  const put = (a, name, value = validResult()) => {
    const dir = inboxDir(a.session_id, env);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof value === 'string' ? value : reportWith(value));
    return file;
  };
  const suggested = (reason) => /Send exactly this line: ([^\n]+)/.exec(reason)?.[1];
  const assertSendable = (a, reason) => {
    const line = suggested(reason);
    assert.ok(line, reason);
    assert.equal(handBack(a, line), '', line);
    return line;
  };

  test('a wrong pointer line is answered with the corrected line, which passes', () => {
    const cases = [
      (file) => `RESULT N3 | ready for review | 3/3 pass | ${file}`,
      (file) => `RESULT N3 | ready for review | 1/1 pass | ${file}\nAll done.`,
    ];
    for (const message of cases) {
      const a = agent();
      assertSendable(a, handBack(a, message(put(a, 'N3.r1.md'))));
    }
  });

  test('a corrected line keeps the verdicts of the file', () => {
    const a = agent();
    const file = put(a, 'N3.r1.md', validResult({ verdicts: [{ goal: 'g', pass: false, evidence: 'e' }] }));
    const line = assertSendable(a, handBack(a, `RESULT N3 | ready for review | 1/1 pass | ${file}`));
    assert.match(line, /0\/1 pass .* \| open: g \(false\)$/);
  });

  test('a line over a length cap is answered with a corrected line that passes', () => {
    const value = validResult({ verdicts: [{ goal: 'long goal '.repeat(30), pass: false, evidence: 'e' }] });
    for (const length of [OPEN_MAX_CHARS + 10, POINTER_MAX_CHARS + 100]) {
      const a = agent();
      const file = put(a, 'N3.r1.md', value);
      const reason = handBack(a, `RESULT N3 | ready for review | 0/1 pass | ${file} | open: ${'x'.repeat(length)}`);
      assert.match(reason, /\(cap \d+\)/);
      assert.ok(assertSendable(a, reason).length <= POINTER_MAX_CHARS);
    }
  });

  test('a refused line with no usable file states how the file name is written', () => {
    const a = agent();
    const reason = handBack(a, `RESULT N-1/build | ready for review | 1/1 pass | ${path.join(inboxDir(a.session_id, env), 'N-1-build.r1.md')}`);
    assert.ok(reason.includes(FILE_NAME_RULE), reason);
  });

  const files = (a) => fs.readdirSync(inboxDir(a.session_id, env)).sort();
  const noLine = (a, message) => {
    const before = files(a);
    const reason = handBack(a, message);
    assert.notEqual(reason, '');
    assert.equal(suggested(reason), undefined, reason);
    assert.deepEqual(files(a), before);
    return reason;
  };

  test('no line is taken from an inline report or from prose', () => {
    const a = agent();
    const other = put(a, 'impl.r1.md', validResult({ task_id: 'impl' }));
    const reason = noLine(a, `I reviewed the work in ${other}. Two defects remain, do not accept.`);
    assert.ok(reason.includes(POINTER_FORM), reason);
    noLine(a, `RESULT N3 ready, see ${other}`);
  });

  test('no line is offered for another task, even one differing only in punctuation', () => {
    const a = agent();
    const other = put(a, 'OTHER.r1.md', validResult({ task_id: 'OTHER' }));
    noLine(a, `RESULT N3 | ready for review | 1/1 pass | ${other}`);
    const dotted = put(a, 'P-1.1.r1.md', validResult({ task_id: 'P-1.1' }));
    noLine(a, `RESULT P-11 | ready for review | 1/1 pass | ${dotted}`);
  });

  test('a missing round is not answered with an earlier one', () => {
    const a = agent();
    const first = put(a, 'N3.r1.md');
    const next = first.replace('.r1.', '.r2.');
    const reason = noLine(a, `RESULT N3 | blocked | 0/1 pass | ${next} | open: g (false)`);
    assert.match(reason, /write it first/);
    noLine(a, `RESULT N3 | blocked | 0/1 pass | ${first} | open: g (false)`);
    put(a, 'N3.r2.md', validResult({ verdicts: [{ goal: 'g', pass: false, evidence: 'e' }] }));
    noLine(a, `RESULT N3 | ready for review | 2/2 pass | ${first}`);
  });

  test('a misnamed file is named, never copied, on refusal or on an accepted stop', () => {
    const a = agent();
    const file = put(a, 'old-N3.r1.md');
    for (let i = 0; i < 3; i++) assert.match(noLine(a, `RESULT N3 | ready for review | 1/1 pass | ${file}`), /N3\.r<N>\.md|N3\.rN\.md/);
    noLine(a, `Earlier draft was ${file}`);
    const stopped = resultGate({
      ...a, hook_event_name: 'SubagentStop', stop_hook_active: true, last_assistant_message: `RESULT N3 | ready for review | 1/1 pass | ${file}`,
    }, env);
    assert.equal(stopped, null);
    assert.ok(!files(a).some((name) => name === 'N3.r2.md'));
  });

  test('no line is offered for an invalid file or a file outside the inbox', () => {
    const a = agent();
    const bare = put(a, 'N3.r1.md', 'Prose only.\n');
    assert.match(noLine(a, `RESULT N3 | ready for review | 1/1 pass | ${bare}`), /no fenced json block/);
    const outside = path.join(tmp, 'N3.r1.md');
    fs.writeFileSync(outside, reportWith(validResult()));
    noLine(a, `RESULT N3 | ready for review | 1/1 pass | ${outside}`);
  });

  const stop = (a, records, message = 'Done.') => {
    const file = path.join(tmp, `${a.agent_id}.jsonl`);
    fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n'));
    return resultGate({ ...a, hook_event_name: 'SubagentStop', agent_transcript_path: file, last_assistant_message: message }, env);
  };
  const call = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'StructuredOutput', input: {} }] } };
  const answer = (over) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok', ...over }] } });

  test('an agent that answered through a forced output schema is not asked for a block', () => {
    assert.equal(stop(agent(), [call, answer()]), null);
  });

  test('a refused or missing schema answer is still gated', () => {
    assert.equal(stop(agent(), [call, answer({ is_error: true })])?.decision, 'block');
    assert.equal(stop(agent(), [call])?.decision, 'block');
    assert.equal(stop(agent(), [])?.decision, 'block');
  });

  test('a schema answer before a new task, or a message with a broken block, is still gated', () => {
    const task = { type: 'user', message: { role: 'user', content: 'Next task.' } };
    assert.equal(stop(agent(), [call, answer(), task])?.decision, 'block');
    assert.equal(stop(agent(), [call, answer()], 'Done.\n\n```json\n{"schema": "doctrine-result/1",}\n```')?.decision, 'block');
  });

  test('the start text shows the block and line the gate accepts', () => {
    const text = buildStartPart('doctrine:implementer', env, 's');
    assert.ok(text.includes(resultShortForm()));
    assert.ok(text.includes(POINTER_FORM));
    assert.ok(text.includes(FILE_NAME_RULE));
    assert.deepEqual(validateResultText(`\`\`\`json\n${resultShortForm()}\n\`\`\``, env).errors, []);
  });
});
