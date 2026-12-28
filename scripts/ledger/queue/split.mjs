// Splits one owner message that lists several requests into one text per request. In doubt it returns null and the
// message stays one item. Splitting never drops the owner's words. The rules are in guides/hooks/request-queue.md, "One item per request".
import { asksForWork, kindOf, oneLine, redactLong } from './text.mjs';

export const MAX_PARTS = 30;
export const PART_MAX = 300;
const SCAN_CAP = 32 * 1024;
const LABEL_WORDS = 8;
const REST_CAP = 64 * 1024;

const BULLET = /^([ \t]*)(?:[-*+\u2022\u25e6\u2023]|(\d{1,3})[.)])[ \t]+(\S.*)$/;
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
// A lead-in that says the list is one task, a set of choices, answers, examples or somebody else's words.
const NOT_REQUESTS = /\b(?:do (?:this|that|it)|steps?|in (?:this|that) order|how to|as follows|options?|either|choose|pick|which|one of|alternatives?|answers?|for example|examples?|such as|because|reasons?|should (?:we|i)|we (?:could|can)|said|says|wrote|reported|replied|output|printed|shows?|reproduce|repro|reproduction|happens|happened)\b|\be\.g\./i;
// Words of a lead-in that announces the list: the numbered check below does not apply under one.
const ANNOUNCES = /\b(?:these|those|this|the following|a (?:few|couple)|some|several|things|points|items|issues|list|changes|bugs|requests)\b/i;
// A line made only of these words announces the list and asks for nothing more.
const FILLER = new Set(('a address also an and are at bugs can changes could do few fix following for have here\'s here handle i implement is issues it ' +
  'items list look me my need next notes now of our please pls points requests several some the them there these things this those to todo todos want we you').split(' '));
const LATER_STEP = /^(?:(?:and )?then\b|after (?:that|this)\b|afterwards\b|finally\b|lastly\b)/i;
const ANSWER = /^(?:(?:yes|yeah|yep|no|nope|ok|okay|sure|agreed|correct|both|neither|maybe|option \w+|the (?:first|second|third|former|latter))\b|[a-z][.)]?$)/i;
// A sentence about us or a thing states a fact or gives an answer, unless it says what is wrong or wanted.
const STATEMENT = /^(?:we|i|it|they|the|this|that|he|she|there|our|my)\b/i;
const WANTED = /\?|\b(?:should|must|need|want|broken|wrong|missing|fails?|crash(?:es)?|cannot|can't|doesn't|does not|don't|isn't|is not|too (?:big|small|slow|long|wide|narrow))\b/i;

