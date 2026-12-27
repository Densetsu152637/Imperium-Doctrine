import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_FIXTURE, decisionOf, makeTmp, mainTranscriptPath, readJsonl, reasonOf, reportWith, rmTmp, runHookScript, validResult,
  writeSubagentTranscript,
} from './helpers.mjs';
import { POINTER_FORM, PROSE_CAP_CHARS, resultShortForm } from '../../scripts/hooks/lib/result-block.mjs';

const POINTER_ASK = /Hand back the one-line pointer, not the full report/;
/** The exact pointer line a pointer request tells the leaf to resend. */
const suggestedPointer = (r) => /exactly this message: (.+)$/.exec(reasonOf(r))[1];

describe('result-gate suite', () => {
  let tmp;
  let env;
  let n = 0;
  const LEAF_PROMPT = 'Role: leaf; Profile: implementer\nTask ID: N3.\n';

  beforeEach(() => {
    tmp = makeTmp('doctrine-gate-');
    env = { CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE };
  });
  afterEach(() => rmTmp(tmp));

  /** Make a leaf (or other) subagent and return base hook input fields. */
  function agent({ prompt = LEAF_PROMPT, style = 'string', viaPath = 'derived' } = {}) {
    const sessionId = `sess-${++n}`;
    const agentId = `agent${n}`;
    const file = writeSubagentTranscript(tmp, { sessionId, agentId, prompt, style });
    const base = { session_id: sessionId, agent_id: agentId, agent_type: 'general-purpose', cwd: tmp, transcript_path: mainTranscriptPath(tmp, sessionId) };
    if (viaPath === 'explicit') base.agent_transcript_path = file;
    return base;
  }

  const handback = (a, message) => runHookScript('result-gate', { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message }, ...a }, env);
  const stop = (a, message, extra = {}) => runHookScript('result-gate', { hook_event_name: 'SubagentStop', last_assistant_message: message, stop_hook_active: false, ...a, ...extra }, env);
  const missPath = () => path.join(env.CLAUDE_PLUGIN_DATA, 'gate-misses.jsonl');

  describe('result-gate: SubagentHandback (primary)', () => {
    test('a valid inline report is not a gate failure: it is saved and the pointer line is requested', () => {
      const r = handback(agent(), reportWith(validResult()));
      assert.equal(r.status, 0);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), POINTER_ASK);
      assert.doesNotMatch(reasonOf(r), /Problems:/);
    });

    test('missing block is denied once with the error list, then allowed on the second attempt', () => {
      const a = agent();
      const first = handback(a, 'All done, no block here.');
      assert.equal(first.status, 0);
      assert.equal(decisionOf(first), 'deny');
      assert.match(reasonOf(first), /^DOCTRINE-DENY:result-gate: /);
      assert.match(reasonOf(first), /no fenced json block/);
      const second = handback(a, 'Still no block.');
      assert.equal(second.status, 0);
      assert.equal(second.stdout, '');
      assert.equal(readJsonl(missPath()).length, 1);
      assert.equal(readJsonl(missPath())[0].via, 'handback');
    });

    test('a corrected second attempt passes and records no miss', () => {
      const a = agent();
      assert.equal(decisionOf(handback(a, 'prose only')), 'deny');
      assert.equal(handback(a, reportWith(validResult())).stdout, '');
      assert.equal(readJsonl(missPath()).length, 0);
    });

    test('every refusal carries the block and line to copy', () => {
      const a = agent();
      const ptr = 'RESULT N3 | ready for review | 1/1 pass | nowhere';
      for (const message of ['no block', ptr, ptr, ptr, ptr]) {
        const reason = reasonOf(handback(a, message));
        assert.ok(reason.includes(resultShortForm().slice(0, 60)), reason);
        assert.ok(reason.includes(POINTER_FORM), reason);
      }
    });

    test('malformed JSON in the block is denied and named', () => {
      const msg = 'Done.\n\n```json\n{"schema": "doctrine-result/1", "task_id": "N3",}\n```\n';
      const r = handback(agent(), msg);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /not valid JSON/);
    });

    test('schema violations are listed', () => {
      const bad = validResult({ status: 'done', commits: ['nothex'], verdicts: [] });
      delete bad.paths;
      const r = handback(agent(), reportWith(bad));
      assert.equal(decisionOf(r), 'deny');
      const reason = reasonOf(r);
      assert.match(reason, /status/);
      assert.match(reason, /commits/);
      assert.match(reason, /verdicts/);
      assert.match(reason, /missing required property "paths"/);
    });

    test('the last block with the schema id wins; other json blocks are ignored', () => {
      const msg = '```json\n{"unrelated": true}\n```\n' + reportWith(validResult()) + '\n```json\n{"another": 1}\n```\n';
      assert.match(reasonOf(handback(agent(), msg)), POINTER_ASK);
    });

    test('each agent has its own deny budget', () => {
      const a = agent();
      const b = agent();
      assert.equal(decisionOf(handback(a, 'x')), 'deny');
      assert.equal(decisionOf(handback(b, 'x')), 'deny');
      assert.equal(handback(a, 'x').stdout, '');
    });

    test('non-leaf subagents are not gated', () => {
      const a = agent({ prompt: 'Explore the repository and summarize it.' });
      assert.equal(handback(a, 'no block').stdout, '');
    });

    test('leaf prompt after system-reminder blocks, in content blocks, via agent_transcript_path is recognised', () => {
      const a = agent({ prompt: '<system-reminder>\nCLAUDE.md contents\n</system-reminder>\nRole: leaf; Profile: reviewer\n', style: 'blocks', viaPath: 'explicit' });
      assert.equal(decisionOf(handback(a, 'no block')), 'deny');
    });

    test('root (no agent_id) is never gated', () => {
      const r = runHookScript('result-gate', { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message: 'x' }, session_id: 's' }, env);
      assert.equal(r.stdout, '');
    });

    test('unknown scope (no transcript) fails open', () => {
      const r = handback({ session_id: 'nope', agent_id: 'ghost', transcript_path: path.join(tmp, 'missing.jsonl') }, 'no block');
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    });

    test('malformed hook input fails open', () => {
      const a = agent();
      for (const bad of [{ tool_input: null }, { tool_input: { message: 42 } }, { tool_input: 'str' }, { tool_input: {} }]) {
        const r = runHookScript('result-gate', { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', ...a, ...bad }, env);
        assert.equal(r.status, 0);
        assert.equal(r.stdout, '');
      }
    });

    test('state that cannot be persisted fails open instead of denying forever', () => {
      const blocker = path.join(tmp, 'blocker');
      fs.writeFileSync(blocker, 'a file where a directory is needed');
      const input = { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message: 'no block' }, ...agent() };
      const r = runHookScript('result-gate', input, { ...env, CLAUDE_PLUGIN_DATA: path.join(blocker, 'data') });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    });

    test('missing schema file: only the presence of a block is checked', () => {
      const e = { ...env, DOCTRINE_RESULT_SCHEMA: path.join(tmp, 'absent.schema.json') };
      const mk = (message) => ({ hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message }, ...agent() });
      assert.equal(runHookScript('result-gate', mk(reportWith({ schema: 'doctrine-result/1' })), e).stdout, '');
      assert.equal(decisionOf(runHookScript('result-gate', mk('none'), e)), 'deny');
    });
  });

  describe('result-gate: plugin agent types', () => {
    const PLAIN = 'Implement the change described below.';

    test('a doctrine:<profile> agent is gated without the tag line (handback)', () => {
      const a = { ...agent({ prompt: PLAIN }), agent_type: 'doctrine:implementer' };
      const r = handback(a, 'no block');
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /^DOCTRINE-DENY:result-gate: /);
      assert.equal(handback(a, reportWith(validResult())).stdout, '');
    });

    test('a doctrine:<profile> agent is gated without the tag line (stop fallback)', () => {
      const a = { ...agent({ prompt: PLAIN }), agent_type: 'doctrine:critic' };
      assert.equal(stop(a, 'finished').json.decision, 'block');
    });

    test('a doctrine agent is recognised even when its transcript is unavailable', () => {
      const a = { session_id: 'nope', agent_id: 'ghost', agent_type: 'doctrine:explorer', transcript_path: path.join(tmp, 'missing.jsonl') };
      assert.equal(decisionOf(handback(a, 'no block')), 'deny');
    });

    test("other plugins' agents and look-alike types are not gated without the tag line", () => {
      for (const type of ['other:implementer', 'doctrine', 'doctrine:', 'Doctrine:critic', 'doctrine:a:b', 'general-purpose', 42, null]) {
        const a = { ...agent({ prompt: PLAIN }), agent_type: type };
        assert.equal(handback(a, 'no block').stdout, '', `agent_type ${JSON.stringify(type)}`);
      }
    });

    test('the tag line still marks a leaf of another agent type', () => {
      const a = { ...agent(), agent_type: 'other:worker' };
      assert.equal(decisionOf(handback(a, 'no block')), 'deny');
    });
  });

  describe('result-gate: SubagentStop (fallback)', () => {
    test('valid final message passes', () => {
      assert.equal(stop(agent(), reportWith(validResult())).stdout, '');
    });

    test('missing block is blocked once, then allowed and logged', () => {
      const a = agent();
      const first = stop(a, 'finished');
      assert.equal(first.status, 0);
      assert.equal(first.json.decision, 'block');
      assert.match(first.json.reason, /^DOCTRINE-DENY:result-gate: /);
      const second = stop(a, 'finished again');
      assert.equal(second.stdout, '');
      assert.equal(readJsonl(missPath()).length, 1);
      assert.equal(readJsonl(missPath())[0].via, 'subagent-stop');
    });

    test('stop_hook_active allows immediately and logs the miss', () => {
      const a = agent();
      const r = stop(a, 'finished', { stop_hook_active: true });
      assert.equal(r.stdout, '');
      assert.equal(readJsonl(missPath()).length, 1);
      // it did not consume the one allowed block
      assert.equal(stop(a, 'finished').json.decision, 'block');
    });

    test('malformed block is blocked', () => {
      const r = stop(agent(), '```json\n{"schema":"doctrine-result/1", oops}\n```');
      assert.equal(r.json.decision, 'block');
      assert.match(r.json.reason, /not valid JSON/);
    });

    test('fallback only applies when no handback was recorded', () => {
      const a = agent();
      const asked = handback(a, reportWith(validResult()));
      assert.equal(handback(a, suggestedPointer(asked)).stdout, '');
      assert.equal(stop(a, 'plain closing remark').stdout, '');
    });

    test('a handback that was denied then allowed also counts as recorded', () => {
      const a = agent();
      handback(a, 'x');
      handback(a, 'x');
      assert.equal(stop(a, 'plain closing remark').stdout, '');
    });

    test('non-leaf agents are not gated', () => {
      assert.equal(stop(agent({ prompt: 'Explain the codebase.' }), 'free text').stdout, '');
    });

    test('missing agent_id or unknown transcript fails open', () => {
      assert.equal(runHookScript('result-gate', { hook_event_name: 'SubagentStop', last_assistant_message: 'x', session_id: 's' }, env).stdout, '');
      assert.equal(stop({ session_id: 's', agent_id: 'ghost', transcript_path: path.join(tmp, 'none.jsonl') }, 'x').stdout, '');
    });

    test('valid final message captures lessons through the fallback path', () => {
      const lessons = [{ trigger: 'on Windows', lesson: 'use a directory shim for node --test', evidence: 'N3' }];
      stop(agent(), reportWith(validResult({ lessons })));
      const rows = readJsonl(path.join(env.CLAUDE_PLUGIN_DATA, 'lesson-candidates.jsonl'));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].lesson, 'use a directory shim for node --test');
    });

    test('malformed stop input fails open or blocks once, never crashes', () => {
      for (const bad of [{ last_assistant_message: null }, { last_assistant_message: 12 }, {}]) {
        const r = runHookScript('result-gate', { hook_event_name: 'SubagentStop', ...agent(), ...bad }, env);
        assert.equal(r.status, 0);
        assert.ok(r.stdout === '' || r.json?.decision === 'block');
      }
    });
  });

  describe('result-gate: prose cap', () => {
    const atCap = 'p'.repeat(PROSE_CAP_CHARS);
    const overCap = 'p'.repeat(PROSE_CAP_CHARS + 1);
    const lessonsFile = () => path.join(env.CLAUDE_PLUGIN_DATA, 'lesson-candidates.jsonl');

    test('prose at the cap passes; the block and its fences do not count', () => {
      const big = validResult({ gaps: ['g'.repeat(5000)] });
      assert.match(reasonOf(handback(agent(), reportWith(big, atCap))), POINTER_ASK);
    });

    test('prose over the cap is denied once with its length, then allowed and logged', () => {
      const a = agent();
      const first = handback(a, reportWith(validResult(), overCap));
      assert.equal(decisionOf(first), 'deny');
      assert.match(reasonOf(first), new RegExp(`prose outside the result block is ${PROSE_CAP_CHARS + 1} characters \\(cap ${PROSE_CAP_CHARS}`));
      assert.match(reasonOf(first), /"details"/);
      assert.equal(handback(a, reportWith(validResult(), overCap)).stdout, '');
      assert.equal(readJsonl(missPath()).length, 1);
    });

    test('a shortened second attempt with a details file passes and records no miss', () => {
      const a = agent();
      assert.equal(decisionOf(handback(a, reportWith(validResult(), overCap))), 'deny');
      assert.equal(handback(a, reportWith(validResult({ details: 'C:/scratch/N3-details.md' }), 'Short.')).stdout, '');
      assert.equal(readJsonl(missPath()).length, 0);
    });

    test('prose after the block counts too', () => {
      const msg = `${reportWith(validResult(), 'Short.')}\n${overCap}`;
      assert.equal(decisionOf(handback(agent(), msg)), 'deny');
    });

    test('schema errors and the prose cap are reported together', () => {
      const r = handback(agent(), reportWith(validResult({ status: 'done' }), overCap));
      assert.match(reasonOf(r), /status/);
      assert.match(reasonOf(r), /prose outside the result block/);
    });

    test('the optional details field must be a non-empty string', () => {
      assert.equal(decisionOf(handback(agent(), reportWith(validResult({ details: '' })))), 'deny');
      assert.equal(decisionOf(handback(agent(), reportWith(validResult({ details: 3 })))), 'deny');
    });

    test('missing schema file still applies the cap', () => {
      const e = { ...env, DOCTRINE_RESULT_SCHEMA: path.join(tmp, 'absent.schema.json') };
      const input = { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message: reportWith({ schema: 'doctrine-result/1' }, overCap) }, ...agent() };
      assert.equal(decisionOf(runHookScript('result-gate', input, e)), 'deny');
    });

    test('fallback: over-cap prose is blocked once, and a valid block still yields its lessons once', () => {
      const a = agent();
      const lessons = [{ trigger: 'long reports', lesson: 'put evidence in the details file' }];
      const first = stop(a, reportWith(validResult({ lessons }), overCap));
      assert.equal(first.json.decision, 'block');
      assert.match(first.json.reason, /prose outside the result block/);
      assert.equal(readJsonl(lessonsFile()).length, 1);
      assert.equal(stop(a, reportWith(validResult({ lessons }), overCap)).stdout, '');
      assert.equal(readJsonl(lessonsFile()).length, 1);
    });
  });

});
