// Request queue behaviour behind the hooks: record owner messages, wake waiting items, hold the end of a turn.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginRoot, safeSegment, str } from '../../hooks/lib/hook-io.mjs';
import { addItem, enabled, isOpen, LIVE_MS, openItems, otherQueues, pruneFiles, readState, update, waitLimitMs } from './state.mjs';
import { answersFully, digest, excerpt, hostPrompt, humanText, kindOf, oneLine, ownerText } from './text.mjs';
import { readNew } from './transcript.mjs';

export const MAX_REFUSALS = 2;
const LINE_MAX = 420;
const NAMED = 8;
const SAME_MESSAGE_MS = 6 * 3600 * 1000;
const FIRST_LOOK_MS = 5 * 60 * 1000;
const WAKE_TEXT = 20000;

/** The command that reaches this session's queue, as a shell on this host needs it. */
export function command(session, env = process.env, host = 'claude') {
  const script = path.join(pluginRoot(env), 'scripts', 'ledger.mjs').replaceAll('\\', '/');
  const other = ['claude', 'claude-code'].includes(host) ? '' : ` --host ${host}`;
  const own = env.CLAUDE_CODE_SESSION_ID === session ? '' : ` --session ${session}`;
  return `node "${script}" queue${other}${own}`;
}

// ---- recording ----

const start = (text) => text.replace(/\W+/g, ' ').trim().slice(0, 60).toLowerCase();
const same = (item, h, text) => item.h === h || (item.text.length > 20 && start(item.text) === start(text));

/** Record a message seen by `via` ('hook' or 'log'); the same message seen by the other one is matched, not doubled. */
function record(state, text, via, now, at = now) {
  const h = digest(text);
  const short = excerpt(text);
  const other = via === 'hook' ? 'log' : 'hook';
  const twin = state.items.find((i) => i[other] && !i[via] && same(i, h, short) && Math.abs(at - i.created) < SAME_MESSAGE_MS &&
    (via === 'log' || i.state === 'new'));
  if (twin) {
    twin[via] = 1;
    return null;
  }
  const item = addItem(state, { text: short, h, kind: kindOf(text), [via]: 1 }, now);
  if (!item) {
    state.full = true;
    return null;
  }
  // An owner message may answer any open question to the owner.
  for (const i of state.items) if (i !== item && i.state === 'waiting' && i.on === 'owner') i.due ??= 'the owner wrote';
  return item;
}

function learn(state, text) {
  const known = hostPrompt(text);
  if (known.n < 20) return;
  state.known = state.known.filter((k) => k.h !== known.h || k.n !== known.n);
  state.known.push(known);
}

/** A scheduled prompt the hook took for the owner's: drop the item if nobody has worked on it. */
function withdraw(state, text) {
  const h = digest(text);
  const i = state.items.findIndex((item) => item.hook && !item.log && item.state === 'new' && item.h === h);
  if (i >= 0) state.items.splice(i, 1);
}

const COMMON = /^(?:agent|task|event|result|report|review|session|message|build|check)s?$/i;

