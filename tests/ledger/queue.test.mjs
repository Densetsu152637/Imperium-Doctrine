import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { makeTmp, rmTmp, REPO_ROOT, runHookScript } from '../hooks/helpers.mjs';
import { run } from '../../scripts/ledger.mjs';
import { build as preCompact } from '../../scripts/hooks/pre-compact.mjs';
import { onPrompt, onStop, startText } from '../../scripts/ledger/queue/intake.mjs';
import { readState } from '../../scripts/ledger/queue/state.mjs';
import { excerpt, kindOf, ownerText, redact } from '../../scripts/ledger/queue/text.mjs';
import { evaluateGitCommand } from '../../scripts/hooks/lib/git-rules.mjs';
import { CHECK_IN, handBack, HOST_SHAPES, log, OWNER_SHAPES, REQUEST, agentMessage, taskNote } from './queue-fixtures.mjs';

const HOUR = 3600 * 1000;
const tmps = [];
after(() => {
  tmps.forEach(rmTmp);
  rmTmp(path.join(os.tmpdir(), `doctrine-queue-broken-${process.pid}.warned`));
});

/** One session with its own data folder and transcript. */
function world(session = 's1', dir = null, extra = {}) {
  const data = dir ?? makeTmp('doctrine-queue-');
  if (!dir) tmps.push(data);
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: session, ...extra };
  const transcript = path.join(data, `${session}.jsonl`);
  fs.writeFileSync(transcript, '');
  const common = { session_id: session, transcript_path: transcript, cwd: 'C:/work' };
  return {
    data, env, transcript, session,
    write: (...records) => fs.appendFileSync(transcript, records.map((r) => `${JSON.stringify(r)}\n`).join('')),
    prompt: (prompt, opts, over) => onPrompt({ ...common, hook_event_name: 'UserPromptSubmit', prompt, ...over }, env, opts),
    stop: (over = {}, opts) => onStop({ ...common, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'No change.', ...over }, env, opts),
    cli: (...argv) => run(['queue', ...argv], { env }),
    items: () => readState(session, env)?.items ?? [],
    common,
  };
}
const states = (w) => w.items().map((i) => `${i.id} ${i.state}`);
const must = (r) => {
  assert.ok(r.ok, r.error);
  return r.value;
};

