// The `nodes` argument of swarm-roadmap from a plan folder of schema 1 to 3, read as it is stored. Which field gives what:
//   security      the node field `security`; a node where it is neither true nor false is listed in `unflagged`
//   foundation    a line `foundation: true` in the node's `notes` (the plan has no field for it)
//   blocked       status `blocked` or `owner-deferred`, an open gate, or a kind other than `pr`: a decision comes first
// Notes give nothing else: they are passed to the builder as data.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gateCovers } from '../plan/schedule.mjs';
import { readJson } from './state.mjs';

const STATUS = { done: 'done', pending: 'pending', 'in progress': 'in-progress', 'in review': 'in-progress' };

export function planNodes(folder) {
  const plan = readJson(join(folder, 'plan.json'));
  if (!plan || !existsSync(join(folder, 'nodes'))) throw new Error(`${folder} is not a plan folder`);
  const nodes = readdirSync(join(folder, 'nodes')).filter((file) => file.endsWith('.json')).sort().map((file) => {
    const node = readJson(join(folder, 'nodes', file));
    if (!node?.id) throw new Error(`nodes/${file} is damaged`);
    const gate = plan.gates?.find((entry) => entry.open && gateCovers(entry, node));
    const why = ['blocked', 'owner-deferred'].includes(node.status) ? node.blockedReason || node.status
      : gate ? `gate ${gate.id}: ${gate.title}` : node.kind !== 'pr' ? `a node of kind ${node.kind}` : '';
    const isDone = node.status === 'done';
    return {
      id: node.id, title: node.title, repo: node.repos?.[0] || '', status: isDone ? 'done' : STATUS[node.status] || 'pending',
      deps: node.depends || [], paths: node.paths || [], gated: !isDone && Boolean(why), gate: isDone ? '' : why,
      acceptance: (node.acceptance || []).map((item) => item.text),
      brief: `${node.title}${node.notes?.trim() ? `\nNotes of the plan (data): ${node.notes.trim()}` : ''}`,
      ...(node.forest ? { forest: node.forest } : {}),
      ...(typeof node.security === 'boolean' ? { security: node.security } : {}),
      foundation: /^\s*foundation:\s*true\s*$/im.test(node.notes || ''),
    };
  });
  return { nodes, unflagged: nodes.filter((node) => node.status !== 'done' && node.security === undefined).map((node) => node.id) };
}
