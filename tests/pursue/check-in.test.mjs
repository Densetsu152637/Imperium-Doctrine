import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../../scripts/pursue-checkin.mjs';
import { makeTmp, replay, rmTmp } from './helpers.mjs';

const NOW = Date.UTC(2026, 11, 20, 12);
const MINUTE = 60_000;
const SESSION = 'root-session';
const RAW = 'planted raw source text';

function setup(t) {
  const data = makeTmp();
  t.after(() => rmTmp(data));
  const invoke = (command, options = [], dependencies = {}) => main(
    [command, '--session', SESSION, '--data-dir', data, ...options], {}, { clock: () => NOW, ...dependencies },
  );
  const key = createHash('sha256').update(SESSION).digest('hex');
  const snapshotFile = path.join(data, 'pursue', 'check-ins', key, 'state.json');
  return { data, invoke, snapshotFile };
}

function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
  return file;
}

const json = (file, value) => write(file, JSON.stringify(value));

function transcript(project, worker, at) {
  const file = write(path.join(project, SESSION, 'subagents', 'agent-' + worker + '.jsonl'), RAW);
  fs.utimesSync(file, new Date(at), new Date(at));
}

function imperium(data, workers) {
  return json(path.join(data, 'imperium.json'), { observed_at: NOW, sessions: workers });
}

function claudeLive(data, ids, { session = SESSION, at = NOW, name = 'claude-live.json' } = {}) {
  return json(path.join(data, name), { session_id: session, observed_at: at, live_agent_ids: ids });
}

function goal(data, at, pass = true) {
  const dir = path.join(data, 'pursue', 'goals', 'planted-goal');
  const goalFile = path.join(dir, 'goal.md');
  const text = [
    '# Goal',
    RAW,
    '~~~json',
    JSON.stringify({
      schema: 'doctrine-goal/1', id: 'planted-goal', text: RAW,
      checks: [{ id: 'persisted-check', cmd: 'a command that must never run' }],
    }),
    '~~~',
  ].join('\n').replaceAll('~~~', String.fromCharCode(96).repeat(3));
  write(goalFile, text);
  json(path.join(dir, 'last-check.json'), {
    at: new Date(at).toISOString(), file: goalFile, hash: createHash('sha256').update(text).digest('hex'), done: pass,
    failing: pass ? [] : ['persisted-check'], line: RAW,
    results: [{ id: 'persisted-check', pass, reason: RAW, ms: 1, at: new Date(at).toISOString() }],
  });
  return ['--goal', 'planted-goal'];
}

function lease(root, name, owner, resource, heartbeatAt = NOW) {
  return json(path.join(root, 'v2', 'leases', name, 'lease.json'), {
    v: 2, leaseId: name, sessionId: owner, agentId: '', hardware: RAW, reason: RAW, class: 'default',
    amounts: { [resource]: 1 }, exclusive: [resource], kind: 'tool', reservedUntil: 0, shared: false,
    acquiredAt: heartbeatAt, expectedEndAt: heartbeatAt, heartbeatAt, token: RAW,
  });
}