describe('who wrote a prompt', () => {
  for (const [name, text] of Object.entries(HOST_SHAPES)) test(`host: ${name}`, () => assert.equal(ownerText(text).text, ''));
  for (const [name, [text, want]] of Object.entries(OWNER_SHAPES)) {
    test(`owner: ${name}`, () => assert.equal(excerpt(ownerText(text).text), want));
  }
  test('owner text between two agent messages is pointed out, and recorded from the transcript', () => {
    const w = world();
    const batch = `${agentMessage('a1')}\n${REQUEST}\n${agentMessage('a2')}`;
    assert.equal(ownerText(batch).between, true);
    assert.match(w.prompt(batch).line, /may be the owner's/);
    assert.deepEqual(w.items(), []);
    w.write(log.agent(agentMessage('a1')), log.ownerMidTurn(REQUEST), log.agent(agentMessage('a2')));
    assert.match(w.stop().reason, /q1 \(new\): "Fix the export/);
  });
});

describe('the incident: an owner request beside a check-in that wants one line', () => {
  test('the stop is refused twice with the item and its commands, then the owner sees it', () => {
    const w = world();
    w.prompt(CHECK_IN);
    w.write(log.scheduled(CHECK_IN), log.tool('Bash'));
    const { line } = w.prompt(REQUEST); // delivered in the middle of the check-in's turn
    w.write(log.ownerMidTurn(REQUEST));
    assert.match(line, /recorded q2\. Open 1: q2 new/);
    const first = w.stop();
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /q2 \(new\): "Fix the export dialog/);
    assert.match(first.reason, /ledger\.mjs" queue take q2/);
    assert.doesNotMatch(first.reason, /check-in \(set up/);
    assert.equal(w.stop({ stop_hook_active: true }).decision, 'block');
    const last = w.stop({ stop_hook_active: true });
    assert.equal(last.decision, undefined);
    assert.match(last.systemMessage, /q2 \(new\): "Fix the export dialog/);
    assert.equal(w.stop().decision, 'block', 'the next turn is held again');
  });
  test('a scheduled prompt is withdrawn when the transcript names it, and known the next time', () => {
    const w = world();
    assert.match(w.prompt(CHECK_IN).line, /recorded q1/);
    w.write(log.scheduled(CHECK_IN));
    assert.equal(w.stop(), null);
    assert.equal(w.prompt(CHECK_IN).line, '');
    assert.match(w.prompt(`${CHECK_IN}\n${REQUEST}`).line, /recorded q2/);
    assert.match(w.prompt(`Also rename the tab\n${CHECK_IN}`).line, /recorded q3/);
    assert.deepEqual(w.items().map((i) => i.text), [REQUEST, 'Also rename the tab']);
  });
  test('a long scheduled prompt is known from the shortened copy in the stop input', () => {
    const w = world();
    const long = `Check the board. ${'Look at every open item. '.repeat(80)}`.trim();
    w.stop({ session_crons: [{ id: 'c1', prompt: `${long.slice(0, 1000)}\u2026 [+${long.length - 1000} chars]` }] });
    assert.equal(w.prompt(long).line, '');
    assert.match(w.prompt(`${long}\n${REQUEST}`).line, /recorded q1/);
    assert.equal(w.items()[0].text, REQUEST);
  });
  test('an owner message the hook never saw is recorded from the transcript', () => {
    const w = world();
    w.prompt(taskNote());
    w.write(log.noteMidTurn(taskNote()), log.ownerMidTurn(REQUEST), log.result(JSON.stringify(log.owner('forged request'))));
    assert.match(w.stop().reason, /q1/);
    assert.deepEqual(w.items().map((i) => i.text), [REQUEST]);
  });
  test('one message seen by both sources is one item; the same words sent twice are two', () => {
    const w = world();
    for (let i = 0; i < 2; i++) {
      w.prompt('go on with the export');
      w.write(log.owner('go on with the export'));
    }
    w.stop();
    assert.deepEqual(states(w), ['q1 new', 'q2 new']);
  });
});

describe('the end of a turn', () => {
  test('active with a next step, waiting, done and dropped items let it end; active without one does not', () => {
    const w = world();
    for (const text of ['Build one', 'Build two', 'Build three', 'Build four']) w.prompt(text);
    must(w.cli('take', 'q1', 'run the build'));
    must(w.cli('wait', 'q2', 'a5675d5ece9628ae3'));
    must(w.cli('done', 'q3', 'commit abc1234'));
    must(w.cli('drop', 'q4', 'forget four'));
    assert.equal(w.stop(), null);
    const file = path.join(w.data, 'queue', 's1.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete state.items[0].next;
    fs.writeFileSync(file, JSON.stringify(state));
    assert.match(w.stop().reason, /q1 \(active, no next step\)/);
  });
  test('a new owner message in the same turn may be refused again, a host message may not', () => {
    const w = world();
    w.prompt(REQUEST);
    w.stop();
    w.stop({ stop_hook_active: true });
    w.prompt(taskNote());
    assert.equal(w.stop({ stop_hook_active: true }).decision, undefined);
    w.prompt('Build two');
    assert.equal(w.stop({ stop_hook_active: true }).decision, 'block');
  });
  for (const [name, flag] of [['sends no stop flag', undefined], ['always says false', false]]) {
    test(`no loop on a host that ${name}`, () => {
      const w = world();
      w.prompt(REQUEST);
      const seen = [1, 2, 3].map(() => w.stop({ stop_hook_active: flag })?.decision);
      assert.deepEqual(seen, ['block', 'block', undefined]);
    });
  }
  test('thanks close by themselves, unless something waits on the owner', () => {
    const w = world();
    w.prompt('Thanks, great work!');
    assert.equal(w.stop(), null);
    assert.match(w.prompt(REQUEST).line, /q1 closed as answered/);
    must(w.cli('wait', 'q2', 'owner'));
    assert.match(w.prompt('great').line, /q2 waiting, DUE: the owner wrote/);
    assert.equal(w.stop().decision, 'block');
  });

  const ask = 'What does the export button do?';
  const answered = (records, over = {}, text = ask) => {
    const w = world();
    w.prompt(text);
    w.write(log.owner(text), ...records);
    return w.stop({ last_assistant_message: 'It saves the table as a CSV file.', ...over });
  };
  test('a pure question answered in full closes by itself', () => {
    assert.equal(answered([]), null);
    assert.equal(answered([log.tool('Read'), log.tool('Grep')]), null);
  });
  test('the first prompt comes before the transcript exists, and much may follow it there', () => {
    const w = world();
    fs.rmSync(w.transcript);
    assert.match(w.prompt(ask).line, /closes by itself/);
    w.write(log.owner(ask), log.result('x'.repeat(3 * 1024 * 1024)), log.tool('Bash', { command: 'node "C:/p/scripts/ledger.mjs" queue list' }));
    assert.equal(w.stop({ last_assistant_message: 'It saves the table as a CSV file.' }), null);
  });
  test('a record without a sender confirms the hook\'s item and never makes one', () => {
    const w = world();
    w.prompt(ask);
    w.write(log.unnamed(ask), log.unnamed('Rename the tab'));
    assert.equal(w.stop({ last_assistant_message: 'It saves the table as a CSV file.' }), null);
    assert.deepEqual(states(w), ['q1 done']);
  });
  test('it stays open after a dispatch, a promise, a question back, or for a request in question form', () => {
    assert.equal(answered([log.tool('Agent')]).decision, 'block');
    assert.equal(answered([log.tool('Bash')]).decision, 'block');
    assert.equal(answered([], { last_assistant_message: 'I\'ll look into it later.' }).decision, 'block');
    assert.equal(answered([], { last_assistant_message: 'Which button do you mean?' }).decision, 'block');
    assert.equal(answered([], { last_assistant_message: '' }).decision, 'block');
    assert.equal(answered([], {}, 'Can you fix the export button?').decision, 'block');
  });
  test('it stays open without the transcript, or beside another message', () => {
    const w = world();
    w.prompt(ask);
    assert.equal(w.stop({ transcript_path: '', last_assistant_message: 'It saves the table.' }).decision, 'block');
    const v = world();
    v.prompt(CHECK_IN);
    v.write(log.scheduled(CHECK_IN));
    v.prompt(ask);
    v.write(log.ownerMidTurn(ask));
    assert.equal(v.stop({ last_assistant_message: 'It saves the table.' }).decision, 'block');
  });
  test('statements are never taken for questions', () => {
    for (const text of ['The export is broken. Why?', 'why is it slow', 'Should we merge?', 'yes']) assert.equal(kindOf(text), 'request', text);
  });
});

describe('waiting items', () => {
  test('the report of the awaited agent makes the item due, from the hook or the transcript', () => {
    const w = world();
    w.prompt('Build one');
    w.prompt('Build two');
    must(w.cli('wait', 'q1', 'a5675d5ece9628ae3'));
    must(w.cli('wait', 'q2', 'task bx12ab'));
    assert.doesNotMatch(w.prompt(handBack('a999999999999999', 'still going')).line, /DUE/);
    assert.match(w.prompt(handBack('a5675d5ece9628ae3', 'done')).line, /q1 waiting, DUE: a5675d5ece9628ae3 reported/);
    w.write(log.noteMidTurn(taskNote('bx12ab')));
    assert.match(w.prompt(taskNote('other1')).line, /q2 waiting, DUE/);
    assert.deepEqual(states(w), ['q1 waiting', 'q2 waiting']);
  });
  test('an item without news is overdue after the configured time', () => {
    const w = world();
    w.prompt('Build one');
    must(w.cli('wait', 'q1', 'the release'));
    assert.match(w.prompt(taskNote(), { now: Date.now() + HOUR }).line, /q1 waiting on the release\./);
    assert.match(w.prompt(taskNote(), { now: Date.now() + 3 * HOUR }).line, /q1 waiting on the release, OVERDUE 3 h/);
    w.env.CLAUDE_PLUGIN_OPTION_QUEUEWAITHOURS = '5';
    assert.doesNotMatch(w.prompt(taskNote(), { now: Date.now() + 3 * HOUR }).line, /OVERDUE/);
  });
});

describe('commands', () => {
  test('split makes one open item per request', () => {
    const w = world();
    w.prompt('Fix A and build B');
    assert.match(must(w.cli('split', 'q1', 'Fix A', 'Build B')), /q2 "Fix A", q3 "Build B"/);
    assert.deepEqual(states(w), ['q1 split', 'q2 new', 'q3 new']);
    assert.match(must(w.cli('list')), /^q2 \[new\].*\nq3 \[new\]/);
    assert.match(must(w.cli('done', 'q2,q3', 'both merged')), /0 open/);
    must(w.cli('take', 'q2', 'it came back'));
    assert.deepEqual(states(w), ['q1 split', 'q2 active', 'q3 done']);
  });
  test('states need their reason, and unknown ids and commands are errors', () => {
    const w = world();
    w.prompt(REQUEST);
    for (const argv of [['done', 'q1'], ['drop', 'q1'], ['take', 'q1'], ['wait', 'q1'], ['split', 'q1', 'one'], ['bogus', 'q1'], [], ['done', 'q9', 'x']]) {
      assert.equal(w.cli(...argv).ok, false, argv.join(' '));
    }
    assert.deepEqual(states(w), ['q1 new']);
  });
  test('a subagent may list the queue and nothing else', () => {
    const leaf = (c) => evaluateGitCommand(c, { isLeaf: true })?.rule;
    assert.equal(leaf('node "C:/x y/scripts/ledger.mjs" queue done q1 finished'), 'leaf-queue');
    assert.equal(leaf('node scripts/ledger.mjs queue list'), undefined);
    assert.equal(leaf('node scripts/ledger.mjs board'), undefined);
    assert.equal(evaluateGitCommand('node scripts/ledger.mjs queue done q1 finished', {}), null);
  });
});

describe('sessions', () => {
  test('a start shows own open items first and only counts those of other sessions', () => {
    const a = world('a');
    const b = world('b', a.data);
    a.prompt('Private request of a');
    b.prompt(REQUEST);
    const text = startText({ session_id: 'b', cwd: 'C:/work', source: 'compact' }, b.env);
    assert.match(text, /^Open owner requests of this session \(1\).*\n- q1 new: Fix the export/);
    assert.match(text, /1 open owner request\(s\) belong to 1 other session/);
    assert.doesNotMatch(text, /Private request/);
    const hook = runHookScript('session-start', { hook_event_name: 'SessionStart', session_id: 'b', cwd: 'C:/work', source: 'resume' }, b.env, { args: ['--part', 'ledger'] });
    assert.match(hook.json.hookSpecificOutput.additionalContext, /^Open owner requests of this session/);
    assert.match(preCompact({ session_id: 'b' }, b.env), /Open owner requests, keep each with its id: q1 \[new\] Fix the export/);
    assert.doesNotMatch(preCompact({ session_id: 'b', agent_id: 'x' }, b.env), /Open owner requests/);
  });
  test('an item of a session that may be live is not claimed without saying how it ended', () => {
    const a = world('a');
    const b = world('b', a.data);
    a.prompt(REQUEST);
    assert.match(b.cli('claim', 'a/q1').error, /may be live/);
    assert.deepEqual(states(a), ['q1 new']);
    must(b.cli('claim', 'a/q1', '--ended', 'the owner closed it'));
    assert.deepEqual(states(a), ['q1 moved']);
    assert.equal(b.items()[0].text, REQUEST);
  });
  test('two sessions and parallel hooks of one session lose no item', async () => {
    const a = world('a');
    world('b', a.data);
    const send = (session, n) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(REPO_ROOT, 'scripts/hooks/prompt-reminder.mjs')], { env: { ...process.env, ...a.env, CLAUDE_CODE_SESSION_ID: session }, stdio: ['pipe', 'ignore', 'inherit'] });
      child.on('error', reject).on('close', resolve);
      child.stdin.end(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session, prompt: `Build part ${n} of ${session}` }));
    });
    await Promise.all(['a', 'b'].flatMap((s) => [1, 2, 3].map((n) => send(s, n))));
    for (const s of ['a', 'b']) {
      assert.deepEqual(readState(s, a.env).items.map((i) => i.text).sort(), [1, 2, 3].map((n) => `Build part ${n} of ${s}`));
    }
  });
});

