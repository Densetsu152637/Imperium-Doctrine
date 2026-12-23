import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO_ROOT, makeTmp, reasonOf, rmTmp } from './helpers.mjs';
import { extractResult, fencedJsonBlocks, validateResultText } from '../../scripts/hooks/lib/result-block.mjs';
import { inboxDir } from '../../scripts/hooks/lib/report-inbox.mjs';
import { handle as resultGate } from '../../scripts/hooks/result-gate.mjs';
import { handle as gitGuard } from '../../scripts/hooks/git-guard.mjs';
import { buildContext } from '../../scripts/hooks/session-start.mjs';

const block = (extra = {}) => ({
  schema: 'doctrine-result/1',
  task_id: 'T1',
  status: 'ready for review',
  verdicts: [{ goal: 'works', pass: true, evidence: 'ran it' }],
  commits: [],
  paths: [],
  next_action: { action: 'Review', owner: 'root' },
  lessons: [],
  ...extra,
});
const report = (value) => `Done.\n\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\n`;
const noPass = block({ verdicts: [{ goal: 'works', evidence: 'ran it' }] });
const NOTHING_RAN = /Nothing in this call ran, its other commands included\./;

describe('refusal examples', () => {
  let tmp;
  let env;
  before(() => {
    tmp = makeTmp();
    env = { CLAUDE_PLUGIN_DATA: tmp, CLAUDE_PLUGIN_ROOT: REPO_ROOT };
  });
  after(() => rmTmp(tmp));

  const handBack = (agent, message) => reasonOf({
    json: resultGate({
      session_id: 's1',
      agent_id: agent,
      agent_type: 'doctrine:implementer',
      hook_event_name: 'PreToolUse',
      tool_name: 'SubagentHandback',
      tool_input: { message },
    }, env),
  });

  test('a string next_action is accepted and read as an object by every reader', () => {
    const text = report(block({ next_action: 'Review it' }));
    const v = validateResultText(text, env);
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.value.next_action, { action: 'Review it', owner: 'root' });
    assert.deepEqual(extractResult(text).value.next_action, v.value.next_action);
  });

  test('a string gaps becomes a list', () => {
    const v = validateResultText(report(block({ gaps: 'not run on Linux' })), env);
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.value.gaps, ['not run on Linux']);
  });

  test('a string lesson is refused, naming the accepted form, and nothing is dropped', () => {
    const lessons = ['ALWAYS-CHECK-X'];
    const text = report(block({ lessons }));
    assert.deepEqual(extractResult(text).value.lessons, lessons);
    assert.match(validateResultText(text, env).errors.join('; '), /\$\.lessons\[0\]: expected object/);
    assert.match(handBack('lesson-leaf', text), /a lesson is \{"trigger","lesson"\}/);
    const corrected = report(block({ lessons: [{ trigger: 'when', lesson: 'ALWAYS-CHECK-X' }] }));
    assert.equal(handBack('lesson-leaf', corrected), '');
  });

  test('a missing goal, pass or evidence stays an error', () => {
    for (const key of ['goal', 'pass', 'evidence']) {
      const verdict = { goal: 'g', pass: true, evidence: 'e' };
      delete verdict[key];
      assert.equal(validateResultText(report(block({ verdicts: [verdict] })), env).ok, false, key);
    }
  });

  const assertExample = (reason) => {
    const [example] = fencedJsonBlocks(reason);
    assert.ok(example, `no fenced example in: ${reason}`);
    assert.deepEqual(validateResultText(`\`\`\`json\n${example.text}\n\`\`\``, env).errors, []);
    const value = JSON.parse(example.text);
    for (const key of ['verdicts', 'next_action', 'gaps']) assert.ok(key in value, key);
    assert.ok(value.verdicts.every((v) => v.pass !== true), 'a copied example must not claim a pass');
  };

  test('a rejected inline hand-back prints a complete example that passes', () => {
    const reason = handBack('a1', report(noPass));
    assert.match(reason, /pass/);
    assertExample(reason);
  });

  test('a rejected result file behind a pointer prints the example too', () => {
    const dir = inboxDir('s1', env);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'T1.r1.md');
    fs.writeFileSync(file, report(noPass));
    assertExample(handBack('a2', `RESULT T1 | ready for review | 1/1 pass | ${file}`));
  });

  const guard = (command) => reasonOf({
    json: gitGuard({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, agent_id: 'a1', cwd: tmp }, env),
  });

  test('leaf push, pull request and heredoc refusals show the accepted form and that nothing ran', () => {
    const cases = [
      ['git add . && git push', /git push -u origin HEAD:refs\/heads\/<branch>/],
      ['gh pr create --title t --body b', /gh pr create --draft --base <base> --title "<title>" --body-file <file>/],
      ["cat > n.md <<'EOF'\ngit push\nEOF", /git commit -F <file>/],
    ];
    for (const [command, form] of cases) {
      const reason = guard(command);
      assert.match(reason, form, command);
      assert.match(reason, NOTHING_RAN, command);
    }
  });

  const waiting = (count) => {
    fs.writeFileSync(path.join(tmp, 'lesson-candidates.jsonl'), '{}\n'.repeat(count));
    return buildContext(env);
  };

  test('the candidates line shows how many wait, and triage due above 20', () => {
    assert.match(waiting(25), /lesson candidates file: .*\(25 waiting, triage due\)/);
    assert.match(waiting(21), /triage due/);
    for (const count of [20, 5]) {
      const text = waiting(count);
      assert.match(text, new RegExp(`\\(${count} waiting\\)`));
      assert.doesNotMatch(text, /triage due/);
    }
  });

  test('an unreadable candidates file never stops the session start', () => {
    const file = path.join(tmp, 'lesson-candidates.jsonl');
    fs.rmSync(file, { force: true });
    fs.mkdirSync(file);
    const text = buildContext(env);
    assert.match(text, /lesson candidates file: /);
    assert.doesNotMatch(text, /waiting/);
    fs.rmdirSync(file);
  });
});
