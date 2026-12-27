// An implementer that works under a plan claim records what it leaves open on its node (`update --open`); the result
// gate names, once, the `gaps` and handover `open` entries it did not record. Silent without a claim in the brief,
// with a plan tool that lacks the command, and on any error.
import fs from 'node:fs';
import { str } from './hook-io.mjs';
import { subagentTranscriptCandidates } from './result-block.mjs';
import { hasReview, isOpenPoint, openCommand } from './review-tool.mjs';
import { toolCalls } from './transcript-calls.mjs';

const MAX_NAMED = 8;
const CLAIM = /\bplan claim\b|\bclaim (?:renew|end)\b/i;
const flat = (text) => text.replace(/\s+/g, ' ').trim();

function entries(result) {
  const list = [
    ...(Array.isArray(result?.gaps) ? result.gaps : []),
    ...(Array.isArray(result?.handover?.open) ? result.handover.open.map((o) => o?.item ?? o) : []),
  ];
  return [...new Set(list.filter((v) => typeof v === 'string').map(flat).filter(Boolean))];
}

/** The brief: every user record before the first reply. A workflow may relay the user's request before the task. */
function brief(file) {
  const texts = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const role = rec?.message?.role ?? rec?.type;
    if (role === 'assistant') break;
    if (role !== 'user') continue;
    const content = rec.message?.content ?? '';
    texts.push(Array.isArray(content) ? content.map((c) => str(c?.text)).join('\n') : str(content));
  }
  return texts.join('\n');
}

export function openPointNote(input, result, env) {
  try {
    const points = entries(result);
    if (!points.length) return '';
    const file = subagentTranscriptCandidates(input).find((f) => fs.existsSync(f));
    if (!file) return '';
    const text = brief(file);
    const implementer = str(input.agent_type) === 'doctrine:implementer' || /Profile:\s*implementer/i.test(text);
    if (!implementer || !CLAIM.test(text)) return '';
    // A refused or failed command recorded nothing.
    const recorded = toolCalls(file, { sidechain: true }).filter((c) => c.ok).map((c) => str(c.input?.command)).filter(isOpenPoint);
    const missing = points.filter((p) => !recorded.some((c) => flat(c).includes(p)));
    if (!missing.length || !hasReview(env)) return '';
    const named = missing.slice(0, MAX_NAMED).map((p) => `"${p.slice(0, 120)}"`).join(', ');
    const more = missing.length > MAX_NAMED ? ` and ${missing.length - MAX_NAMED} more` : '';
    return `Not recorded on your plan node: ${named}${more}. Record each with ${openCommand(env)} (guides/plan-claim.md), then hand back again.`;
  } catch {
    return '';
  }
}
