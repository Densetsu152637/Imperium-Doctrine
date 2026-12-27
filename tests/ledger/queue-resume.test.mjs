// A restart goes on under a new session id. Fixtures shaped like the host's transcript of such a fork: the old records
// are copied with their message ids and times but under the new id, after a record naming where the session came from.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { makeTmp, rmTmp } from '../hooks/helpers.mjs';
import { onPrompt, onStop, startText } from '../../scripts/ledger/queue/intake.mjs';
import { queueCommand } from '../../scripts/ledger/queue/commands.mjs';
import { readState } from '../../scripts/ledger/queue/state.mjs';
import { log, REQUEST } from './queue-fixtures.mjs';

const GONE = 2 ** 30; // no process has this id
const tmps = [];
after(() => tmps.forEach(rmTmp));

function machine() {
  const data = makeTmp('doctrine-resume-');
  tmps.push(data);
  const config = path.join(data, 'config');
  fs.mkdirSync(path.join(config, 'sessions'), { recursive: true });
  const register = (session, pid) => fs.writeFileSync(path.join(config, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: session, kind: 'interactive' }));
  const open = (session, app = 'local_app') => {
    const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: session, CLAUDE_CODE_HOST_SESSION_ID: app, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_SESSION_ATTENDED: '1' };
    const transcript = path.join(data, `${session}.jsonl`);
    const common = { session_id: session, transcript_path: transcript, cwd: 'C:/work' };
    return {
      env, common,
      write: (...records) => fs.appendFileSync(transcript, records.map((r) => `${JSON.stringify(r)}\n`).join('')),
      prompt: (prompt) => onPrompt({ ...common, hook_event_name: 'UserPromptSubmit', prompt }, env),
      stop: () => onStop({ ...common, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.' }, env),
      items: () => readState(session, env)?.items ?? [],
    };
  };
  return { data, register, open };
}

const owner = (uuid, text, at = Date.now()) => ({ ...log.owner(text, at), uuid });
const derived = (session, parent) => ({
  type: 'derived-from', v: 1, sessionId: session,
  sessions: [{ type: 'claude_code_session', id: parent, via: 'fork' }, { type: 'claude_code_session', id: parent, via: 'launch', started: session }],
});

