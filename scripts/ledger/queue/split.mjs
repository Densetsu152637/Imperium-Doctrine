// Splits one owner message that lists several requests into one text per request. In doubt it returns null and the
// message stays one item. The rules are in guides/hooks/request-queue.md, "One item per request".
import { asksForWork, kindOf, oneLine } from './text.mjs';

export const MAX_PARTS = 30;
export const PART_MAX = 300;
const SCAN_CAP = 32 * 1024;
const LABEL_WORDS = 8;

const BULLET = /^([ \t]*)(?:[-*+\u2022\u25e6\u2023]|(\d{1,3})[.)])[ \t]+(\S.*)$/;
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
// A lead-in that says the list is one task, a set of choices, answers, examples or somebody else's words.
const NOT_REQUESTS = /\b(?:do (?:this|that|it)|steps?|in (?:this|that) order|how to|as follows|options?|either|choose|pick|which|one of|alternatives?|answers?|for example|examples?|such as|because|reasons?|should (?:we|i)|we (?:could|can)|said|says|wrote|reported|replied|output|printed|shows?)\b|\be\.g\./i;
// A lead-in that only announces the list is no request of its own.
const ANNOUNCES = /\b(?:these|those|this|the following|a (?:few|couple)|some|several|things|points|items|issues|list|changes|bugs|requests)\b/i;
const LATER_STEP = /^(?:(?:and )?then\b|after (?:that|this)\b|afterwards\b|finally\b|lastly\b)/i;
const ANSWER = /^(?:(?:yes|yeah|yep|no|nope|ok|okay|sure|agreed|correct|both|neither|maybe|option \w+|the (?:first|second|third|former|latter))\b|[a-z][.)]?$)/i;
// A sentence about us or a thing states a fact or gives an answer, unless it says what is wrong or wanted.
const STATEMENT = /^(?:we|i|it|they|the|this|that|he|she|there|our|my)\b/i;
const WANTED = /\?|\b(?:should|must|need|want|broken|wrong|missing|fails?|crash(?:es)?|cannot|can't|doesn't|does not|don't|isn't|is not|too (?:big|small|slow|long|wide|narrow))\b/i;

const indentOf = (space) => space.replace(/\t/g, '    ').length;
const words = (text) => text.split(/\s+/).filter(Boolean).length;
const bare = (heading) => heading.replace(/^#{1,6}[ \t]+/, '').replace(/\*\*|__/g, '').replace(/[ \t]*:[ \t]*$/, '').trim();
const looksLikeHeading = (line) => /^(?:#{1,6}[ \t]+\S|(?:\*\*|__)[^*_]+(?:\*\*|__):?$)/.test(line) || line.endsWith(':');

/** Segments in message order: { para: [lines] } or { lead, points: [{ indent, numbered, text: [] }] }. */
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
    if (skip || !line.trim()) {
      gap = true;
      para = null;
      if (skip && list) list.open = false;
      continue;
    }
    const bullet = RULE.test(line) ? null : BULLET.exec(line);
    if (bullet) {
      const [, space, number, text] = bullet;
      const indent = indentOf(space);
      if (!list) {
        // Four or more spaces after a blank line is a code block, such as pasted output.
        if (indent >= 4 && gap) {
          (para ??= found[found.push({ para: [] }) - 1]).para.push(line.trim());
          continue;
        }
        const before = found.at(-1)?.para;
        const lead = before && looksLikeHeading(before.at(-1)) ? before.pop() : '';
        list = { lead, points: [], base: indent, open: true };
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

/** What a lead-in line adds: the heading its points begin with, and text that is a request of its own. */
function leadIn(lead) {
  if (!lead) return { heading: '', own: '' };
  const sentences = lead.split(/(?<=[.!?])\s+/);
  const last = sentences.pop();
  const label = bare(last);
  const own = sentences.join(' ');
  if (words(label) <= LABEL_WORDS && !asksForWork(label) && !ANNOUNCES.test(label)) return { heading: label, own };
  return { heading: '', own: asksForWork(label) && !ANNOUNCES.test(label) ? `${own} ${label}`.trim() : own };
}

/** Whether a list is something other than a list of requests. */
function notRequests(list, heading) {
  const { lead, points } = list;
  if (lead && (NOT_REQUESTS.test(lead) || (/\?:?$/.test(lead) && !ANNOUNCES.test(lead)))) return true;
  const heads = points.map((p) => p.text[0]);
  if (heads.some((h) => LATER_STEP.test(h))) return true;
  const answers = heads.filter((h) => ANSWER.test(h) || (words(h) <= 2 && !asksForWork(h)));
  if (answers.length * 2 >= heads.length) return true;
  // Bare numbers also count answers and facts, so most of them must ask for something.
  return !heading && points[0].numbered && heads.filter((h) => asksForWork(h) && (!STATEMENT.test(h) || WANTED.test(h))).length * 2 < heads.length;
}

const asksAlone = (text) => text && kindOf(text) !== 'courtesy' && asksForWork(text);

/**
 * The separate requests of a message as texts, or null when it stays one item. `entries` are its lines, with `literal`
 * set inside pasted content and code blocks.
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
      if (asksAlone(text)) parts.push(text);
      continue;
    }
    const { heading, own } = leadIn(segment.lead);
    if (notRequests(segment, heading)) return null;
    if (asksAlone(own)) parts.push(own);
    points += segment.points.length;
    for (const point of segment.points) parts.push(`${heading ? `${heading}: ` : ''}${point.text.join(' ')}`);
  }
  if (points < 2) return null;
  const texts = parts.map((part) => oneLine(part, PART_MAX));
  const cut = kept.length < entries.length ? ['The message goes on past 32 KB and that rest is not split: read it for further requests'] : [];
  const room = MAX_PARTS - cut.length;
  if (texts.length <= room) return [...texts, ...cut];
  const over = texts.slice(room - 1);
  const named = over.map((t) => oneLine(t, 40)).join(' | ');
  return [...texts.slice(0, room - 1), oneLine(`${over.length} more requests over the limit of ${MAX_PARTS}, read the message: ${named}`, PART_MAX), ...cut];
}
