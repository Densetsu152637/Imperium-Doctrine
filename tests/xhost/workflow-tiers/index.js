const assert = require('node:assert/strict')
const { test } = require('node:test')
const baseline = require('./models.json')

test('generated fallback is current and model selections match the pre-lift baseline', async () => {
  const { syncBlocks } = await import('../../../scripts/workflows/tiers.mjs')
  const { cases } = await import('./cases.mjs')
  const { runWorkflow } = await import('../../../scripts/orchestrations/runtime.mjs')
  assert.deepEqual(syncBlocks('--check'), [])
  const inputs = cases()
  assert.deepEqual(inputs.map(input => input.name).sort(), Object.keys(baseline).sort())
  for (const input of inputs) {
    const body = input.source.replace(/\/\/ doctrine:tiers:begin[\s\S]*?\/\/ doctrine:tiers:end/, '')
    assert.doesNotMatch(body, /['"](haiku|sonnet|opus)['"]/)
    for (const tiers of [undefined, { economy: 'small', specialist: 'middle', frontier: 'large' }]) {
      const models = []
      const run = await runWorkflow({ ...input, tiers, observe: o => models.push(o.model ?? null) })
      assert.equal(run.error, null, input.name + ' ' + run.error)
      const expected = baseline[input.name].map(model => tiers && model
        ? tiers[{ haiku: 'economy', sonnet: 'specialist', opus: 'frontier' }[model]] : model)
      assert.deepEqual(models, expected, input.name)
    }
  }
})