/** Session "old": one request closed, one open, one said twice, one that no hook saw. Then "new" forks from it. */
function restarted({ alive = false, messageIds = true, app = 'local_app', ago = 4000, after = [] } = {}) {
  const m = machine();
  const old = m.open('old');
  const t = Date.now() - ago;
  const said = [owner('u1', REQUEST, t), owner('u2', 'Write the release notes for the export', t + 1), owner('u3', 'Run the checks once more', t + 2)];
  old.write(said[0]);
  old.prompt(REQUEST);
  old.write(said[1]);
  old.prompt('Write the release notes for the export');
  old.write(said[2]);
  old.prompt('Run the checks once more');
  old.stop();
  const file = path.join(m.data, 'queue', 'old.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  Object.assign(state.items[0], { state: 'done', note: 'fixed' });
  Object.assign(state.items[1], { state: 'waiting', on: 'owner' });
  if (!messageIds) for (const i of state.items) { delete i.mid; delete i.sent; }
  state.seen = t + 2; // the last hook of the old session
  state.read = t + 2; // which read its transcript to the end
  if (!messageIds) delete state.read; // a queue written by an older version
  for (const i of state.items) { i.created = i.sent ?? t; i.at = i.created; }
  fs.writeFileSync(file, JSON.stringify(state));
  const fork = m.open('new', app);
  m.register('new', process.pid);
  m.register('old', alive ? process.ppid : GONE);
  const missed = owner('u4', 'Also update the changelog entry', t + 3);
  fork.write({ type: 'custom-title', sessionId: 'new' }, derived('new', 'old'), ...[...said, missed, ...after].map((r) => ({ ...r, sessionId: 'new' })));
  return { m, old, fork, t };
}
const texts = (s) => s.items().map((i) => i.text);
const states = (s) => s.items().map((i) => `${i.id} ${i.state}`);

describe('a restarted session', () => {
  for (const messageIds of [true, false]) {
    test(`copied messages are not new again, the missed one is caught up (${messageIds ? 'by message id' : 'older queue: by time and text'})`, () => {
      const { old, fork } = restarted({ messageIds });
      const { line } = fork.prompt('Go on with it');
      assert.match(line, /caught up from the transcript: q1, which a hook missed/);
      assert.deepEqual(texts(fork).sort(), ['Also update the changelog entry', 'Go on with it', 'Run the checks once more', 'Write the release notes for the export']);
      assert.match(line, /carried over from the ended session this one continues: q\d, q\d\./);
      const carried = fork.items().filter((i) => i.from);
      assert.deepEqual(carried.map((i) => [i.from, i.state, i.on]), [['old/q2', 'waiting', 'owner'], ['old/q3', 'new', undefined]]);
      assert.deepEqual(states(old), ['q1 done', 'q2 moved', 'q3 moved']);
      fork.stop();
      assert.equal(fork.items().length, 4);
    });
  }

  // Over 1 MiB of a turn that went on after the missed message, as a long tool loop writes it.
  const turn = Array.from({ length: 40 }, () => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(40000) }] } }));
  for (const [name, options] of [['ten minutes', { ago: 600000 }], ['an hour', { ago: 3600000 }], ['before a long turn', { after: turn }]]) {
    test(`a message missed ${name} before the restart is still caught up`, () => {
      const { fork } = restarted(options);
      const { line } = fork.prompt('Go on with it');
      assert.match(line, /caught up from the transcript: q1, which a hook missed/);
      assert.equal(texts(fork).filter((x) => x === 'Also update the changelog entry').length, 1);
      assert.equal(fork.items().filter((i) => !i.from).length, 2);
    });
  }

  test('a side fork takes no older message from the copy: the original goes on', () => {
    const { fork } = restarted({ app: 'local_side', ago: 3600000 });
    fork.prompt('Go on with it');
    assert.deepEqual(texts(fork), ['Go on with it']);
  });

  test('a terminal side fork takes no older message while the original runs', () => {
    const { fork } = restarted({ app: '', alive: true, ago: 1800000 });
    fork.prompt('Go on with it');
    assert.deepEqual(texts(fork), ['Go on with it']);
  });

  /** A hook whose time limit ends the transcript read before its first line. */
  const cutShort = (t, hook) => {
    let clock = 0;
    const stub = t.mock.method(performance, 'now', () => (clock += 1000));
    try { return hook(); } finally { stub.mock.restore(); }
  };

  test('a message survives a second restart before the first one caught up', (t) => {
    const { m, fork } = restarted({ ago: 20 * 60000 });
    cutShort(t, () => fork.prompt('Go on with it'));
    const next = m.open('third');
    m.register('third', process.pid);
    m.register('new', GONE);
    next.write(derived('third', 'new'), ...fs.readFileSync(fork.common.transcript_path, 'utf8').trim().split('\n')
      .map((line) => ({ ...JSON.parse(line), sessionId: 'third' })).filter((r) => r.type === 'user'));
    next.prompt('And then?');
    assert.equal(texts(next).filter((x) => x === 'Also update the changelog entry').length, 1);
  });

  test('a message is not lost when the last hook of the old session was cut short', (t) => {
    const { old, fork, t: sent } = restarted({ ago: 20 * 60000 });
    old.write(owner('u1', REQUEST, sent));
    cutShort(t, () => old.stop());
    fork.prompt('Go on with it');
    assert.equal(texts(fork).filter((x) => x === 'Also update the changelog entry').length, 1);
  });

  test('a request closed and since pruned does not come back after more than a week', () => {
    const { m, fork } = restarted({ ago: 8 * 86400000 });
    const file = path.join(m.data, 'queue', 'old.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    state.items = state.items.filter((i) => i.state !== 'done');
    fs.writeFileSync(file, JSON.stringify(state));
    fork.prompt('Go on with it');
    assert.equal(texts(fork).includes(REQUEST), false);
    assert.equal(texts(fork).includes('Also update the changelog entry'), true);
  });

  test('a live session keeps every item, and the hint to claim stays', () => {
    const { old, fork } = restarted({ alive: true });
    const { line } = fork.prompt('Go on with it');
    assert.doesNotMatch(line, /carried over/);
    assert.deepEqual(states(old), ['q1 done', 'q2 waiting', 'q3 new']);
    assert.match(startText({ ...fork.common, source: 'resume' }, fork.env), /old\/q3 new/);
    assert.deepEqual(texts(fork), ['Also update the changelog entry', 'Go on with it']);
  });

  for (const [name, app] of [['a side fork, which is another app session,', 'local_side'], ['a host that names no app session', '']]) {
    test(`${name} takes nothing, though the parent does not run`, () => {
      const { old, fork } = restarted({ app });
      const { line } = fork.prompt('Go on with it');
      fork.prompt('And then?');
      assert.doesNotMatch(line, /carried over/);
      assert.match(line, /still open in the earlier session old/);
      assert.deepEqual(states(old), ['q1 done', 'q2 waiting', 'q3 new']);
    });
  }

  // A directory in the way of the new queue's temporary file, then a held lock on the old one: each stops one write.
  for (const [write, block] of [
    ['the new queue', (q) => fs.mkdirSync(path.join(q, `new.json.${process.pid}.tmp`))],
    ['the old queue', (q) => fs.writeFileSync(path.join(q, 'old.json.lock'), String(process.pid))],
  ]) {
    test(`a move cut short at ${write} loses nothing and doubles nothing`, () => {
      const { m, old, fork } = restarted();
      const queue = path.join(m.data, 'queue');
      block(queue);
      fork.prompt('Go on with it');
      assert.deepEqual(states(old), ['q1 done', 'q2 waiting', 'q3 new']);
      assert.deepEqual(fork.items().filter((i) => i.from), []);
      for (const name of fs.readdirSync(queue)) if (/\.(tmp|lock)$/.test(name)) fs.rmSync(path.join(queue, name), { recursive: true });
      fork.prompt('And then?');
      assert.deepEqual(states(old), ['q1 done', 'q2 moved', 'q3 moved']);
      assert.deepEqual(fork.items().filter((i) => i.from).map((i) => i.from), ['old/q2', 'old/q3']);
    });
  }

  test('a claim whose own queue cannot be saved leaves the item where it was', () => {
    const { m, old, fork } = restarted({ app: 'local_side' });
    fork.prompt('Go on with it');
    const block = path.join(m.data, 'queue', `new.json.${process.pid}.tmp`);
    const claim = () => queueCommand(['claim', 'old/q3', '--ended', 'its window is closed'], { env: fork.env });
    fs.mkdirSync(block);
    assert.equal(claim().ok, false);
    assert.equal(states(old)[2], 'q3 new');
    fs.rmSync(block, { recursive: true });
    assert.equal(claim().ok, true);
    assert.equal(states(old)[2], 'q3 moved');
  });

  test('a claim whose source cannot be written adds nothing to the claiming queue', () => {
    const { m, old, fork } = restarted({ app: 'local_side' });
    fork.prompt('Go on with it');
    const before = texts(fork);
    const lock = path.join(m.data, 'queue', 'old.json.lock');
    const claim = () => queueCommand(['claim', 'old/q3', '--ended', 'its window is closed'], { env: fork.env });
    fs.writeFileSync(lock, String(process.pid));
    assert.match(claim().error, /busy/);
    assert.deepEqual(texts(fork), before);
    assert.equal(states(old)[2], 'q3 new');
    fs.rmSync(lock);
    assert.equal(claim().ok, true);
    assert.equal(fork.items().filter((i) => i.from === 'old/q3').length, 1);
    assert.equal(states(old)[2], 'q3 moved');
  });

  test('a carried question is not closed by a reply to something else', () => {
    const m = machine();
    const old = m.open('old');
    const question = owner('u1', 'Which port does the export use?');
    old.write(question);
    old.prompt('Which port does the export use?');
    const fork = m.open('new');
    m.register('new', process.pid);
    m.register('old', GONE);
    fork.write(derived('new', 'old'), { ...question, sessionId: 'new' });
    fork.prompt('thanks');
    fork.write({ ...owner('u2', 'thanks'), sessionId: 'new' });
    onStop({ ...fork.common, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'You are welcome, glad that I could help with that.' }, fork.env);
    assert.equal(fork.items().find((i) => i.from === 'old/q1').state, 'new');
  });

  test('without the register of running sessions nothing is taken', () => {
    const { m, old, fork } = restarted();
    rmTmp(path.join(m.data, 'config'));
    fork.prompt('Go on with it');
    assert.deepEqual(states(old), ['q1 done', 'q2 waiting', 'q3 new']);
  });

  test('the start of the fork already carries the open items over', () => {
    const { old, fork } = restarted();
    const text = startText({ ...fork.common, source: 'fork' }, fork.env);
    assert.match(text, /^Open owner requests of this session \(2\)/);
    assert.doesNotMatch(text, /claim <session>/);
    assert.deepEqual(states(old), ['q1 done', 'q2 moved', 'q3 moved']);
  });

  test('a prompt the transcript already holds is recorded, not reported as missed', () => {
    const { fork } = restarted();
    fork.write({ ...owner('u8', 'Go on with it'), sessionId: 'new' });
    const { line } = fork.prompt('Go on with it');
    assert.match(line, /recorded q2\. caught up from the transcript: q1, which a hook missed/);
  });

  test('the same words said again after the restart are a new request', () => {
    const { fork } = restarted();
    fork.prompt('Go on with it');
    fork.write({ ...owner('u9', REQUEST), sessionId: 'new' });
    fork.prompt(REQUEST);
    assert.equal(texts(fork).filter((x) => x === REQUEST).length, 1);
  });
});
