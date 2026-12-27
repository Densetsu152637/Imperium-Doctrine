import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIXTURES, REPO_ROOT, SCHEMA_FIXTURE, makeTmp, mainTranscriptPath, reasonOf, reportWith, rmTmp, runHookScript, validResult,
  writeSubagentTranscript,
} from './helpers.mjs';

const call = (name, input) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name, input }] } });
const shell = (command) => call('Bash', { command });
let calls = 0;
// A shell call with its result, as a transcript records it.
function ran(command, failed = false) {
  const id = `toolu_${calls += 1}`;
  return [
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: failed, content: '' }] } }),
  ].join('\n');
}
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
    assert.match(first.json.reason, /plan-tool-review\.mjs" review close --plan "@roadmap" --nodes A,B --json/);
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

  test('a refused dispatch starts no critic; one still running counts', () => {
    const closed = { FAKE_REVIEW_LIST: list([node('A', { batch: 'b1' })]) };
    const dispatch = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_d', name: 'Agent', input: { prompt: node('A').demand } }] } });
    const refused = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_d', is_error: true, content: 'denied by hook' }] } });
    assert.equal(stop([...edits, dispatch], {}, closed).stdout, '');
    assert.match(stop([...edits, dispatch, refused], {}, closed).json.reason, /closed but no critic was started: A\./);
  });

  test('the printed command runs as it stands, with spaces in both paths', () => {
    const tool = path.join(tmp, 'tool dir', 'plan.mjs');
    fs.mkdirSync(path.dirname(tool), { recursive: true });
    fs.copyFileSync(path.join(FIXTURES, 'plan-tool-review.mjs'), tool);
    const plan = path.join(tmp, 'some folder', 'plan');
    const out = stop([shell(`node plan.mjs show --plan "${plan}"`)], {}, { DOCTRINE_PLAN_TOOL: tool });
    const command = /run: (node .+? --json)/.exec(out.json.reason)[1];
    assert.ok(!command.includes('\\'), command);
    const r = spawnSync(command, { shell: true, encoding: 'utf8', env: { ...process.env, ...env } });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    assert.equal(path.resolve(got[got.indexOf('--plan') + 1]), plan);
  });

  test('a Git Bash drive path names the same plan', () => {
    const plan = path.join(tmp, 'plan');
    const posix = plan.replaceAll('\\', '/').replace(/^([a-zA-Z]):/, (_, d) => `/${d.toLowerCase()}`);
    const log = path.join(tmp, 'tool.log');
    stop([shell(`node plan.mjs show --plan ${posix.includes(' ') ? `"${posix}"` : posix}`)], {}, { FAKE_REVIEW_LOG: log });
    const asked = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((a) => a[1] === 'list');
    assert.equal(asked[asked.indexOf('--plan') + 1].toLowerCase(), plan.toLowerCase());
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

  function handBack({ result, commands = [], failed = false, relayed = '', prompt = 'Role: leaf; Profile: implementer\nPlan claim: N3.\n', more = {}, event = null }) {
    const agentId = `agent${Math.random().toString(36).slice(2, 8)}`;
    const file = writeSubagentTranscript(tmp, { sessionId: 's1', agentId, prompt });
    // A workflow records the user's request it relays before the task.
    if (relayed) fs.writeFileSync(file, `${JSON.stringify({ type: 'user', isSidechain: true, message: { role: 'user', content: relayed } })}\n${fs.readFileSync(file, 'utf8')}`);
    fs.appendFileSync(file, commands.map((c) => ran(c, failed)).join('\n') + '\n');
    const input = { hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', session_id: 's1', agent_id: agentId, agent_type: 'doctrine:implementer', cwd: tmp, transcript_path: mainTranscriptPath(tmp, 's1'), tool_input: { message: reportWith(validResult(result)) } };
    return (over = event) => runHookScript('result-gate', { ...input, ...over }, { ...env, DOCTRINE_RESULT_SCHEMA: SCHEMA_FIXTURE, ...more });
  }
  const handover = { open: [{ item: 'the retry path', do: 'write it', at: 'a.mjs' }] };

  for (const [name, result] of [['gaps', { gaps: ['the retry path'] }], ['handover open', { handover }]]) {
    test(`an unrecorded ${name} entry is named once`, () => {
      const send = handBack({ result });
      assert.match(reasonOf(send()), /Not recorded on your plan node: "the retry path".*update --open/);
      assert.doesNotMatch(reasonOf(send()), /Not recorded/);
    });
  }

  const gapsResult = { gaps: ['the retry path'] };
  const named = /Not recorded on your plan node: "the retry path"/;
  const report = (message) => ({ tool_input: { message } });
  const stopped = (message) => ({ hook_event_name: 'SubagentStop', last_assistant_message: message });

  test('a valid report after a denied one still names the point, once', () => {
    const send = handBack({ result: gapsResult });
    assert.doesNotMatch(reasonOf(send(report('no result block'))), /Not recorded/);
    assert.match(reasonOf(send()), named);
    assert.equal(send().stdout, '');
  });

  test('a second report over the prose cap alone still names the point', () => {
    const send = handBack({ result: gapsResult });
    send(report('no result block'));
    assert.match(reasonOf(send(report(`${'x '.repeat(2000)}\n${reportWith(validResult(gapsResult))}`))), named);
  });

  test('a leaf that ends without a hand-back is told once', () => {
    const send = handBack({ result: gapsResult });
    const end = stopped(reportWith(validResult(gapsResult)));
    const first = send(end);
    assert.equal(first.json.decision, 'block');
    assert.match(first.json.reason, named);
    assert.equal(send({ ...end, stop_hook_active: true }).stdout, '');
  });

  for (const [name, result] of [['gaps', gapsResult], ['handover open', { handover: { open: handover.open, next: 'n' } }]]) {
    test(`a StructuredOutput return names an unrecorded ${name} entry once`, () => {
      const send = handBack({ result: {}, event: { tool_name: 'StructuredOutput', tool_input: { commit: 'abc', ...result } } });
      assert.match(reasonOf(send()), named);
      assert.equal(send().stdout, '');
    });
  }

  test('StructuredOutput reaches the result gate', () => {
    const hooks = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks;
    const gate = hooks.PreToolUse.find((h) => JSON.stringify(h.hooks).includes('result-gate.mjs'));
    assert.ok(gate.matcher.split('|').includes('StructuredOutput'));
  });

  test('a brief that follows a relayed request still counts', () => {
    const send = handBack({ result: { gaps: ['the retry path'] }, relayed: '[Workflow harness - user request] do it now' });
    assert.match(reasonOf(send()), /Not recorded on your plan node/);
  });

  test('another recorded point, or a refused command, does not record this one', () => {
    for (const over of [
      { commands: ['node plan.mjs update --open "something else" --plan @roadmap'] },
      { commands: ['node plan.mjs update --open "the retry path" --plan @roadmap'], failed: true },
    ]) assert.match(reasonOf(handBack({ result: { gaps: ['the retry path'] }, ...over })()), /Not recorded on your plan node: "the retry path"/);
  });

  for (const [name, gap, command] of [
    ['escaped quotes', 'the "retry" path', 'node plan.mjs update --open "the \\"retry\\" path"'],
    ['escaped backticks', 'the `retry` path', 'node plan.mjs update --open "the \\`retry\\` path"'],
    ['PowerShell doubled quotes', 'the "retry" path', 'node plan.mjs update --open "the ""retry"" path"'],
    ['PowerShell backtick escapes', 'the "retry" path', 'node plan.mjs update --open "the `"retry`" path"'],
  ]) {
    test(`a point recorded with ${name} is not named`, () => {
      assert.doesNotMatch(reasonOf(handBack({ result: { gaps: [gap] }, commands: [command] })()), /Not recorded/);
    });
  }

  for (const ending of ['claim end --pr o/r#1 --if-node 4', 'claim release']) {
    test(`after ${ending.split(' ').slice(0, 2).join(' ')} the note gives the way out instead of the refused command`, () => {
      const reason = reasonOf(handBack({ result: gapsResult, commands: [`node plan.mjs ${ending}`] })());
      assert.match(reason, named);
      assert.match(reason, /claim has ended.*keep each in `gaps` or hand-over `open`/);
      assert.doesNotMatch(reason, /Record each with/);
    });
  }

  test('a refused claim end leaves the command, with the way out beside it', () => {
    const reason = reasonOf(handBack({ result: gapsResult, commands: ['node plan.mjs claim end --pr o/r#1'], failed: true })());
    assert.match(reason, /Record each with .*update --open.*If the claim has ended, do not retry/);
  });

  test('the claim guide records open points before the claim ends', () => {
    const guide = fs.readFileSync(path.join(REPO_ROOT, 'guides', 'plan-claim.md'), 'utf8');
    assert.match(guide, /update --open "<point>"` before `claim end` or `claim release`/);
  });

  test('the Codex notes name review list only for a tool that has it', () => {
    const notes = fs.readFileSync(path.join(REPO_ROOT, 'hosts', 'codex.md'), 'utf8');
    assert.match(notes, /With a plan tool that has `review`, before ending a turn .*review list/);
  });

  test('a recorded point, no claim in the brief, or a tool without the command is not named', () => {
    const gaps = { gaps: ['the retry path'] };
    for (const over of [
      { commands: ['node plan.mjs update --open "the retry path" --plan @roadmap'] },
      { prompt: 'Role: leaf; Profile: implementer\nTask N3.\n' },
      { more: { DOCTRINE_PLAN_TOOL: '' } },
    ]) assert.doesNotMatch(reasonOf(handBack({ result: gaps, ...over })()), /Not recorded/);
  });
});
