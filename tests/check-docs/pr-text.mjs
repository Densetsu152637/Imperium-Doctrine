// Issue #137: parallel leaves share a temp folder, so every workflow brief for an agent that commits or opens a pull
// request must name a private channel for that text and require reading the body back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const ruleOf = (source) => /^const TEXT_RULE = '(.+)'$/m.exec(source)?.[1] ?? null;
// Scripts whose own briefs commit. Every other script that writes does so through one of these (implement-node,
// fix-round or migrate as a child workflow; the merger of swarm-roadmap commits by its own brief) or hands root a brief for a leaf, which loads the leaf rules.
const WRITERS = ['implement-node', 'fix-round', 'migrate', 'swarm-roadmap'];
const REQUIRED = [
  'standard input', 'named after the repository, pull request', 'and task', 'parallel leaves share a temp folder',
  'After every pull request create or edit, read the body back', 'report a mismatch',
];

test('each committing workflow brief carries the pull request text rule', () => {
  const rules = WRITERS.map((name) => {
    const source = read(`workflows/${name}.js`);
    const rule = ruleOf(source);
    assert.notEqual(rule, null, `${name}.js defines no TEXT_RULE`);
    for (const phrase of REQUIRED) assert.ok(rule.includes(phrase), `${name}.js: TEXT_RULE lacks "${phrase}"`);
    const uses = source.match(/\$\{TEXT_RULE\}|TEXT_RULE \+/g) ?? [];
    assert.ok(uses.length > 0, `${name}.js defines TEXT_RULE but puts it in no brief`);
    return rule;
  });
  assert.equal(new Set(rules).size, 1, 'TEXT_RULE differs between scripts');
});

test('every script that starts an implementer is covered by the rule', () => {
  const starting = readdirSync(join(root, 'workflows'))
    .filter((f) => f.endsWith('.js') && read(`workflows/${f}`).includes("agentType: 'doctrine:implementer'"))
    .map((f) => f.slice(0, -'.js'.length));
  assert.deepEqual(starting.filter((name) => !WRITERS.includes(name)), []);
});

test('the leaf rules require the channel, read-back and scoped owner', () => {
  const leaf = read('workflows/AGENTS.leaf.md');
  for (const phrase of ['by stdin or a task-named file', 'read PR bodies back, report mismatches']) {
    assert.ok(leaf.includes(phrase), `AGENTS.leaf.md lacks "${phrase}"`);
  }
  assert.match(leaf, /\[read PR bodies back, report mismatches\]\(\.\.\/skills\/git-usage\/SKILL\.md#pr-and-commit-text\)/);
});