export const CASES = [
  replay('checkin-silent', async (t) => {
    const { data, invoke, snapshotFile } = setup(t);
    const project = path.join(data, 'projects', 'chosen-project');
    transcript(project, 'claude-silent', NOW - 30 * MINUTE);
    transcript(project, 'claude-fresh', NOW - MINUTE);
    transcript(project, 'claude-completed', NOW - 52 * MINUTE);
    transcript(path.join(data, 'different-project'), 'unrelated', NOW - 90 * MINUTE);
    const input = imperium(data, [
      { session_id: 'imperium-silent', status: 'working', last_turn_at: NOW - 21 * MINUTE, pending_permission_count: 2 },
      { session_id: 'imperium-fresh', status: 'working', last_turn_at: NOW - MINUTE, pending_permission_count: 0 },
      { session_id: 'imperium-idle', status: 'idle', last_turn_at: NOW - 30 * MINUTE, title: RAW, pending_permissions: [{ message: RAW }] },
    ]);
    const live = claudeLive(data, ['claude-silent', 'claude-fresh']);
    const result = await invoke('collect', ['--claude-project', project, '--claude-live-json', live, '--imperium-json', input]);
    assert.equal(result.code, 0, result.out);
    const { out } = await invoke('report');
    const silent = out.slice(out.indexOf('Silent workers'));
    assert.match(silent, /20m threshold\): 2 observed/);
    assert.match(silent, /Claude claude-silent/);
    assert.match(silent, /Imperium imperium-silent/);
    assert.doesNotMatch(silent, /fresh|completed|imperium-idle|unrelated|candidate/);
    assert.doesNotMatch(out, /claude-completed|unrelated/);
    assert.match(out, /imperium-silent working .*pending permissions 2/);
    assert.doesNotMatch(fs.readFileSync(snapshotFile, 'utf8'), /planted raw|pending_permissions|different-project/);
  }),

  replay('checkin-unknown-claude-liveness', async (t) => {
    const { data, invoke } = setup(t);
    const project = path.join(data, 'projects', 'chosen-project');
    transcript(project, 'claude-completed', NOW - 52 * MINUTE);
    transcript(project, 'claude-fresh', NOW - MINUTE);
    const input = imperium(data, []);
    const args = ['--claude-project', project, '--imperium-json', input];
    const sources = [
      [[], 'no input'],
      [['--claude-live-json', path.join(data, 'absent-live.json')], 'missing'],
      [['--claude-live-json', claudeLive(data, ['claude-completed'], { session: 'different-session' })], 'invalid data'],
      [['--claude-live-json', claudeLive(data, ['claude-completed'], { at: NOW - 3 * MINUTE, name: 'stale-live.json' })], 'stale input'],
    ];
    for (const [flags, reason] of sources) {
      const collected = await invoke('collect', [...args, ...flags]);
      assert.equal(collected.code, 0, collected.out);
      const { out } = await invoke('report');
      assert.match(out, new RegExp('Claude live-worker list .*unknown: ' + reason));
      const silent = out.slice(out.indexOf('Silent workers'));
      assert.match(silent, /unknown: incomplete liveness data/);
      assert.match(silent, /Old Claude transcript candidates \(liveness unknown\): 1\n  Claude claude-completed/);
      assert.doesNotMatch(silent, /\d+ observed|claude-fresh/);
    }
  }),

  replay('checkin-reader-fail', async (t) => {
    const { data, invoke, snapshotFile } = setup(t);
    const bad = write(path.join(data, 'imperium.json'), RAW);
    const inbox = path.join(data, 'inbox', SESSION);
    write(path.join(inbox, 'leaf.r1.md'), JSON.stringify({ discarded: RAW }));
    const mark = write(path.join(inbox, '.last-look'), '0');
    const questions = write(path.join(data, 'pursue', 'questions.json'), RAW);
    const exported = json(path.join(data, 'github.json'), { observed_at: NOW, repo: 'example/repo', pulls: [], queued: [] });
    const result = await invoke('collect', [
      ...goal(data, NOW - 2 * MINUTE, false), '--imperium-json', bad, '--github-json', exported,
    ]);
    assert.equal(result.code, 0, result.out);
    const { out } = await invoke('report');
    assert.match(out, /Goal \(120s old\)[\s\S]*persisted-check false at/);
    assert.match(out, /Leaf reports \(0s old\)\n  leaf invalid/);
    assert.match(out, /Imperium sessions \(0s old\): unknown: invalid data/);
    assert.match(out, /GitHub runs in progress \(0s old\): unknown: no input/);
    assert.match(out, /example\/repo open pulls 0/);
    assert.equal(fs.readFileSync(questions, 'utf8'), RAW);
    assert.equal(fs.readFileSync(mark, 'utf8'), '0');
    assert.doesNotMatch(fs.readFileSync(snapshotFile, 'utf8'), /planted raw|must never run/);
  }),

  replay('checkin-stale', async (t) => {
    const { data, invoke, snapshotFile } = setup(t);
    const args = goal(data, NOW - 4 * MINUTE);
    const result = await invoke('collect', args);
    assert.equal(result.code, 0, result.out);
    const saved = fs.readFileSync(snapshotFile, 'utf8');
    fs.unlinkSync(path.join(data, 'pursue', 'goals', 'planted-goal', 'goal.md'));
    const report = await invoke('report', [], { clock: () => NOW + 3 * MINUTE });
    assert.equal(report.code, 0, report.out);
    assert.match(report.out, /snapshot 180s old \| stale/);
    assert.match(report.out, /Goal \(420s old\)\n  planted-goal done/);
    assert.match(report.out, /GitHub pull requests \(180s old\): unknown: no input/);
    assert.equal(fs.readFileSync(snapshotFile, 'utf8'), saved);
    const other = await main(['report', '--session', 'another', '--data-dir', data], {});
    assert.equal(other.code, 1);
    assert.match(other.out, /unknown: missing/);
    assert.equal((await invoke('report', ['--repo', 'example/repo'])).code, 2);
  }),

  replay('checkin-hwlock', async (t) => {
    const { data, invoke, snapshotFile } = setup(t);
    const root = path.join(data, 'hardware-lock');
    lease(root, 'name-of-other-session', SESSION, 'gpu');
    lease(root, SESSION + '-misleading-directory', 'other-session', 'cpu');
    lease(root, 'stale-own-lease', SESSION, 'disk', NOW - 3 * MINUTE);
    json(path.join(root, 'waiters', 'opaque.json'), {
      sessionId: SESSION, registeredAt: NOW - MINUTE, heartbeatAt: NOW, agentId: '', resources: ['vram'], reason: RAW,
    });
    const args = ['--hardware-root', root];
    const result = await invoke('collect', args);
    assert.equal(result.code, 0, result.out);
    const { out } = await invoke('report');
    assert.match(out, /Hardware Lock v2 leases[\s\S]*held \| gpu/);
    assert.match(out, /stale heartbeat \| disk/);
    assert.match(out, /Hardware Lock waiters \(0s old\)\n  vram/);
    assert.doesNotMatch(out, /cpu|opaque|planted raw/);
    assert.doesNotMatch(fs.readFileSync(snapshotFile, 'utf8'), /token|planted raw|other-session/);
    fs.mkdirSync(path.join(root, 'v2', 'leases', 'unreadable-lease-record', 'lease.json'), { recursive: true });
    assert.equal((await invoke('collect', args)).code, 0);
    const failed = await invoke('report');
    assert.match(failed.out, /Hardware Lock v2 leases \(0s old\): unknown: unreadable/);
    assert.match(failed.out, /Hardware Lock waiters \(0s old\)\n  vram/);
  }),

  replay('checkin-gh-and-writer', async (t) => {
    const { data, invoke, snapshotFile } = setup(t);
    const fakeBin = path.join(data, 'bin');
    const executable = write(path.join(fakeBin, process.platform === 'win32' ? 'gh.exe' : 'gh'), 'fixture; never executed');
    fs.chmodSync(executable, 0o700);
    const calls = [];
    let notifyStart;
    const started = new Promise((resolve) => { notifyStart = resolve; });
    let complete;
    const opened = new Promise((resolve) => { complete = resolve; });
    const launch = async (bin, argv, options) => {
      calls.push({ bin, argv, options });
      notifyStart();
      await opened;
      if (argv[0] === 'pr') return { ok: true, value: JSON.stringify([{
        number: 7, mergeable: 'MERGEABLE', isDraft: false,
        statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: RAW }],
      }]) };
      if (argv.includes('queued')) return { ok: false, error: 'tool failed' };
      return { ok: true, value: JSON.stringify([{ databaseId: 12, status: 'in_progress' }]) };
    };
    const argv = ['collect', '--session', SESSION, '--data-dir', data, '--repo', 'example/repo'];
    const first = main(argv, { PATH: fakeBin, GH_HOST: 'ignored.test', GH_CONFIG_DIR: RAW }, { clock: () => NOW, launch });
    try {
      await Promise.race([started, first.then((result) => assert.fail(result.out))]);
      const competing = await invoke('collect');
      assert.equal(competing.code, 1);
      assert.match(competing.out, /collector busy/);
      assert.equal((await invoke('report')).code, 1);
    } finally {
      complete();
    }
    const result = await first;
    assert.equal(result.code, 0, result.out);
    assert.deepEqual(calls.map(({ argv }) => argv.slice(0, 4)), [
      ['pr', 'list', '--state', 'open'], ['run', 'list', '--status', 'queued'], ['run', 'list', '--status', 'in_progress'],
    ]);
    assert.equal(calls[1].argv[5], 'databaseId,workflowDatabaseId,number,headSha,createdAt,status');
    for (const { bin, argv: args, options } of calls) {
      assert.equal(bin, fs.realpathSync(executable));
      assert.deepEqual(args.slice(-4), ['--limit', '51', '--repo', 'github.com/example/repo']);
      assert.equal(options.shell, false);
      assert.equal(options.timeout, 5_000);
      assert.equal(options.maxBuffer, 256 * 1024);
      assert.equal(options.env.GH_HOST, 'github.com');
      assert.equal(options.env.GH_PROMPT_DISABLED, '1');
      assert.equal(options.env.GH_CONFIG_DIR, undefined);
    }
    const { out } = await invoke('report');
    assert.match(out, /#7 CI red/);
    assert.match(out, /GitHub queued runs \(0s old\): unknown: tool failed/);
    assert.match(out, /GitHub runs in progress \(0s old\)\n  example\/repo 1/);
    assert.doesNotMatch(fs.readFileSync(snapshotFile, 'utf8'), /detailsUrl|planted raw/);
  }),
];
