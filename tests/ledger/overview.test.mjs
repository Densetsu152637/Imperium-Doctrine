// The status overview: what starts it, and that it names or counts every open item from the real lists.
import '../sandbox-home.mjs'; // first: no test writes into the real home
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../../scripts/hooks/prompt-reminder.mjs';
import { handle as codex } from '../../scripts/hooks/request-queue.mjs';
import { run } from '../../scripts/ledger.mjs';
import { overview, statusAnswer } from '../../scripts/ledger/overview.mjs';
import { shouldCapture } from '../../scripts/context/core.mjs';
import { trimResponse } from '../../scripts/hooks/output-trim.mjs';
import { onStop } from '../../scripts/ledger/queue/intake.mjs';
import { readState } from '../../scripts/ledger/queue/state.mjs';
import { isStatusAsk } from '../../scripts/ledger/queue/text.mjs';
import { withStore } from '../../scripts/plan/state.mjs';
import { activeClaims, takeClaim, openClaims, touchClaim } from '../../scripts/plan/claims.mjs';
import { reserve, withWriterRegistry } from '../../scripts/hooks/lib/writer-registry.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const made = [];
after(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const world = () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'overview-'));
  made.push(data);
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_PLUGIN_ROOT: root, CLAUDE_CODE_SESSION_ID: 's1', IMPERIUM_PLAN_STATE_DIR: path.join(data, 'plans') };
  const say = (prompt, more = {}) => handle({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt, ...more }, env)?.hookSpecificOutput.additionalContext ?? '';
  const queue = (...args) => assert.ok(run(['queue', ...args], { env }).ok);
  const ledger = (...args) => assert.ok(run(args, { env }).ok, args.join(' '));
  return { env, data, say, queue, ledger };
};

