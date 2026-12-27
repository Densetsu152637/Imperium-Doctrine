// Result gate: the corrected pointer line, forced output schemas and the form the start text shows.
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, makeTmp, reasonOf, reportWith, rmTmp, validResult } from './helpers.mjs';
import { POINTER_FORM, resultShortForm, validateResultText } from '../../scripts/hooks/lib/result-block.mjs';
import { inboxDir } from '../../scripts/hooks/lib/report-inbox.mjs';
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
      (file) => `RESULT N3 ready, see ${file}`,
    ];
    for (const message of cases) {
      const a = agent();
      assertSendable(a, handBack(a, message(put(a, 'N3.r1.md'))));
    }
  });

  test('a misnamed result file is copied to the expected name', () => {
    const a = agent();
    const file = put(a, 'N3-fix.r1.md', validResult({ task_id: 'N3/fix' }));
    const line = assertSendable(a, handBack(a, `RESULT N3/fix | ready for review | 1/1 pass | ${file}`));
    assert.match(line, /N3_fix\.r1\.md$/);
  });

  test('a prose hand-back that names a result file gets its line', () => {
    const a = agent();
    const file = put(a, 'N3.r1.md');
    assertSendable(a, handBack(a, `N3 is ready for review, report in ${file}.`));
  });

  test('a corrected line keeps the verdicts of the file', () => {
    const a = agent();
    const file = put(a, 'N3.r1.md', validResult({ verdicts: [{ goal: 'g', pass: false, evidence: 'e' }] }));
    const line = assertSendable(a, handBack(a, `RESULT N3 | ready for review | 1/1 pass | ${file}`));
    assert.match(line, /0\/1 pass .* \| open: g \(false\)$/);
  });

  test('no line is offered for another task, an invalid file or a file outside the inbox', () => {
    const a = agent();
    const other = put(a, 'OTHER.r1.md', validResult({ task_id: 'OTHER' }));
    assert.equal(suggested(handBack(a, `RESULT N3 | ready for review | 1/1 pass | ${other}`)), undefined);
    const b = agent();
    const bare = put(b, 'N3.r1.md', 'Prose only.\n');
    const reason = handBack(b, `Done, see ${bare}`);
    assert.equal(suggested(reason), undefined);
    assert.match(reason, /Fix that file first: .*no fenced json block/);
    const c = agent();
    const outside = path.join(tmp, 'N3.r1.md');
    fs.writeFileSync(outside, reportWith(validResult()));
    assert.equal(suggested(handBack(c, `Done, see ${outside}`)), undefined);
  });

  const stop = (a, records) => {
    const file = path.join(tmp, `${a.agent_id}.jsonl`);
    fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n'));
    return resultGate({ ...a, hook_event_name: 'SubagentStop', agent_transcript_path: file, last_assistant_message: 'Done.' }, env);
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

  test('the start text shows the block and line the gate accepts', () => {
    const text = buildStartPart('doctrine:implementer', env, 's');
    assert.ok(text.includes(resultShortForm()));
    assert.ok(text.includes(POINTER_FORM));
    assert.deepEqual(validateResultText(`\`\`\`json\n${resultShortForm()}\n\`\`\``, env).errors, []);
  });
});