describe('failure, privacy and limits', () => {
  test('a damaged file is set aside with one visible warning and the queue goes on', () => {
    const w = world();
    fs.mkdirSync(path.join(w.data, 'queue'));
    const file = path.join(w.data, 'queue', 's1.json');
    for (const bad of ['{"v":1,"items":', '{"v":1}', '']) {
      fs.writeFileSync(file, bad);
      const r = w.prompt(REQUEST);
      assert.match(r.warning, /damaged and restarted empty/);
      assert.match(r.line, /recorded q1/);
      assert.equal(fs.readFileSync(`${file}.damaged`, 'utf8'), bad);
      assert.equal(w.prompt(taskNote()).warning, '');
    }
  });
  test('an unusable data folder warns once and holds nothing', () => {
    const w = world(`broken-${process.pid}`);
    fs.writeFileSync(path.join(w.data, 'queue'), 'a file, not a folder');
    const hook = runHookScript('prompt-reminder', { ...w.common, hook_event_name: 'UserPromptSubmit', prompt: REQUEST }, w.env);
    assert.match(hook.json.systemMessage, /unavailable/);
    assert.match(hook.json.hookSpecificOutput.additionalContext, /Delegation default/);
    assert.equal(w.prompt(REQUEST).warning, '');
    assert.equal(w.stop(), null);
    assert.equal(w.cli('add', 'x').ok, false);
  });
  test('a lock left by a dead process does not hang the hook', () => {
    const w = world(`locked-${process.pid}`);
    const lock = path.join(w.data, 'queue', `${w.session}.json.lock`);
    fs.mkdirSync(lock, { recursive: true });
    const began = Date.now();
    assert.match(w.prompt(REQUEST).warning, /busy/);
    assert.ok(Date.now() - began < 2000);
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(lock, old, old);
    assert.match(w.prompt(REQUEST).line, /recorded q1/);
  });
  test('excerpts are short and hold no credentials', () => {
    const w = world();
    const secrets = [`ghp_${'a1B2'.repeat(9)}`, `sk-${'x9'.repeat(12)}`, 'hunter2!'];
    w.prompt(`Use OPENAI_API_KEY=${secrets[1]} and ${secrets[0]} with "password": "${secrets[2]}" for https://me:pw12@host/x ${'words '.repeat(200)}`);
    const stored = fs.readFileSync(path.join(w.data, 'queue', 's1.json'), 'utf8');
    for (const s of [...secrets, 'pw12']) assert.ok(!stored.includes(s), s);
    assert.ok(w.items()[0].text.length <= 160);
    must(w.cli('done', 'q1', `deployed with token=${secrets[2]}`));
    assert.doesNotMatch(w.items()[0].note, /hunter2/);
    assert.equal(redact('commit 3f1c9a7e5b2d4f6a8c0e1b3d5f7a9c1e3b5d7f90'), 'commit 3f1c9a7e5b2d4f6a8c0e1b3d5f7a9c1e3b5d7f90');
  });
  test('old closed items are pruned, open ones never', () => {
    const w = world();
    w.prompt('Build one');
    w.prompt('Build two');
    must(w.cli('done', 'q1', 'merged'));
    w.prompt(taskNote(), { now: Date.now() + 8 * 24 * HOUR });
    assert.deepEqual(states(w), ['q2 new']);
  });
  test('switched off it records nothing and holds nothing', () => {
    for (const off of [{ CLAUDE_PLUGIN_OPTION_REQUESTQUEUE: 'false' }, { DOCTRINE_REQUEST_QUEUE: 'off' }]) {
      const w = world('s1', null, off);
      assert.deepEqual(w.prompt(REQUEST), { line: '', warning: '' });
      assert.equal(w.stop(), null);
      assert.equal(startText(w.common, w.env), '');
      assert.equal(w.cli('list').ok, false);
      assert.ok(!fs.existsSync(path.join(w.data, 'queue')));
    }
  });
  test('the hooks work as processes, and leave subagents alone', () => {
    const w = world();
    const input = { ...w.common, prompt: REQUEST, hook_event_name: 'UserPromptSubmit' };
    assert.equal(runHookScript('prompt-reminder', { ...input, agent_id: 'a1' }, w.env).stdout, '');
    assert.match(runHookScript('prompt-reminder', input, w.env).json.hookSpecificOutput.additionalContext, /Owner queue: recorded q1/);
    const stop = { ...w.common, hook_event_name: 'Stop', stop_hook_active: false };
    assert.equal(runHookScript('request-queue', { ...stop, agent_id: 'a1' }, w.env).stdout, '');
    assert.equal(runHookScript('request-queue', stop, w.env).json.decision, 'block');
  });
  test('a hook stays fast with a full queue and 8 MB of new transcript', () => {
    const w = world();
    for (let i = 0; i < 100; i++) w.prompt(`Build number ${i} of the long list of things to do`);
    w.write(...Array.from({ length: 80 }, () => log.result('x'.repeat(100000))));
    const times = [1, 2, 3, 4, 5].map(() => {
      const began = performance.now();
      w.prompt(taskNote());
      return performance.now() - began;
    }).sort((a, b) => a - b);
    // Generous for shared runners; the measured figure is in hooks/request-queue.md.
    assert.ok(times[2] < 100, `median ${times[2]} ms`);
  });
});
