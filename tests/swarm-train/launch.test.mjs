// A plan through the real commands: reviewed, recorded, launched, and the written copy started. The engine has to see the
// content that the tool saw, whatever the plan says or leaves out.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const base = mkdtempSync(join(tmpdir(), 'swarm-launch-'));
after(() => rmSync(base, { recursive: true, force: true }));
const path = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
const ENGINE = path('workflows/swarm-roadmap.js');
let count = 0;
const put = (value) => { const file = join(base, `f-${++count}.json`); writeFileSync(file, JSON.stringify(value)); return file; };
const node = (id, more = {}) => ({ id, title: `Title of ${id}`, repo: 'alpha', status: 'pending', deps: [], acceptance: [`${id} works`], paths: [`${id}.js`], security: false, ...more });
const start = (script, args, workflow = null, agent = () => assert.fail('no agent')) => new Function('args', 'agent', 'parallel', 'pipeline', 'phase', 'log', 'budget', 'workflow',
  `return (async () => {${readFileSync(script, 'utf8').replace('export const meta', 'const meta')}})()`)(args, agent, null, null, () => {}, () => {}, {}, workflow);

/** Reviews `nodes`, records a pass for each, and launches the plan as `changed` leaves it. */
function launched(nodes, changed = nodes) {
  const state = join(base, `state-${++count}`);
  const tool = (...args) => JSON.parse(execFileSync(process.execPath, [path('scripts/swarm-train.mjs'), ...args, '--state', state], { encoding: 'utf8' }));
  const plan = put({ nodes });
  const closed = tool('plan-review', 'close', plan);
  const { batch, parts } = closed.close || closed;
  const recorded = tool('plan-review', 'record', put({ result: { records: parts.map(({ part, nodes: due }) => ({ batch, kind: 'part', part, fixes: [], verdicts: due.map(({ id, demand }) => ({ id, demand, verdict: 'pass', findings: [] })) })) } }));
  assert.equal(recorded.passed, nodes.length, JSON.stringify(recorded));
  writeFileSync(plan, JSON.stringify({ nodes: changed }));
  return { script: tool('launch', plan, '--script', ENGINE, '--out', join(state, 'launch.js')).scriptPath, inline: tool('nodes', plan) };
}
const held = async (script, args) => {
  const { review, status } = await start(script, { measure: true, ...args });
  assert.equal(status, 'measured');
  return review;
};

const BRIEFS = { 'no brief': {}, 'a null brief': { brief: null }, 'a brief that repeats the title': { brief: 'Title of a' }, 'a brief of its own': { brief: 'Build it well.' }, 'an empty brief': { brief: '' } };
for (const [name, more] of Object.entries(BRIEFS)) test(`a reviewed node with ${name} starts, and one changed after its review is held`, async () => {
  const nodes = [node('a', more), node('b', { brief: 'Another one.' })];
  const same = launched(nodes);
  assert.deepEqual((await held(same.script)).held, []);
  assert.deepEqual((await held(ENGINE, { nodes: same.inline.nodes, planReview: same.inline.planReview })).held, [], 'the arguments that `nodes` prints say the same');
  for (const change of [{ title: 'Another title' }, { brief: 'Another brief' }, { acceptance: ['more'] }]) {
    const after_ = launched(nodes, [{ ...nodes[0], ...change }, nodes[1]]);
    const { held: list } = await held(after_.script);
    assert.deepEqual(list.map((x) => x.forest), ['a'], JSON.stringify(change));
    assert.match(JSON.stringify(list), /changed after its plan review/);
  }
});

test('a brief added, or taken away, after the review holds the node, also when it only repeats the title', async () => {
  for (const [before, now] of [[{}, { brief: 'Title of a' }], [{ brief: 'Title of a' }, {}], [{ brief: 'Own.' }, {}]]) {
    assert.deepEqual((await held(launched([node('a', before)], [node('a', now)]).script)).held.map((x) => x.forest), ['a'], JSON.stringify([before, now]));
  }
});

test('a builder gets the title where the plan has no brief', async () => {
  for (const more of [{}, { brief: 'Title of a' }]) {
    const briefs = [];
    await start(launched([node('a', more)]).script, {}, async (_, input) => { briefs.push(input.brief); return null; }, async () => null);
    assert.match(briefs[0], /^Title of a/);
    assert.doesNotMatch(briefs[0], /undefined|null/);
  }
});
