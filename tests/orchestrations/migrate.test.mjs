import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runWorkflow } from '../../scripts/orchestrations/trace.mjs';
import { root } from './library.mjs';

const source = readFileSync(join(root, 'workflows/migrate.js'), 'utf8');
const transform = 'Rename readItem to loadItem in catalog and stock';
const catalog = {
  files: [
    'catalog/src/read-item.js',
    'catalog/src/product-card.js',
    'catalog/tests/read-item.test.js',
    'catalog/docs/items.md',
  ],
  report: 'Catalog worktree committed revision 1a1a1a1.',
  validation: 'Catalog revision 1a1a1a1 passes tests, docs and caller checks.',
};
const stock = {
  files: [
    'stock/src/read-item.js',
    'stock/src/reorder.js',
    'stock/tests/read-item.test.js',
    'stock/docs/items.md',
  ],
  report: 'Stock worktree committed revision 2b2b2b2.',
  validation: 'Stock revision 2b2b2b2 passes tests, docs and caller checks.',
};
const integration = 'Both revisions reviewed together with no remaining readItem references.';
const replies = {
  inventory: { sets: [catalog.files, stock.files], report: 'Independent catalog and stock call sites.' },
  'write:1': { passed: true, report: catalog.report },
  'write:2': { passed: true, report: stock.report },
  'validate:1': { passed: true, report: catalog.validation },
  'validate:2': { passed: true, report: stock.validation },
  residue: { passed: true, report: 'Independent search found no old references.' },
  integration: { passed: true, report: integration },
};

async function migrate({ tier = 2, overrides = {} } = {}) {
  const responses = { ...replies, ...overrides };
  const prompts = new Map();
  const run = await runWorkflow({
    source,
    args: { transform, tier },
    tier,
    dispatch(prompt, { label }) {
      assert.ok(Object.hasOwn(responses, label), `Unexpected agent call: ${label}`);
      prompts.set(label, prompt);
      return responses[label];
    },
  });
  assert.equal(run.error, null);
  assert.deepEqual(run.children, [], 'migration delegates no side effects to child workflows');
  assert.equal(run.result.pushed, false);
  return { ...run, prompts };
}

function briefData(prompt) {
  const start = prompt.indexOf('{');
  assert.ok(start >= 0, 'the brief includes structured scope or evidence');
  return JSON.parse(prompt.slice(start));
}

test('migrate gives each call-site set one worktree writer and an independent validator before union review', async () => {
  const { result, trace, prompts } = await migrate();
  assert.deepEqual(trace.map(({ phase }) => phase), [
    'Inventory', 'Transform', 'Transform', 'Validate', 'Validate', 'Integration',
  ]);
  assert.deepEqual(trace.filter(({ isolation }) => isolation !== null).map(({ label, profile, isolation }) => ({
    label, profile, isolation,
  })), [
    { label: 'write:1', profile: 'doctrine:implementer', isolation: 'worktree' },
    { label: 'write:2', profile: 'doctrine:implementer', isolation: 'worktree' },
  ]);
  assert.equal(trace[0].profile, 'doctrine:explorer');
  const inventoryPrompt = prompts.get('inventory');
  assert.match(inventoryPrompt, /\bread only\b/i);
  for (const evidence of [/\bcall sites\b/i, /\btests\b/i, /\bdocs\b/i, /\bcallers\b/i]) {
    assert.match(inventoryPrompt, evidence);
  }

  for (const [label, partition] of [['1', catalog], ['2', stock]]) {
    const writerPrompt = prompts.get(`write:${label}`);
    assert.deepEqual(briefData(writerPrompt), { transform, files: partition.files });
    assert.match(writerPrompt, /\bcommit\b.*\blocally\b/i);

    const validatorLabel = `validate:${label}`;
    assert.equal(trace.find(({ label }) => label === validatorLabel)?.profile, 'doctrine:validator');
    const validatorPrompt = prompts.get(validatorLabel);
    assert.match(validatorPrompt, /\bread only\b/i);
    assert.deepEqual(briefData(validatorPrompt), { transform, files: partition.files, claim: partition.report });
    for (const evidence of [/\bcommits\b/i, /\btests\b/i, /\bdocs\b/i, /\bcallers\b/i]) {
      assert.match(validatorPrompt, evidence);
    }
  }

  assert.equal(trace.at(-1).profile, 'doctrine:critic');
  const criticPrompt = prompts.get('integration');
  assert.match(criticPrompt, /\bread only\b/i);
  assert.match(criticPrompt, /\ball proposed diffs together\b/i);
  assert.match(criticPrompt, /\bevery old reference\b/i);
  assert.deepEqual(briefData(criticPrompt), {
    transform, partitions: [catalog, stock], remaining: [], residual: '',
  });
  assert.deepEqual(result, {
    partitions: [catalog, stock], remaining: [], integration, verified: true, pushed: false, problem: '',
  });

  for (const prompt of prompts.values()) {
    assert.match(prompt, /\bno\b[^.!?]*\bremote writes\b/i);
    assert.match(prompt, /\bno\b[^.!?]*\bPRs\b/i);
    assert.match(prompt, /\bno\b[^.!?]*\bmerges\b/i);
  }
});

const failures = [
  { name: 'a failed writer', label: 'write:1', reply: { passed: false, report: 'Catalog worktree could not commit.' } },
  { name: 'a failed validator', label: 'validate:1', reply: { passed: false, report: 'Catalog caller still uses readItem.' } },
  { name: 'a validator without evidence', label: 'validate:1', reply: { passed: true, report: '  ' } },
  { name: 'failed union review', label: 'integration', reply: { passed: false, report: 'Combined changes still conflict.' } },
  { name: 'failed residual search', label: 'residue', tier: 3, reply: { passed: false, report: 'Stock examples still use readItem.' } },
];

for (const { name, label, reply, tier } of failures) {
  test(`migrate withholds verification after ${name} and retains successful sibling evidence`, async () => {
    const { result, trace, prompts } = await migrate({ tier, overrides: { [label]: reply } });
    assert.equal(result.verified, false);
    assert.match(result.problem, /incomplete|failed/i);
    assert.deepEqual(result.partitions.find(({ files }) => files.includes(stock.files[0])), stock);
    assert.equal(trace.at(-1).label, 'integration');

    if (label === 'residue') {
      assert.equal(briefData(prompts.get('integration')).residual, reply.report);
    }
  });
}
