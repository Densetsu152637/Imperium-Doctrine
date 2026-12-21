import { readFileSync, readdirSync } from 'node:fs'
import { loadOrchestration, listOrchestrations } from '../../../scripts/orchestrations/contracts.mjs'

const examples = {
  'capture-rule': { rule: 'sample', repo: 'repo' },
  'validate-queue': { branches: [{ label: 'one', repo: 'repo', ref: 'main', commands: [] }] },
  'review-fix': { reportPaths: ['report'] },
  'pr-backlog-sweep': { repos: [{ name: 'sample' }] },
}

/** Exercise every contract tier and the initial dispatch of scripts without contracts. */
export function cases() {
  return readdirSync('workflows').filter(name => name.endsWith('.js')).flatMap(file => {
    const name = file.slice(0, -3)
    if (!listOrchestrations('.').includes(name)) {
      return [{ name, source: readFileSync('workflows/' + file, 'utf8'), args: examples[name] ?? {}, fixture: {} }]
    }
    const { contract, source, fixture } = loadOrchestration('.', name)
    return contract.tiers.map(tier => ({ name: name + '/' + tier, source, fixture, tier, args: { ...fixture.args, tier } }))
  })
}
