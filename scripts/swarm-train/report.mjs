// The record of a run for people: per forest and critic start, end and findings, how many findings were real, the red
// causes of every join and the number of remote runs. Built from the markers alone; written beside them.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readEvents, readKind, slug, writeJson } from './state.mjs';

export function report(state) {
  const events = readEvents(state);
  const at = (kind, id, pick = 'at') => {
    const found = events.filter((event) => event.kind === kind && event.id === id).map((event) => event.at).sort();
    return (pick === 'last' ? found.at(-1) : found[0]) || null;
  };
  const fixed = new Set(readKind(state, 'fixed').map((entry) => slug(entry.id)));
  const verdicts = new Map(readKind(state, 'verdict').map((entry) => [slug(entry.id), entry.verdict]));
  const count = (marker, key) => {
    const ids = (marker?.findings || []).filter((x) => x?.scenario?.trim() && x.where).map((_, i) => slug(`${key}-${i + 1}`));
    const refuted = ids.filter((id) => verdicts.get(id) === 'refuted').length;
    const real = ids.filter((id) => fixed.has(id) || verdicts.get(id) === 'real').length;
    return { findings: ids.length, real, refuted, undecided: ids.length - real - refuted };
  };
  const reviews = readKind(state, 'review');
  const built = readKind(state, 'built');
  const ids = [...new Set([...readKind(state, 'started').map((entry) => entry.id), ...built.map((entry) => entry.id)])];
  const forests = ids.filter((id) => !/^repair-/.test(id)).map((id) => {
    const review = reviews.find((entry) => entry.id === id);
    return { id, start: at('started', id), end: at('built', id, 'last'), runner: built.find((entry) => entry.id === id)?.runner || null,
      critic: { start: at('reading', id), end: at('review', id, 'last'), ...count(review, `critic-${slug(id)}`) } };
  });
  const late = readKind(state, 'finding').map((entry) => ({ id: entry.id, end: entry.at, ...count(entry, entry.id) }));
  const joins = readKind(state, 'join').sort((x, y) => (x.at < y.at ? -1 : 1)).map((entry) => {
    const causes = {};
    for (const x of entry.failures || []) causes[x.cause] = (causes[x.cause] || 0) + 1;
    return { id: entry.id, end: entry.at, head: entry.sha, merged: entry.merged || [], compiles: entry.compiles !== false, ran: entry.ran || [], failures: (entry.failures || []).length, causes };
  });
  const value = { forests, late, joins, remoteRuns: readKind(state, 'remote').length };
  writeJson(join(state, 'report.json'), value);
  const sum = (key) => [...forests.map((f) => f.critic), ...late].reduce((total, x) => total + x[key], 0);
  const cell = (text) => String(text ?? '').replace(/\|/g, '/');
  const lines = ['# Swarm train record', '',
    `${forests.length} forests, ${joins.length} joins, ${value.remoteRuns} remote runs. Findings: ${sum('findings')}, real ${sum('real')}, refuted ${sum('refuted')}, undecided ${sum('undecided')}.`, '',
    '| Forest | Start | Built | Critic start | Critic end | Findings | Real |', '|---|---|---|---|---|---|---|',
    ...forests.map((f) => `| ${[f.id, f.start, f.end, f.critic.start, f.critic.end, f.critic.findings, f.critic.real].map(cell).join(' | ')} |`), '',
    '| Join | End | Merged | Compiles | Red tests by cause |', '|---|---|---|---|---|',
    ...joins.map((j) => `| ${[j.id, j.end, j.merged.length, j.compiles ? 'yes' : 'no', Object.entries(j.causes).map(([cause, n]) => `${cause}: ${n}`).join('; ') || 'none'].map(cell).join(' | ')} |`), ''];
  writeFileSync(join(state, 'report.md'), lines.join('\n'));
  return { json: join(state, 'report.json'), text: join(state, 'report.md'), ...value };
}