const indentOf = (space) => space.replace(/\t/g, '    ').length;
const words = (text) => text.split(/\s+/).filter(Boolean).length;
const bare = (heading) => heading.replace(/^#{1,6}[ \t]+/, '').replace(/\*\*|__/g, '').replace(/[ \t]*:[ \t]*$/, '').trim();
const looksLikeHeading = (line) => /^(?:#{1,6}[ \t]+\S|(?:\*\*|__)[^*_]+(?:\*\*|__):?$)/.test(line) || line.endsWith(':');
const isBare = (text) => (bare(text).toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).every((w) => FILLER.has(w));

/** Segments in message order: { para: [lines] } or { lead: [lines], tight, points: [{ indent, numbered, text: [] }] }. */
function segments(entries) {
  const lines = entries.map((e) => ({ line: e.line.replace(/\s+$/, ''), skip: e.literal || QUOTE.test(e.line) }));
  const found = [];
  let para = null;
  let list = null;
  let gap = false;
  const nextIsBullet = (from) => {
    const next = lines.slice(from + 1).find((l) => l.skip || l.line.trim());
    return Boolean(next) && !next.skip && BULLET.test(next.line) && !RULE.test(next.line);
  };
  for (let i = 0; i < lines.length; i++) {
    const { line, skip } = lines[i];
    if (skip || !line.trim() || RULE.test(line)) {
      gap = true;
      para = null;
      if (skip && list) list.open = false;
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      const [, space, number, text] = bullet;
      const indent = indentOf(space);
      if (!list) {
        // Four or more spaces after a blank line is a code block, such as pasted output.
        if (indent >= 4 && gap) {
          (para ??= found[found.push({ para: [] }) - 1]).para.push(line.trim());
          continue;
        }
        // The paragraph right before the list leads it in, with or without a colon.
        const lead = found.at(-1)?.para ? found.pop().para : [];
        list = { lead, tight: !gap, points: [], base: indent, open: true };
        found.push(list);
        para = null;
      }
      const last = list.points.at(-1);
      if (last && indent >= list.base + 2) last.text.push(`- ${text}`);
      else {
        list.base = Math.min(list.base, indent);
        list.points.push({ indent, numbered: Boolean(number), text: [text] });
      }
      list.open = true;
      gap = false;
      continue;
    }
    const indent = indentOf(/^[ \t]*/.exec(line)[0]);
    const own = line.trim();
    if (list) {
      const point = list.points.at(-1);
      const heading = looksLikeHeading(own) && nextIsBullet(i);
      // An indented line belongs to its point; an unindented one only right after it and not as a new request.
      if (!heading && (indent > point.indent || (!gap && list.open && (/^[a-z(]/.test(own) || !asksForWork(own))))) {
        point.text.push(own);
        gap = false;
        continue;
      }
      list = null;
    }
    (para ??= found[found.push({ para: [] }) - 1]).para.push(own);
    gap = false;
  }
  return found;
}

/** What the paragraph before a list adds: the heading its points begin with, and text that is a request of its own. */
function leadIn({ lead, tight }) {
  if (!lead.length) return { heading: '', own: '' };
  const before = lead.slice(0, -1);
  const sentences = lead.at(-1).split(/(?<=[.!?])\s+/);
  const last = sentences.pop();
  const own = [...before, ...sentences].join(' ');
  if (isBare(last)) return { heading: '', own };
  const label = bare(last);
  // Without a colon, only a short line of its own right above the list is a heading.
  const alone = tight && !/[.!?,;]$/.test(last) && (!before.length || /[.!?:]$/.test(before.at(-1))) && kindOf(last) !== 'courtesy';
  if (words(label) <= LABEL_WORDS && (looksLikeHeading(last) || alone)) return { heading: label, own };
  return { heading: '', own: `${own} ${label}`.trim() };
}

/** Whether a list is something other than a list of requests. */
function notRequests(list, heading) {
  const { lead, points } = list;
  const text = lead.join(' ');
  const announces = ANNOUNCES.test(lead.at(-1) ?? '');
  if (NOT_REQUESTS.test(text) || (/\?:?$/.test(text) && !announces)) return true;
  const heads = points.map((p) => p.text[0]);
  if (heads.some((h) => LATER_STEP.test(h))) return true;
  // Short points count as answers only in a bare numbered list; under a heading they are requests.
  const terse = points[0].numbered && !heading && !announces;
  const answers = heads.filter((h) => ANSWER.test(h) || (terse && words(h) <= 2 && !asksForWork(h)));
  if (answers.length * 2 >= heads.length) return true;
  // Numbers also count steps, answers and facts, so most of them must ask for something.
  return points[0].numbered && !announces && heads.filter((h) => asksForWork(h) && (!STATEMENT.test(h) || WANTED.test(h))).length * 2 < heads.length;
}

// Everything the owner wrote is kept, except thanks, an announcement and a heading that asks for nothing.
const worthKeeping = (text) => Boolean(text) && kindOf(text) !== 'courtesy' && !isBare(text) && !(/^#{1,6}[ \t]/.test(text) && !asksForWork(text));

const flat = (text) => text.replace(/\s+/g, ' ').trim();
const capped = (text) => {
  const safe = redactLong(text);
  return safe.length > REST_CAP ? `${safe.slice(0, REST_CAP)} [cut at ${REST_CAP / 1024} KB; read the message]` : safe;
};

/**
 * The separate requests of a message as texts, or null when it stays one item. `entries` are its lines, with `literal`
 * set inside pasted content and code blocks. The array's `rest` holds, per text, the full words it could not show
 * (cut, over the limit or past the scan cap) or null.
 */
export function splitRequests(entries) {
  const kept = [];
  let size = 0;
  for (const e of entries) {
    size += e.line.length + 1;
    if (size > SCAN_CAP) break;
    kept.push(e);
  }
  const first = kept.find((e) => !e.literal && e.line.trim());
  // A command keeps its arguments, and a code fence with no partner hides where the pasted text ends.
  if (!first || first.line.trim().startsWith('/') || kept.some((e) => !e.literal && FENCE.test(e.line))) return null;
  const found = segments(kept);
  const parts = [];
  let points = 0;
  for (const segment of found) {
    if (segment.para) {
      const text = segment.para.join(' ');
      if (worthKeeping(text)) parts.push(text);
      continue;
    }
    const { heading, own } = leadIn(segment);
    if (notRequests(segment, heading)) return null;
    if (worthKeeping(own)) parts.push(own);
    points += segment.points.length;
    for (const point of segment.points) parts.push(`${heading ? `${heading}: ` : ''}${point.text.join(' ')}`);
  }
  if (points < 2) return null;
  const made = parts.map((part) => ({ text: oneLine(part, PART_MAX), rest: flat(part).length > PART_MAX ? capped(flat(part)) : null }));
  const past = entries.slice(kept.length).filter((e) => !e.literal && !QUOTE.test(e.line)).map((e) => e.line).join('\n').trim();
  const cut = kept.length < entries.length ? [{ text: 'The message goes on past 32 KB and that rest is not split: read it in queue list for further requests', rest: past ? capped(past) : null }] : [];
  const room = MAX_PARTS - cut.length;
  if (made.length > room) {
    const over = parts.slice(room - 1).map(flat);
    const named = over.map((t) => oneLine(t, 40)).join(' | ');
    made.splice(room - 1, Infinity, { text: oneLine(`${over.length} more requests over the limit of ${MAX_PARTS}, full text in queue list: ${named}`, PART_MAX), rest: capped(over.join('\n')) });
  }
  const all = [...made, ...cut];
  return Object.defineProperty(all.map((m) => m.text), 'rest', { value: all.map((m) => m.rest) });
}
