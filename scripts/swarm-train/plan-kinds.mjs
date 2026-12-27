// What a finding of the plan review does (skill swarm, train.md): it holds its forest back, or it is a remark that travels
// to the builder. The script decides by the closed list, never the critic's word alone.
import { readKind } from './state.mjs';

// swarm-train:kinds:begin (the same text in workflows/plan-check.js; swarm-roadmap.js holds what it needs of it)
export const BLOCKS = {
  'cannot-build': 'a builder would fail, or build the wrong thing, with this text',
  collision: 'two forests would collide in the same thing or both build it: another forest owns the file, or no order stands between them',
  impossible: 'an acceptance item cannot be met, or contradicts another',
  'no-item': 'something the node promises has no acceptance item at all',
  'missing-dependency': 'it depends on work that does not exist or is missing from the graph',
  'security-mark': 'a needed security mark is missing',
};
/** A finding without a kind is of the older form, where each one was a stop. */
export const isBlock = (x) => typeof x === 'string' || !x?.kind || (x.kind === 'blocks' && Object.hasOwn(BLOCKS, x.line) && Boolean(x.failure?.trim()));
export const wordsOf = (x) => (typeof x === 'string' ? x : [x.text, x.failure && x.failure !== x.text ? `(${x.line ? `${x.line}: ` : ''}${x.failure})` : ''].filter(Boolean).join(' '));
// swarm-train:kinds:end

/** New remarks of one critic on one node; more are left out. */
const MOST = 3;
const flat = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** What a verdict was given for, kept so that the next critic hears what changed. */
export const partsOf = (n) => ({ title: n.title, scope: n.brief || '', repo: n.repo, forest: n.forest || '', security: n.security, paths: [...n.paths || []].sort(), depends: [...n.deps || []].sort(), acceptance: n.acceptance });
/** The parts of `now` that differ from `seen`, in the words a finding uses in `about`; null when nothing is known. */
export function changesOf(seen, now) {
  if (!seen) return null;
  const changed = Object.keys(now).filter((key) => key !== 'acceptance' && JSON.stringify(now[key]) !== JSON.stringify(seen[key]));
  now.acceptance.forEach((item, i) => { if (!seen.acceptance.includes(item)) changed.push(`item ${i + 1}`); });
  const gone = seen.acceptance.filter((item) => !now.acceptance.includes(item));
  return { changed, gone };
}
const aboutOf = (text) => {
  const item = /^(?:acceptance )?(?:item )?#?(\d+)/i.exec(flat(text));
  return item ? `item ${item[1]}` : flat(text).toLowerCase();
};
/** Whether a remark speaks of text that is as it was when a critic last read it. */
const onOldText = (x, changes) => Boolean(changes) && !changes.changed.includes(aboutOf(x.about));

export const blocksOf = (marker) => (marker?.findings || []).filter(isBlock);
const remarksIn = (marker) => (marker?.findings || []).filter((x) => !isBlock(x));
/** Remarks that still speak of present text stay when a node is reviewed again. */
export const keptRemarks = (marker, now) => {
  const changes = changesOf(marker?.parts, now);
  return remarksIn(marker).filter((x) => changes && onOldText(x, changes));
};

/** The findings of one verdict as they are stored, and how many remarks were left out. */
export function sorted(list, { changes, earlier }) {
  const found = [];
  let dropped = 0;
  let count = 0;
  for (const x of list) {
    if (typeof x === 'string') { if (x.trim()) found.push(x); continue; }
    const text = flat(x?.text) || flat(x?.failure);
    if (!text) continue;
    const more = { ...(flat(x.line) ? { line: flat(x.line) } : {}), ...(flat(x.failure) ? { failure: flat(x.failure) } : {}), ...(flat(x.about) ? { about: flat(x.about) } : {}), text };
    if (isBlock(x)) { found.push({ ...(x.kind ? { kind: 'blocks' } : {}), ...more }); continue; }
    // What was a stop before and is none by the list is kept as a remark, never lost.
    const repeated = Boolean(x.earlier) && earlier;
    if (!repeated && (onOldText(x, changes) || (x.kind === 'remark' && ++count > MOST))) { dropped++; continue; }
    found.push({ kind: 'remark', ...more });
  }
  return { found, dropped };
}
/** Two lists without a finding that both hold. */
export const joined = (one, two) => [...new Map([...one, ...two].map((x) => [wordsOf(x), x])).values()];

/** The remarks of a node by the ids a builder answers. */
const numbered = (entry) => remarksIn(entry).map((x, i) => ({ id: `${entry.id} R${i + 1}`, text: wordsOf(x) }));
/** { forest, id, text, answer } of every remark of the plan, or of the named nodes or forests; answers from the built markers. */
export function remarksOf(state, { for: wanted } = {}) {
  const names = String(wanted || '').split(',').map((id) => id.trim()).filter(Boolean);
  const answers = new Map(readKind(state, 'built').flatMap((mark) => (mark.remarks || []).filter((x) => x?.id && flat(x.answer)).map((x) => [flat(x.id).toLowerCase(), flat(x.answer)])));
  return readKind(state, 'planned').filter((entry) => entry.verdict !== 'waiting' && (!names.length || names.includes(entry.id) || names.includes(entry.forest)))
    .flatMap((entry) => numbered(entry).map((x) => ({ forest: entry.forest, ...x, answer: answers.get(x.id.toLowerCase()) || '' })));
}
/** The remarks a built forest left without an answer. swarm-roadmap.js writes the same finding from the builder's reply. */
export const unansweredOf = (state, forest) => remarksOf(state, { for: forest }).filter((x) => x.forest === forest && !x.answer).map((x) => x.id);
export const unansweredFinding = (id, forest, where) => ({ id: `remark-${id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, severity: 'low', where, scenario: `remark ${id} of the plan review has no answer`, fix: 'cover the case, or say why it does not belong to the promise', test: 'the answer', forest });
