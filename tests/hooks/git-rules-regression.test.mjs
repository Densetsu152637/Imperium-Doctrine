// Regression guard for the git guard's analysis. fixtures/git-rules-regression.json holds 2,500 seeded, deny-heavy
// command lines (git subcommands with abbreviated and obfuscated options, wrappers, nested shells, publish and
// infrastructure tools, heredocs and noise) with the decision the guard gave for each in a fixed context. The sample
// was captured from the implementation that was verified identical to the pre-refactor one; any change to a decision
// fails here. Regenerate only for an intended rule change, and review the diff of decisions.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGitCommand } from '../../scripts/hooks/lib/git-rules.mjs';

const { ctxs, cases } = JSON.parse(readFileSync(new URL('./fixtures/git-rules-regression.json', import.meta.url), 'utf8'));

/** Evaluation context for fixture context `c`: repository queries answer from the fixture, not from git. */
const contextFor = (c, shell) => ({
  shell,
  isLeaf: c.isLeaf,
  cwd: '/w',
  intakeMessage: c.intake,
  headIsPushed: () => c.pushed,
  headIsAncestorOf: () => c.ff,
  refIsTag: () => c.tag,
});

test('git rules: seeded sample keeps its recorded decisions', () => {
  const changed = [];
  for (const [cmd, shell, ci, expected] of cases) {
    const got = evaluateGitCommand(cmd, contextFor(ctxs[ci], shell));
    if (JSON.stringify(got) !== JSON.stringify(expected)) changed.push({ cmd, shell, expected, got });
  }
  assert.deepEqual(changed.slice(0, 3), [], `${changed.length} of ${cases.length} decisions changed`);
});

test('git rules: the sample covers deny, ask and allow decisions', () => {
  const kinds = new Set(cases.map(([, , , r]) => (r ? `${r.level}:${r.rule}` : 'none')));
  for (const k of ['none', 'ask:publish', 'ask:infra-apply', 'deny:force-push', 'deny:no-verify', 'deny:hooks-path', 'deny:rewrite-pushed', 'deny:leaf-push', 'deny:intake']) {
    assert.ok(kinds.has(k), `sample lacks ${k}`);
  }
});
