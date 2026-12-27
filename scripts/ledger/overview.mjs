// The status overview, built only when the owner asks: from the request queue, the work ledger, plan claims and the
// writer registry on this machine. Read-only, no network. Every open item is listed or counted.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir } from '../hooks/lib/data-dir.mjs';
import { str } from '../hooks/lib/hook-io.mjs';
import { activeClaims, SUSPECT_MS } from '../plan/claims.mjs';
import { enabled, isOpen, otherQueues, readState, waitLimitMs } from './queue/state.mjs';
import { isStatusAsk, oneLine, ownerText } from './queue/text.mjs';
import { isOpen as ledgerOpen, loadBoard } from './store.mjs';

const ROWS = 6;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

function age(at, now) {
  const ms = now - (typeof at === 'number' ? at : Date.parse(at));
  if (!(ms > -5 * 60000) || at === 0) return 'age unknown';
  if (ms < 2 * 60000) return 'just now';
  if (ms < 2 * HOUR) return `${Math.round(ms / 60000)} min ago`;
  return ms < 2 * DAY ? `${Math.round(ms / HOUR)} h ago` : `${Math.round(ms / DAY)} days ago`;
}

const line = (what, how, next, when) => `- ${oneLine(what, 100)}: ${oneLine(how, 90)} (${when}). Next: ${oneLine(next, 90)}`;

function queueRows(session, env, now, add) {
  const state = readState(session, env);
  // The owner's own messages; copies made by split or claim and requests root added are not new messages.
  const said = (state?.items ?? []).filter((i) => !i.from && !i.by).map((i) => i.sent ?? i.created);
  const since = said.length ? Math.max(...said) : 0;
  for (const i of state?.items ?? []) {
    const when = age(i.at, now);
    const old = now - i.at > waitLimitMs(env);
    if (!isOpen(i)) {
      if ((i.state === 'done' || i.state === 'dropped') && i.at > (since || now - DAY)) {
        add('done', line(i.text, i.state === 'done' ? i.note || 'finished' : `dropped: ${i.note ?? 'on your word'}`, 'nothing needed', when));
      }
    } else if (i.state === 'new') add('new', line(i.text, 'recorded, no work noted yet', 'I take it up', age(i.created, now)));
    else if (i.state === 'active') {
      add(old ? 'stuck' : 'running', line(i.text, old ? 'taken up, no movement since' : 'being worked on', i.next || 'decide the next step', when));
    } else if (i.on === 'owner') add('owner', line(i.text, 'waiting for your answer', i.note ? `answer: ${i.note}` : 'reply with your answer', when));
    else if (i.due) add('stuck', line(i.text, `${i.due}, result not picked up`, 'I pick up the result', when));
    else add(old ? 'stuck' : 'running', line(i.text, `waiting for ${i.on}`, old ? 'check whether it is still running' : 'wait for its report', when));
  }
  const others = otherQueues(session, env);
  const count = others.reduce((n, q) => n + q.items.length, 0);
  const notes = count ? [`${count} open request(s) of yours belong to ${others.length} other session(s) and are not listed above; ask there.`] : [];
  return { since, notes };
}

const LEDGER_STATE = { queued: 'not started', running: 'running', blocked: 'blocked', 'in-review': 'in review', ci: 'waiting for automated checks', merged: 'merged', done: 'finished', dropped: 'dropped' };

function ledgerRows(env, now, since, add) {
  const board = loadBoard(path.join(dataDir(env), 'ledger'));
  if (!board.ok) throw new Error(board.error);
  for (const i of board.value.values()) {
    const what = `${i.title || i.next || 'untitled task'}${i.repo ? ` [${i.repo}]` : ''}`;
    const pr = i.pr ? `, pull request ${i.pr} as last recorded` : '';
    const when = age(i.updatedAt, now);
    const how = `${LEDGER_STATE[i.state] ?? i.state}${pr}`;
    if (!ledgerOpen(i)) {
      if (Date.parse(i.closedAt) > (since || now - DAY)) add('done', line(what, `${how}${i.outcome ? `: ${i.outcome}` : ''}`, 'nothing needed', when));
    } else if (i.owner === 'user') add('owner', line(what, how, i.next || 'tell me how to go on', when));
    else if (i.state === 'blocked' || i.blockers.length) {
      add('stuck', line(what, `${how}${i.blockers.length ? `, waiting for ${i.blockers.join(', ')}` : ''}`, i.next || 'clear what blocks it', when));
    } else if (i.state === 'queued') add('new', line(what, how, i.next || 'start it', when));
    else if (now - Date.parse(i.updatedAt) > DAY) add('stuck', line(what, `${how}, no update since`, i.next || 'check whether it still runs', when));
    else add('running', line(what, how, i.next || 'wait for its report', when));
  }
}

