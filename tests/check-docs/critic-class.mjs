// The critic names the whole defect class, separates old faults, questions the brief and asks for a decision at
// round 3; the root side records that decision, states a legitimate case and triages when a release train leaves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const words = (p) => read(p).split(/\s+/).filter(Boolean).length;
const has = (p, ...phrases) => {
  const text = read(p);
  for (const phrase of phrases) assert.ok(text.includes(phrase), `${p} lacks "${phrase}"`);
};
const lacks = (p, ...phrases) => {
  const text = read(p);
  for (const phrase of phrases) assert.ok(!text.includes(phrase), `${p} still says "${phrase}"`);
};

test('the critic profile carries the class, pre-existing, brief and round-3 rules without growing', () => {
  has('agents/critic.md',
    'name its class, search the artifact for every instance and say how',
    'mark faults older than the change `pre-existing`',
    'Challenge the brief too: a rule that refuses needs a legitimate case that was run',
    'On a third accepted round in one class, ask root for a redesign, a weaker promise or a smaller scope');
  lacks('agents/critic.md', 'read primary evidence', 'Preserve unresolved disagreements');
  assert.ok(words('agents/critic.md') <= 275, `agents/critic.md has ${words('agents/critic.md')} words`);
});

test('the improvement-round rule is complete in its owner, and the critic still links it', () => {
  has('skills/review-gates/critic-rounds.md',
    'at most 3 ranked in-scope improvements', 'each with expected benefit, cost, added risk',
    'out-of-scope suggestions separately', 'separately from defects', 'never present an improvement as a defect');
  has('agents/critic.md', 'improvement and Innovator rounds follow [critic rounds](');
});

test('review gates decide on round 3, keep old faults out of the gate and keep unfixed security faults private', () => {
  const p = 'skills/review-gates/SKILL.md';
  has(p,
    'third accepted round in one defect class, root decides before further fixes',
    'a redesign, a weaker promise or a smaller scope', 'records the decision with its reason',
    'becomes an issue and does not hold the gate, unless the change makes it reachable or worse',
    'private record, never a public issue',
    'one legitimate case per target system', '`not measured`', '`if this blocks the goal, stop and report`',
    'weaker promise would do',
    'When a release train leaves, or at close,');
  lacks(p, 'There is no fixed round limit; preferences', 'Every third round');
  assert.ok(words(p) <= 3038, `${p} has ${words(p)} words`);
});

test('the brief template and the learning guide carry their side', () => {
  has('templates/subagent-brief.md', 'purpose', 'one legitimate case per target system', '`not measured`', '`if this blocks the goal, stop and report`');
  has('learning/README.md', 'when a release train leaves, or at close', 'archive is the mark');
});