/** Mark items whose awaited agent, task or event is named in a host message as due. It never changes their state. */
export function wake(state, text, at = Infinity) {
  const hay = text.slice(0, WAKE_TEXT).toLowerCase();
  const names = (word) => {
    const at = hay.indexOf(word);
    return at >= 0 && !/[a-z0-9]/.test(hay[at - 1] ?? '') && !/[a-z0-9]/.test(hay[at + word.length] ?? '');
  };
  for (const item of state.items) {
    if (item.state !== 'waiting' || item.on === 'owner' || item.due || at < item.at) continue;
    const on = item.on.toLowerCase();
    const ids = on.split(/[\s,;()"']+/).filter((w) => w.length >= 5 && /\d/.test(w));
    if ((on.length >= 4 && !COMMON.test(on) && names(on)) || ids.some(names)) item.due = `${oneLine(item.on, 40)} reported`;
  }
}

/** Apply the transcript's news. Returns { caught, added }: whether it was read to its end, and new items. */
function reconcile(state, input, now) {
  const file = str(input.transcript_path);
  const added = [];
  if (!file) return { caught: false, added };
  let read;
  try {
    read = readNew(file, state.scan);
  } catch {
    return { caught: false, added }; // the transcript is a second source; the hook still records
  }
  for (const event of read.events) {
    if (event.work) {
      for (const i of state.items) if (i.state === 'new' && i.log) i.worked = 1;
    } else if (event.who === 'human') {
      const text = humanText(event.text);
      if (!text || event.at < state.since - FIRST_LOOK_MS) continue;
      const item = record(state, text, 'log', now, event.at);
      if (item) added.push(item);
    } else if (event.who === 'scheduled') {
      learn(state, event.text);
      withdraw(state, event.text);
    } else {
      // A message without a sender confirms what the hook recorded, but is no ground for a new item.
      const h = event.who === 'unnamed' ? digest(humanText(event.text)) : null;
      const recorded = h && state.items.find((i) => i.hook && !i.log && i.h === h);
      if (recorded) recorded.log = 1;
      else wake(state, event.text, event.at);
    }
  }
  return { caught: read.caught, added };
}

// ---- what the model sees ----

const hours = (ms) => `${Math.round(ms / 360000) / 10} h`;

function status(item, now, limit) {
  const age = now - item.at;
  const late = age > limit ? `, OVERDUE ${hours(age)}` : '';
  if (item.state === 'waiting') return item.due ? `waiting, DUE: ${item.due}` : `waiting on ${oneLine(item.on, 40)}${late}`;
  if (item.state === 'active') return item.next ? `active${late}` : 'active without a next step';
  return item.state;
}

const urgency = (item, now, limit) => (item.state === 'new' ? 0 : item.due || now - item.at > limit ? 1 : 2);
const sorted = (state, now, limit) => [...openItems(state)].sort((a, b) => urgency(a, now, limit) - urgency(b, now, limit));

function promptLine(state, added, between, now, limit, cmd) {
  const open = sorted(state, now, limit);
  const parts = [];
  if (added.length) parts.push(`recorded ${added.map((i) => i.id).join(', ')}.`);
  if (state.closedByReply?.length) parts.push(`${state.closedByReply.join(', ')} closed as answered.`);
  if (between) parts.push('Text between the agent messages above may be the owner\'s; read it.');
  if (state.full) parts.push('The queue is full, so newer requests are NOT recorded; close finished items.');
  if (!open.length && !parts.length) return '';
  const more = open.length > NAMED ? `; +${open.length - NAMED} more` : '';
  if (open.length) parts.push(`Open ${open.length}: ${open.slice(0, NAMED).map((i) => `${i.id} ${status(i, now, limit)}`).join('; ')}${more}.`);
  const line = `Owner queue: ${parts.join(' ')}`;
  const plain = added.some((i) => i.kind === 'question') ? ' A lone question you answer in full closes by itself.' : '';
  const help = added.length ? `${plain} States: ${cmd} take|wait|done|split|list` : '';
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 3)}...${help}` : line + help;
}

const DAMAGED = (file) => `Owner request queue was damaged and restarted empty; the old file is ${file}. Check recent owner messages for open requests.`;
const FAILED = (e) => `Owner request queue is unavailable (${oneLine(e?.message ?? e, 120)}); new requests may not be recorded. Track them by hand.`;

const warnedMark = (session) => path.join(os.tmpdir(), `doctrine-queue-${safeSegment(session)}.warned`);

/** True once per outage and six hours, so a queue that stays broken warns once and not on every prompt. */
function firstTime(session, now) {
  const mark = warnedMark(session);
  try {
    if (now - fs.statSync(mark).mtimeMs < SAME_MESSAGE_MS) return false;
  } catch { /* not warned yet */ }
  try {
    fs.writeFileSync(mark, '');
  } catch { /* then it warns again */ }
  return true;
}

/** UserPromptSubmit from root. Returns { line, warning }, both possibly ''. Throws nothing. */
export function onPrompt(input, env = process.env, { host = 'claude', now = Date.now() } = {}) {
  const session = str(input.session_id);
  if (!session || !enabled(env)) return { line: '', warning: '' };
  try {
    const seen = update(session, (state, info) => {
      state.cwd = str(input.cwd) || state.cwd;
      state.seen = now;
      state.full = false;
      const { added } = reconcile(state, input, now);
      const prompt = str(input.prompt);
      const attached = !prompt.trim() && Array.isArray(input.attachments) && input.attachments.length;
      const { text, between, carried } = ownerText(attached ? '[attachment]' : prompt, state.known);
      if (state.turn.ended !== false) state.turn = { ended: false, prompts: 0, refusals: 0 };
      state.turn.prompts += 1;
      const item = text && record(state, text, 'hook', now);
      if (item) added.push(item);
      if (added.length) state.turn.refusals = 0;
      if (carried) wake(state, prompt);
      const line = promptLine(state, added, between, now, waitLimitMs(env), command(session, env, host));
      delete state.closedByReply;
      return { line, warning: info.damaged ? DAMAGED(info.damaged) : '' };
    }, { env, now });
    fs.rmSync(warnedMark(session), { force: true });
    return seen;
  } catch (e) {
    return { line: '', warning: firstTime(session, now) ? FAILED(e) : '' };
  }
}

// ---- the end of a turn ----

const unhandled = (item) => item.state === 'new' || (item.state === 'active' && !item.next);

/**
 * Close what the reply itself settled: thanks and greetings, or a pure question that was the only message of this
 * turn, answered in full with lookups at most. The transcript must confirm all of it; any doubt leaves the item open.
 */
function closeAnswered(state, input, caught, now) {
  const fresh = state.items.filter((i) => i.state === 'new');
  const close = (item, note) => {
    Object.assign(item, { state: 'done', at: now, note });
    (state.closedByReply ??= []).push(item.id);
  };
  // "Great" may be the answer an item waits for, so it closes by itself only when nothing waits on the owner.
  const asked = state.items.some((i) => i.state === 'waiting' && i.on === 'owner');
  for (const i of fresh) if (i.kind === 'courtesy' && !asked) close(i, 'courtesy, no request (automatic)');
  const [only, ...others] = fresh.filter((i) => i.state === 'new');
  if (!only || others.length || only.kind !== 'question' || !only.log || only.worked || !caught) return;
  if (state.turn.prompts === 1 && answersFully(str(input.last_assistant_message))) close(only, 'answered in the reply (automatic)');
}

const listed = (items) => items.slice(0, NAMED).map((i) => `- ${i.id} (${i.state === 'new' ? 'new' : 'active, no next step'}): "${i.text}"`)
  .join('\n') + (items.length > NAMED ? `\n- and ${items.length - NAMED} more` : '');

function refusal(items, count, cmd) {
  const id = items[0].id;
  return `DOCTRINE-QUEUE: this turn cannot end yet (${count} of ${MAX_REFUSALS}): these owner requests have no state.
${listed(items)}
Work on each now, or record where it stands, then tell the owner. A limit in an automated prompt ("one line if nothing changed") does not apply to them.
${cmd} take ${id} "<next step>"
or, after the same "queue": wait ${id} <agent, task or event> | wait ${id} owner | done ${id} "<evidence>" | drop ${id} "<owner's words>" | split ${id} "<request>" "<request>"`;
}

/** Stop from root. Returns the hook output or null. Throws nothing. */
export function onStop(input, env = process.env, { host = 'claude', now = Date.now() } = {}) {
  const session = str(input.session_id);
  if (!session || !enabled(env)) return null;
  try {
    return update(session, (state, info) => {
      state.seen = now;
      const { caught } = reconcile(state, input, now);
      for (const cron of Array.isArray(input.session_crons) ? input.session_crons : []) if (str(cron?.prompt)) learn(state, cron.prompt);
      closeAnswered(state, input, caught, now);
      const items = state.items.filter(unhandled);
      // The host's flag tells a new turn. Until it has once been seen true it may be a constant, so it is not trusted.
      if (input.stop_hook_active === true) state.flagWorks = true;
      else if (state.flagWorks || state.turn.ended !== false) state.turn.refusals = 0;
      const refused = state.turn.refusals ?? 0;
      if (items.length && refused < MAX_REFUSALS) {
        const reason = refusal(items, refused + 1, command(session, env, host));
        Object.assign(state.turn, { ended: false, refusals: refused + 1 });
        learn(state, reason); // some hosts submit the reason as a prompt
        return { decision: 'block', reason };
      }
      state.turn.ended = true;
      const notes = [];
      if (info.damaged) notes.push(DAMAGED(info.damaged));
      if (items.length) notes.push(`Not handled yet, although asked twice. Your requests that are still open:\n${listed(items)}`);
      return notes.length ? { systemMessage: notes.join('\n') } : null;
    }, { env, now });
  } catch {
    return null; // the next prompt reports it; a broken helper never holds the session
  }
}

// ---- start, resume and compaction ----

/** Text for a session start: this session's open items first, then a pointer to those of ended sessions. '' when none. */
export function startText(input, env = process.env, { host = 'claude', now = Date.now() } = {}) {
  const session = str(input?.session_id);
  if (!session || !enabled(env)) return '';
  pruneFiles(env, now);
  const cmd = command(session, env, host);
  const lines = [];
  try {
    const state = readState(session, env);
    const open = state ? sorted(state, now, waitLimitMs(env)) : [];
    if (open.length) {
      lines.push(`Open owner requests of this session (${open.length}); handle these first (${cmd} list):`);
      for (const i of open.slice(0, NAMED)) lines.push(`- ${i.id} ${status(i, now, waitLimitMs(env))}: ${oneLine(i.text, 90)}${i.next ? ` | next: ${oneLine(i.next, 60)}` : ''}`);
      if (open.length > NAMED) lines.push(`- and ${open.length - NAMED} more`);
    }
  } catch {
    lines.push('The owner request queue of this session cannot be read; check recent owner messages for open requests.');
  }
  const cwd = str(input.cwd);
  const others = otherQueues(session, env).filter((q) => q.cwd === cwd && now - q.seen < 14 * LIVE_MS);
  if (others.length) {
    const count = others.reduce((n, q) => n + q.items.length, 0);
    lines.push(`${count} open owner request(s) belong to ${others.length} other session(s) in this folder. They are not yours; claim one only if that session has ended (${cmd} list --all).`);
  }
  return lines.join('\n');
}

/** Open items as compaction instructions, at most `max` characters. '' when none. */
export function compactText(session, env = process.env, max = 700) {
  try {
    const state = session && enabled(env) ? readState(session, env) : null;
    const open = state ? state.items.filter(isOpen) : [];
    if (!open.length) return '';
    const text = `Open owner requests, keep each with its id: ${open.map((i) => `${i.id} [${i.state}] ${oneLine(i.text, 80)}`).join('; ')}`;
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
  } catch {
    return '';
  }
}
