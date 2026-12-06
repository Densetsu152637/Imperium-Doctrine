import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA_FIXTURE, makeTmp, readJsonl, reportWith, rmTmp, runHookScript, validResult } from './helpers.mjs';

describe('lesson-capture suite', () => {
  let tmp;
  let env;
  let file;
  beforeEach(() => {
    tmp = makeTmp('doctrine-lessons-');
    env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE };
    file = path.join(env.CLAUDE_PLUGIN_DATA, 'lesson-candidates.jsonl');
  });
  afterEach(() => rmTmp(tmp));

  const post = (message, extra = {}) =>
    runHookScript('lesson-capture', { hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', tool_input: { message }, session_id: 's1', agent_id: 'a1', cwd: 'D:/work/tree', ...extra }, env);

  const two = [
    { trigger: 'running node --test tests/hooks on Node 24', lesson: 'a directory argument is a module path; ship an index.js shim', evidence: 'N3 run' },
    { trigger: 'parsing git -C paths', lesson: 'keep backslashes unless they escape a shell metacharacter' },
  ];

  describe('lesson-capture', () => {
    test('appends one line per lesson with the documented fields', () => {
      const r = post(reportWith(validResult({ lessons: two })));
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
      const rows = readJsonl(file);
      assert.equal(rows.length, 2);
      for (const row of rows) {
        assert.deepEqual(Object.keys(row), ['ts', 'session_id', 'agent_id', 'task_id', 'cwd', 'trigger', 'lesson', 'evidence']);
        assert.equal(row.session_id, 's1');
        assert.equal(row.agent_id, 'a1');
        assert.equal(row.task_id, 'N3');
        assert.equal(row.cwd, 'D:/work/tree');
        assert.ok(!Number.isNaN(Date.parse(row.ts)));
      }
      assert.equal(rows[0].evidence, 'N3 run');
      assert.equal(rows[1].evidence, '');
    });

    test('deduplicates by agent_id and task_id', () => {
      const msg = reportWith(validResult({ lessons: two }));
      post(msg);
      post(msg);
      assert.equal(readJsonl(file).length, 2);
      post(reportWith(validResult({ task_id: 'N4', lessons: two })));
      assert.equal(readJsonl(file).length, 4);
      post(msg, { agent_id: 'a2' });
      assert.equal(readJsonl(file).length, 6);
    });

    test('no lessons, no block, bad JSON, no agent_id and other tools write nothing', () => {
      post(reportWith(validResult({ lessons: [] })));
      post('no block here');
      post('```json\n{"schema":"doctrine-result/1",}\n```');
      post(reportWith(validResult({ lessons: two })), { agent_id: undefined });
      post(reportWith(validResult({ lessons: two })), { tool_name: 'Bash' });
      assert.deepEqual(readJsonl(file), []);
    });

    test('caps at five lessons, truncates long fields and skips malformed entries', () => {
      const many = Array.from({ length: 8 }, (_, i) => ({ trigger: `t${i}`, lesson: 'x'.repeat(900) }));
      many.splice(1, 0, { trigger: 7, lesson: 'bad entry' });
      post(reportWith(validResult({ lessons: many })));
      const rows = readJsonl(file);
      assert.equal(rows.length, 5);
      assert.ok(rows.every((r) => r.lesson.length === 500));
    });

    test('malformed input fails open', () => {
      for (const bad of [{ tool_input: null }, { tool_input: { message: 3 } }, { tool_input: {} }]) {
        const r = runHookScript('lesson-capture', { hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', agent_id: 'a1', ...bad }, env);
        assert.equal(r.status, 0);
        assert.equal(r.stdout, '');
      }
    });
  });

});