/** Open a database that another program owns, read-only; node:sqlite is loaded only when somebody asks. */
function readDb(file, read) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

function claimRows(env, now, add) {
  const dir = env.IMPERIUM_PLAN_STATE_DIR || path.join(os.homedir(), '.imperium-tools', 'plan-state');
  if (!fs.existsSync(dir)) return;
  let unread = 0;
  for (const name of fs.readdirSync(dir).filter((n) => /^[0-9a-f]{32}\.sqlite$/.test(n))) {
    try {
      for (const c of readDb(path.join(dir, name), activeClaims)) {
        const what = `Roadmap task ${c.node}`;
        const how = `reserved by ${c.holder} on branch ${c.branch}`;
        const quiet = now - Date.parse(c.renewed_at) > SUSPECT_MS;
        add(quiet ? 'stuck' : 'running', line(what, quiet ? `${how}, no sign of work since` : how, quiet ? 'check whether someone still works on it' : 'wait for its pull request', age(c.renewed_at, now)));
      }
    } catch {
      unread++;
    }
  }
  if (unread) throw new Error(`${unread} plan store(s) unreadable`);
}

function writerRows(session, env, now, add) {
  const file = path.join(dataDir(env), 'writer-registry.sqlite');
  if (!fs.existsSync(file)) return;
  const rows = readDb(file, (db) => db.prepare("SELECT profile, repo, updated_at FROM writers WHERE parent = ? AND phase <> 'stopped'").all(session));
  for (const w of rows) {
    const old = now - w.updated_at > 6 * HOUR;
    add(old ? 'stuck' : 'running', line(`Background worker (${w.profile}) in ${path.basename(w.repo)}`, old ? 'no report since it was last seen' : 'started, no report yet',
      old ? 'check that it is still running' : 'wait for its report', age(w.updated_at, now)));
  }
}

const SECTIONS = [['done', 'Done since your last message'], ['running', 'Running'], ['stuck', 'Stuck'], ['owner', 'Waiting for you'], ['new', 'Not started']];

/** The overview text for one session. A source that cannot be read is named, never silently left out. */
export function overview(session, env = process.env, now = Date.now()) {
  const rows = Object.fromEntries(SECTIONS.map(([key]) => [key, []]));
  const add = (key, text) => rows[key].push(text);
  const notes = [];
  let since = 0;
  const source = (name, read) => {
    try {
      read();
    } catch {
      notes.push(`Could not read ${name}; the list may be incomplete.`);
    }
  };
  if (session && enabled(env)) {
    source('the list of your requests', () => {
      const queue = queueRows(session, env, now, add);
      since = queue.since;
      notes.push(...queue.notes);
    });
  } else notes.push('Your requests are not included: they are not being recorded here.');
  source('the work ledger', () => ledgerRows(env, now, since, add));
  source('the roadmap task reservations', () => claimRows(env, now, add));
  source('the list of background workers', () => writerRows(session, env, now, add));
  const out = ['Status, from the records on this computer. Nothing was checked over the network; each entry says how old it is.'];
  for (const [key, title] of SECTIONS) {
    const list = rows[key];
    if (key === 'new' && !list.length) continue;
    const head = key === 'done' ? `${title} (${since ? `sent ${age(since, now)}` : 'not on record, showing the last 24 hours'})` : title;
    out.push('', `${head}: ${list.length || 'nothing'}`, ...list.slice(0, ROWS));
    if (list.length > ROWS) out.push(`- and ${list.length - ROWS} more not shown; ask for the full list`);
  }
  if (notes.length) out.push('', ...notes);
  return out.join('\n');
}

/** For UserPromptSubmit: the instruction and overview when the owner typed only a status word or the command, else ''. */
export function statusAnswer(input, env = process.env, now = Date.now()) {
  const session = str(input?.session_id);
  if (env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli') return '';
  const owner = ownerText(input?.prompt);
  if (owner.carried || owner.between || !isStatusAsk(owner.text)) return '';
  return `The owner asked for the status. Reply with this overview as it is (translate if they write in another language); add nothing from memory and run nothing. Only background work of yours that it does not list: add one line each in the same form.\n\n${overview(session, env, now)}`;
}
