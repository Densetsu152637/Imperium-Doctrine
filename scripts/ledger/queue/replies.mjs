// Splits one owner message into the requests it holds. Inline replies arrive as one prompt, each part headed by a
// "<!-- reply N -->" line, with the quoted passage as "> " lines and the owner's answer below. Each reply is a request
// of its own, and its item keeps the quote, which alone says what the answer is about.
import { digest, excerpt, kindOf, oneLine } from './text.mjs';

const MARKER = /^ {0,3}<!--[ \t]*reply(?:[ \t]+\d+)?[ \t]*-->[ \t]*$/;
const QUOTE = /^ {0,3}(?:>[ \t]?)+/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
// Lengths: an item is cut to ITEM_MAX by shortening its quote; the answer is cut only where credentials are no longer
// searched for.
const ITEM_MAX = 160;
const QUOTE_MAX = 60;
const QUOTE_MIN = 30;
const ANSWER_MAX = 2048;
const CAP = 8 * 1024;

/** The lines with a flag on those inside a closed code fence or pasted content, where nothing is markup. */
function scan(text) {
  const lines = text.split('\n').map((line) => ({ line, literal: false }));
  const fences = lines.map(({ line }) => FENCE.exec(line)?.[1]);
  const lastPasteEnd = lines.findLastIndex(({ line }) => line.includes('</pasted_content'));
  // Per line, the longest run of each character that a later line could close a fence with. One pass, so a message
  // full of unclosed fences costs no search.
  const closable = [];
  const longest = { '`': 0, '~': 0 };
  for (let i = lines.length - 1; i >= 0; i--) {
    closable[i] = { ...longest };
    const run = fences[i];
    if (run && lines[i].line.trim() === run) longest[run[0]] = Math.max(longest[run[0]], run.length);
  }
  let fence = '';
  let paste = false;
  lines.forEach((entry, i) => {
    const { line } = entry;
    if (fence) {
      entry.literal = true;
      if (fences[i]?.startsWith(fence) && line.trim() === fences[i]) fence = '';
    } else if (paste) {
      entry.literal = true;
      paste = !line.includes('</pasted_content');
    } else if (/<pasted_content[\s>]/.test(line) && lastPasteEnd >= i) {
      entry.literal = true;
      paste = !line.includes('</pasted_content');
    } else if (fences[i] && closable[i][fences[i][0]] >= fences[i].length) {
      entry.literal = true;
      fence = fences[i];
    }
  });
  return lines;
}

const isQuote = (entry) => !entry.literal && QUOTE.test(entry.line);
const joined = (entries) => entries.map((e) => e.line).join('\n').trim();
const uncommented = (text) => text.slice(0, CAP).replace(/<!--[\s\S]*?-->/g, '');

/** The item text of an answer to a quote: the answer first, so that whatever cuts it later cuts the quote. */
function quoted(answer, quote) {
  const own = uncommented(answer).replace(/<pasted_content[\s\S]*?<\/pasted_content[^>\n]*>/g, '');
  const said = oneLine(own.trim() ? own : answer, ANSWER_MAX);
  const about = uncommented(quote);
  if (!about.trim()) return said;
  const room = Math.min(QUOTE_MAX, Math.max(QUOTE_MIN, ITEM_MAX - said.length - 7));
  return `${said} (re "${oneLine(about, room)}")`;
}

/** One block as a request, or null when the owner wrote nothing in it. `whole` keeps a block of quotes alone. */
function request(entries, whole) {
  const raw = joined(entries);
  const quote = entries.filter(isQuote).map((e) => e.line.replace(QUOTE, '')).join('\n');
  const answer = joined(entries.filter((e) => !isQuote(e)));
  if (!uncommented(answer).trim()) {
    return whole && raw ? { h: digest(raw), text: excerpt(raw), kind: kindOf(raw) } : null;
  }
  if (!quote.trim()) return { h: digest(raw), text: excerpt(raw), kind: kindOf(raw) };
  return { h: digest(raw), text: quoted(answer, quote), kind: kindOf(answer) };
}

/**
 * The requests of an owner message: [{ h, text, kind }]. Without reply markers it is one. With them there is one per
 * reply that has an answer, after one for the text before the first marker when that is more than a greeting.
 */
export function requestsOf(text) {
  if (!text) return [];
  const lines = scan(text);
  const marks = lines.flatMap((e, i) => (!e.literal && MARKER.test(e.line) ? [i] : []));
  if (!marks.length) return [request(lines, true)].filter(Boolean);
  const before = request(lines.slice(0, marks[0]), false);
  const replies = marks.map((at, n) => request(lines.slice(at + 1, marks[n + 1] ?? lines.length), false));
  return [before?.kind === 'courtesy' ? null : before, ...replies].filter(Boolean);
}
