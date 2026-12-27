import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIXTURES, REPO_ROOT, SCHEMA_FIXTURE, makeTmp, mainTranscriptPath, reasonOf, reportWith, rmTmp, runHookScript, validResult,
  writeSubagentTranscript,
} from './helpers.mjs';

const call = (name, input) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name, input }] } });
const shell = (command) => call('Bash', { command });
const node = (id, over = {}) => ({ id, demand: `${id.toLowerCase().repeat(16)}`.slice(0, 16), session: 's1', batch: null, ...over });
const list = (waiting, required = true) => JSON.stringify({ required, waiting, findings: [], waived: [] });

describe('plan review reminder and open points', () => {
  let tmp;
  let env;
  beforeEach(() => {
    tmp = makeTmp('doctrine-planreview-');
    env = {
      CLAUDE_PLUGIN_DATA: path.join(tmp, 'data'), IMPERIUM_PLAN_STATE_DIR: path.join(tmp, 'state'), IMPERIUM_PLAN_SESSION: '',
      CLAUDE_CODE_SESSION_ID: 's1', HOME: tmp, USERPROFILE: tmp, DOCTRINE_PLAN_TOOL: path.join(FIXTURES, 'plan-tool-review.mjs'),
      FAKE_REVIEW_LIST: list([node('A'), node('B')]),
    };
  });
  afterEach(() => rmTmp(tmp));

  function transcript(lines) {
    const file = mainTranscriptPath(tmp, 's1');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.join('\n') + '\n');
    return file;
  }
  const edits = Array.from({ length: 10 }, (_, i) => shell(`node plan.mjs set N${i} title x --plan @roadmap`));
  const stop = (lines = edits, extra = {}, more = {}) => runHookScript('plan-review', { hook_event_name: 'Stop', session_id: 's1', cwd: tmp, transcript_path: transcript(lines), ...extra }, { ...env, ...more });

  test('after ten edits one reminder at Stop, none again for the same demands, again when a demand changes', () => {
    const first = stop();
    assert.equal(first.json.decision, 'block');
    assert.match(first.json.reason, /2 of your nodes are not closed for review: A, B\./);
    assert.match(first.json.reason, /plan\.mjs review close --plan @roadmap --nodes A,B --json/);
    assert.equal(stop().stdout, '');
    assert.match(stop(edits, {}, { FAKE_REVIEW_LIST: list([node('A', { demand: 'f'.repeat(16) })]) }).json.reason, /: A\./);
  });

  test('no hook but Stop runs it, so nothing appears within the turn', () => {
    const hooks = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
    const events = Object.keys(hooks).filter((e) => JSON.stringify(hooks[e]).includes('plan-review.mjs'));
    assert.deepEqual(events, ['Stop']);
  });

  test('a closed node is named until a dispatch carries its demand', () => {
    const closed = { FAKE_REVIEW_LIST: list([node('A', { batch: 'b1' })]) };
    assert.equal(stop([...edits, call('Workflow', { args: { demand: node('A').demand } })], {}, closed).stdout, '');
    assert.match(stop(edits, {}, closed).json.reason, /closed but no critic was started: A\./);
  });

  const silent = [
    ['a subagent', {}, { agent_id: 'x1', agent_type: 'doctrine:implementer' }],
    ['another session\'s nodes', { FAKE_REVIEW_LIST: list([node('A', { session: 's2' })]) }],
    ['review switched off', { FAKE_REVIEW_LIST: list([node('A')], false) }],
    ['a plan tool without review', { FAKE_NO_REVIEW: '1' }],
    ['unreadable output', { FAKE_REVIEW_LIST: 'not json' }],
    ['a missing tool', { DOCTRINE_PLAN_TOOL: path.join(FIXTURES, 'no-such-tool.mjs') }],
    ['the pinned plan tool', { DOCTRINE_PLAN_TOOL: '' }],
  ];
  for (const [name, more, extra] of silent) {
    test(`silent: ${name}`, () => {
      const r = stop(edits, extra ?? {}, more);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '');
    });
  }
  test('silent: a session that named no plan, or a missing transcript', () => {
    assert.equal(stop([shell('git status')]).stdout, '');
    assert.equal(stop(edits, { transcript_path: path.join(tmp, 'none.jsonl') }).stdout, '');
  });

  function handBack({ result, commands = [], prompt = 'Role: leaf; Profile: implementer\nPlan claim: N3.\n', more = {} }) {
    const agentId = `agent${Math.random().toString(36).slice(2, 8)}`;
    const file = writeSubagentTranscript(tmp, { sessionId: 's1', agentId, prompt });
    fs.appendFileSync(file, commands.map(shell).join('\n') + '\n');
    const input = { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', session_id: 's1', agent_id: agentId, agent_type: 'doctrine:implementer', cwd: tmp, transcript_path: mainTranscriptPath(tmp, 's1'), tool_input: { message: reportWith(validResult(result)) } };
    return () => runHookScript('result-gate', input, { ...env, DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE, ...more });
  }
  const handover = { open: [{ item: 'the retry path', do: 'write it', at: 'a.mjs' }] };

  for (const [name, result] of [['gaps', { gaps: ['the retry path'] }], ['handover open', { handover }]]) {
    test(`an unrecorded ${name} entry is named once`, () => {
      const send = handBack({ result });
      assert.match(reasonOf(send()), /Not recorded on your plan node: "the retry path".*update --open/);
      assert.doesNotMatch(reasonOf(send()), /Not recorded/);
    });
  }

  test('a recorded point, no claim in the brief, or a tool without the command is not named', () => {
    const gaps = { gaps: ['the retry path'] };
    for (const over of [
      { commands: ['node plan.mjs update --open "the retry path" --plan @roadmap'] },
      { prompt: 'Role: leaf; Profile: implementer\nTask N3.\n' },
      { more: { DOCTRINE_PLAN_TOOL: '' } },
    ]) assert.doesNotMatch(reasonOf(handBack({ result: gaps, ...over })()), /Not recorded/);
  });
});