describe('what asks for the overview', () => {
  for (const text of ['status', 'Status?', 'status please', 'status update', 'overview', 'show me the status', 'where are we?', '/doctrine:status', 'Status:', 'status pls', "what's the status?", 'what is the status', 'whats the status', 'what’s the status']) {
    test(`yes: ${text}`, () => assert.ok(isStatusAsk(text)));
  }
  for (const text of ['what is the status of the export?', 'add a status column', 'status of the build', 'fix the status bar', 'the status', 'status: it is broken', '/status now', '']) {
    test(`${text === 'the status' ? 'yes' : 'no'}: ${text || '(empty)'}`, () => assert.equal(isStatusAsk(text), text === 'the status'));
  }
  test('nothing is added for other prompts, agent messages or print runs', () => {
    const w = world();
    assert.doesNotMatch(w.say('check the status of the export'), /asked for the status/);
    assert.equal(statusAnswer({ session_id: 's1', prompt: '<agent-message from="a1">\nstatus\n</agent-message>' }, w.env), '');
    assert.equal(statusAnswer({ session_id: 's1', prompt: 'status' }, { ...w.env, CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), '');
  });
  test('the word is no request of its own and wakes nothing', () => {
    const w = world();
    w.say('Fix the export dialog');
    w.queue('wait', 'q1', 'owner', 'which format?');
    assert.match(w.say('status'), /asked for the status/);
    w.say('/doctrine:status');
    const { items } = readState('s1', w.env);
    assert.equal(items.length, 1);
    assert.equal(items[0].due, undefined);
  });
  test('a status word below pasted text is not answered, so it is recorded', () => {
    const w = world();
    w.say('Fix the export dialog');
    w.queue('wait', 'q1', 'owner', 'which format?');
    assert.doesNotMatch(w.say('<pasted_content file="log.txt">\nTypeError: x is undefined\n</pasted_content>\nstatus?'), /asked for the status/);
    const { items } = readState('s1', w.env);
    assert.equal(items.length, 2);
    assert.ok(items[0].due);
  });
  test('a status word beside an agent message is not answered, so it is recorded', () => {
    const w = world();
    assert.doesNotMatch(w.say('<agent-message from="a1">\ndone\n</agent-message>\nstatus'), /asked for the status/);
    assert.equal(readState('s1', w.env).items.length, 1);
    // The transcript names the same word as the owner's: the end of the turn keeps the recorded item.
    const transcript = path.join(w.data, 'transcript.jsonl');
    fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'status' }, timestamp: new Date().toISOString(), sessionId: 's1' })}\n`);
    onStop({ hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript, stop_hook_active: false, last_assistant_message: 'No change.' }, w.env);
    assert.equal(readState('s1', w.env).items.length, 1);
  });
  test('the full-list command of another host reads that host records, from a clean shell', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'overview-home-'));
    made.push(home);
    // Only what a tool shell has: no data folder, host or plugin variables.
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, IMPERIUM_PLAN_STATE_DIR: path.join(home, 'plans') };
    // Child processes throughout: the home folder of this process is the real one.
    const node = (args, extra = {}) => spawnSync(process.execPath, args, { env: { ...env, ...extra.env }, input: extra.input, encoding: 'utf8' });
    const launch = `import { runRequestQueue } from ${JSON.stringify(pathToFileURL(path.join(root, 'scripts', 'hooks', 'request-queue.mjs')).href)}; await runRequestQueue('codex');`;
    const say = (prompt) => {
      const got = node(['--input-type=module', '-e', launch], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt }) });
      return JSON.parse(got.stdout).hookSpecificOutput.additionalContext;
    };
    say('Fix the export dialog');
    const [, script, rest] = /run: node "([^"]+)" (status .+)/.exec(say('status'));
    const got = node([script, ...rest.split(' ')]);
    assert.equal(got.status, 0, got.stderr);
    assert.match(got.stdout, /Fix the export dialog/);
  });
  test('asking does not stop work under way', () => {
    const w = world();
    assert.match(w.say('status'), /Run nothing to build this answer; then carry on with any work already under way\./);
    const command = fs.readFileSync(path.join(root, 'commands', 'status.md'), 'utf8');
    assert.match(command, /then carry on with any work already under way\./);
    // Only the owner starts the command: the model is not offered it.
    assert.match(command, /^---\r?\n[^]*?\ndisable-model-invocation: true\r?\n[^]*?---/);
    for (const said of [command, w.say('status')]) assert.match(said, /[Kk]eep every line(?: of the overview)?, but say internal ids or codes in plain words/);
  });
  test('the Codex entry answers too', () => {
    const w = world();
    const out = codex({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'status' }, w.env, 'codex');
    assert.match(out.hookSpecificOutput.additionalContext, /Waiting for you/);
  });
});

describe('what the overview holds', () => {
  test('every list, in plain words, each line with one next step and an age', async () => {
    const w = world();
    w.say('Fix the export dialog');
    w.say('Add a dark theme');
    w.say('Rename the settings page');
    w.say('Which colour do you want');
    w.say('Write the release notes');
    w.queue('done', 'q1', 'merged and seen');
    w.queue('take', 'q2', 'pick the colours');
    w.queue('wait', 'q3', 'owner', 'which name?');
    w.queue('wait', 'q4', 'agent-7');
    const state = readState('s1', w.env);
    // The done item was closed after the last message, so it counts as done since then.
    state.items[0].at = Date.now() + 1000;
    fs.writeFileSync(path.join(w.data, 'queue', 's1.json'), JSON.stringify(state));
    w.ledger('add', 'a', 'repo=app', 'title=Ship the installer', 'state=ci', 'pr=https://example.invalid/pull/3');
    w.ledger('add', 'b', 'repo=app', 'title=Sign the binary', 'state=blocked', 'blockers=certificate');
    w.ledger('add', 'c', 'repo=app', 'title=Choose a licence', 'owner=user');
    w.ledger('add', 'd', 'repo=app', 'title=Publish the download', 'state=blocked', 'blockers=b');
    withStore(w.env, 'a'.repeat(32), (db) => {
      openClaims(db, [], {}, new Date());
      const taken = takeClaim(db, { node: 'N-1', worktree: '/w', name: 'node/n-1', who: { holder: 'root', host: 'claude', session: 's2' }, now: new Date() });
      takeClaim(db, { node: 'N-2', worktree: '/x', name: 'node/n-2', who: { holder: 'root', host: 'claude', session: 's2' }, now: new Date() });
      touchClaim(db, activeClaims(db).find((c) => c.node === 'N-2'), new Date(), { announcedPr: 'https://example.invalid/pull/9' });
      return taken;
    }, { create: true });
    await withWriterRegistry(w.env, (db) => reserve(db, { parent: 's1', profile: 'implementer', repo: '/r/app', call: 't1', cap: 5, now: Date.now() }));
    const text = overview('s1', w.env);
    const section = (title) => text.slice(text.indexOf(title)).split('\n\n')[0];
    assert.match(section('Done since'), /Fix the export dialog: merged and seen/);
    for (const want of [/dark theme/, /Which colour.*waiting for agent-7/, /Ship the installer \[app\]: waiting for automated checks, pull request https:\S+ as last recorded/, /Roadmap task N-1/, /Background worker \(implementer\) in app/]) {
      assert.match(section('Running'), want);
    }
    assert.match(section('Stuck'), /Sign the binary.*waiting for certificate/);
    assert.match(section('Stuck'), /Publish the download.*waiting for Sign the binary/);
    assert.match(section('Running'), /task N-2: pull request https:\S+\/pull\/9 as last recorded.*Next: wait for its checks and merge/);
    assert.match(section('Waiting for you'), /settings page.*answer: which name\?/);
    assert.match(section('Waiting for you'), /Choose a licence/);
    assert.match(section('Not started'), /release notes/);
    for (const item of text.split('\n').filter((l) => l.startsWith('- '))) assert.match(item, /\((?:just now|\d+ (?:min|h|days) ago)\)\. Next: \S/);
  });
  test('long lists are counted, other sessions counted, a bad source named, old entries dated', () => {
    const w = world();
    for (let i = 0; i < 9; i++) w.ledger('add', `n${i}`, 'repo=app', `title=Task ${i}`, 'state=running');
    handle({ hook_event_name: 'UserPromptSubmit', session_id: 's2', prompt: 'Build the other thing' }, w.env);
    fs.mkdirSync(path.join(w.data, 'plans'), { recursive: true });
    fs.writeFileSync(path.join(w.data, 'plans', `${'b'.repeat(32)}.sqlite`), 'not a database');
    const later = overview('s1', w.env, Date.now() + 3 * 86400000);
    assert.match(later, /Stuck: 9\n(- .*no update since \(3 days ago\).*\n){6}- and 3 more not shown/);
    assert.match(later, /1 open request\(s\) of yours belong to 1 other session/);
    assert.match(later, /Could not read the roadmap task reservations/);
  });
  test('each section shows the newest first, and --all shows every row', () => {
    const w = world();
    const day = 86400000;
    const now = Date.now();
    const at = (n) => ({ env: w.env, now: new Date(now - (10 - n) * 3600000) });
    for (let n = 0; n < 9; n++) {
      assert.ok(run(['add', `u${n}`, 'repo=app', `title=Owner decision ${n}`, 'owner=user'], at(n)).ok);
      assert.ok(run(['add', `c${n}`, 'repo=app', `title=Closed task ${n}`], at(0)).ok);
      assert.ok(run(['close', `c${n}`, 'done', 'seen'], at(n)).ok);
    }
    const short = overview('s1', w.env, now + day / 48);
    for (const n of [8, 3]) assert.match(short, new RegExp(`Owner decision ${n}[^]*`));
    assert.doesNotMatch(short, /(Owner decision|Closed task) [012]\b/);
    assert.ok(short.indexOf('Closed task 8') < short.indexOf('Closed task 3'));
    assert.match(short, /- and 3 more not shown/);
    const full = run(['status', '--all'], { env: w.env }).value;
    for (let n = 0; n < 9; n++) for (const what of ['Owner decision', 'Closed task']) assert.match(full, new RegExp(`${what} ${n}\\b`));
    assert.doesNotMatch(full, /more not shown/);
    assert.match(w.say('status'), /ledger\.mjs" status --all --session s1/);
  });
  test('a work ledger that cannot be read is named', () => {
    const w = world();
    fs.mkdirSync(path.join(w.data, 'ledger', 'events.jsonl'), { recursive: true });
    assert.match(overview('s1', w.env), /Could not read the work ledger/);
  });
  test('an empty world still answers, and the ledger command prints the same', () => {
    const w = world();
    const got = run(['status'], { env: w.env });
    assert.ok(got.ok);
    for (const title of ['Done since', 'Running: nothing', 'Stuck: nothing', 'Waiting for you: nothing']) assert.match(got.value, new RegExp(title));
    assert.equal(fs.existsSync(path.join(w.data, 'writer-registry.sqlite')), false);
  });
});

describe('what reaches the reader', () => {
  const PR = 'https://github.com/Densetsu152637/Imperium-Doctrine/pull/1234';

  test('a long full list comes in pages the output trimmer leaves whole, and every row is on one', () => {
    const w = world();
    for (let i = 0; i < 90; i++) w.ledger('add', `p${i}`, 'repo=app', `title=Task number ${i} ${'ä'.repeat(60)}`, 'state=running');
    const whole = overview('s1', w.env, Date.now(), { all: true });
    assert.ok(whole.length > 12000);
    const seen = [];
    let argv = ['status', '--all', '--session', 's1'];
    for (let n = 1; argv; n++) {
      assert.ok(n < 30);
      const got = run(argv, { env: w.env });
      assert.ok(got.ok);
      assert.equal(trimResponse({ tool_name: 'Bash', session_id: 's1', tool_use_id: `t${n}` }, { stdout: got.value, stderr: '' }, w.env), null);
      assert.equal(shouldCapture(got.value, w.env), false);
      seen.push(...got.value.split('\n'));
      const next = got.value.match(/Next page: node "[^"]+" (.+)$/);
      argv = next ? next[1].split(' ') : null;
      if (!argv) assert.match(got.value, new RegExp(`Page ${n} of ${n}, the last\\.$`));
    }
    for (let i = 0; i < 90; i++) assert.equal(seen.filter((l) => l.startsWith(`- Task number ${i} `)).length, 1, `row ${i}`);
    assert.equal(run(['status', '--all', '--page', '99'], { env: w.env }).ok, false);
    assert.equal(run(['board', '--page', '2'], { env: w.env }).ok, false);
    assert.match(w.say('status'), /names a next page, run that command too/);
  });

  const tick = () => new Promise((done) => setTimeout(done, 5));
  /** Run the command a text names, page by page, and return all its lines. */
  const follow = (w, text, from) => {
    let argv = text.match(from)[1].split(' ');
    const seen = [];
    while (argv) {
      const got = run(argv, { env: w.env });
      assert.ok(got.ok, got.error);
      seen.push(...got.value.split('\n'));
      const next = got.value.match(/Next page: node "[^"]+" (.+)$/);
      argv = next ? next[1].split(' ') : null;
    }
    return seen.join('\n');
  };
  const finished = async (w, count) => {
    await tick();
    for (let i = 0; i < count; i++) {
      w.ledger('add', `f${i}`, 'repo=app', `title=Finished job ${i} ${'x'.repeat(70)}`, 'state=running');
      w.ledger('close', `f${i}`, 'done', 'seen');
    }
    await tick();
  };
  const rows = (text) => [...new Set([...text.matchAll(/^- Finished job (\d+) /gm)].map((m) => m[1]))].length;

  test('asking for the full list does not move the start of "done since" past the rows it is asked for', async () => {
    const w = world();
    w.say('Fix the export dialog');
    w.queue('done', 'q1', 'fixed');
    await finished(w, 90);
    const told = w.say('status');
    assert.match(told, /Done since your last message \([^)]*\): 91\n/);
    await tick();
    w.say('yes, the full list please'); // a new request, newer than everything finished
    const full = follow(w, told, /run: node "[^"]+" (.+)/);
    assert.match(full, /Done since your last message \([^)]*\): 91\n/);
    assert.equal(rows(full), 90);
    assert.match(full, /- Fix the export dialog: fixed/);
    assert.match(full, /Page (\d+) of \1, the last\./);
  });
  test('the status command names a full-list command with the same start, also with no message on record', async () => {
    const w = world();
    await finished(w, 8);
    const short = run(['status', '--session', 's1'], { env: w.env }).value;
    assert.match(short, /not on record, showing the last 24 hours\): 8\n/);
    await tick();
    w.say('full list');
    const full = follow(w, short, /Command for the full list: node "[^"]+" (.+)/);
    assert.match(full, /not on record, showing the last 24 hours\): 8\n/);
    assert.equal(rows(full), 8);
    assert.doesNotMatch(run(['status', '--all'], { env: w.env }).value, /Command for the full list/);
    assert.equal(run(['status', '--since', 'yesterday'], { env: w.env }).ok, false);
  });

  test('the link and the blocker are printed whole', () => {
    const w = world();
    w.ledger('add', 'DCT-1', 'repo=app', 'title=Sign the installer for every platform we ship', 'state=running');
    w.ledger('add', 'DCT-2', 'repo=app', 'title=Publish', 'state=ci', `pr=${PR}`);
    w.ledger('add', 'DCT-3', 'repo=app', 'title=Announce', 'state=blocked', `pr=${PR}`, 'blockers=DCT-1');
    const text = overview('s1', w.env);
    assert.ok(text.includes(`Publish [app]: waiting for automated checks, pull request ${PR} as last recorded (`));
    assert.ok(text.includes(`Announce [app]: blocked, waiting for Sign the installer for every platform we ship, pull request ${PR} as last recorded (`));
  });

  test('a closed blocker is said to be finished', () => {
    const w = world();
    w.ledger('add', 'DCT-1', 'repo=app', 'title=Sign the installer', 'state=running');
    w.ledger('add', 'DCT-4', 'repo=app', 'title=Announce', 'state=blocked', 'blockers=DCT-1');
    w.ledger('close', 'DCT-1', 'done', 'signed');
    assert.match(overview('s1', w.env), /Announce \[app\]: blocked, waiting for Sign the installer \(finished\) \([^)]*\)\. Next: resume it/);
  });

  test('a thank-you is not finished work and does not move the start of the list', () => {
    const w = world();
    w.say('Fix the export dialog');
    w.queue('done', 'q1', 'fixed in the last change');
    w.say('great');
    onStop({ hook_event_name: 'Stop', session_id: 's1', stop_hook_active: false, last_assistant_message: 'Glad it helps.' }, w.env);
    const text = overview('s1', w.env);
    assert.match(text, /Fix the export dialog: fixed in the last change/);
    assert.doesNotMatch(text, /great|courtesy/);
  });

  test('work finished in the same millisecond as the message is listed, here and in the full list', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const w = world();
    w.say('Fix the export dialog');
    w.queue('done', 'q1', 'fixed at once');
    w.ledger('add', 'f1', 'repo=app', 'title=Finished at once', 'state=running');
    w.ledger('close', 'f1', 'done', 'seen');
    const told = w.say('status');
    const full = run(told.match(/run: node "[^"]+" (.+)\n/)[1].split(' '), { env: w.env });
    assert.ok(full.ok, full.error);
    for (const text of [told, full.value]) {
      assert.match(text, /Done since your last message \([^)]*\): 2\n/);
      assert.match(text, /Fix the export dialog: fixed at once/);
      assert.match(text, /Finished at once/);
    }
  });
});
