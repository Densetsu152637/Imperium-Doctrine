// Run with node --test tests/orchestrations/ratio-static.test.mjs.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { hash } from '../../scripts/orchestrations/trace.mjs'

const repo = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, repo), 'utf8')
const readJson = (path) => JSON.parse(read(path))

test('Ratio adapter declarations pair task entrypoints with workflow contracts', () => {
  const manifest = read('imperium-workflow.toml')
  const packages = manifest.match(/^\[ratio\.packages\]\s*\r?\n([^[]*)/m)?.[1]
  assert.ok(packages, 'Ratio package table')
  const adapters = readdirSync(new URL('orchestrations/', repo), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(new URL('orchestrations/' + entry.name + '/main.ratio', repo)))
    .map((entry) => entry.name)
  const entries = [...packages.matchAll(/^"([\w-]+)"\s*=\s*"([^"]+)"\s*$/gm)]
  assert.ok(adapters.length > 0, 'at least one workflow adapter')
  assert.deepEqual(entries.map((entry) => entry[1]).sort(), adapters.sort())
  for (const [, name, path] of entries) {
    const directory = 'orchestrations/' + name + '/'
    assert.equal(path, directory + 'main.ratio')
    assert.equal(readJson(directory + 'contract.json').name, name)
    const source = read(path)
    assert.ok(source.includes('name: "user:' + name + '"'), name + ' package identity')
    assert.match(source, /^@task\s+pub harness task\(input: TaskInput\) -> Report\s*\{/m, name)
  }
})

test('Innovate Ratio ideation prompt text matches the Claude golden for the default panel at each tier', () => {
  // This is a static render of the checked-in template for the existing fixture.
  // The golden supplies panel membership. Ratio tier selection, typed schemas,
  // judge prompts and branch execution require a recording Ratio host.
  const directory = 'orchestrations/innovate/'
  const source = read(directory + 'main.ratio')
  const golden = readJson(directory + 'trace.golden.json')
  const contract = readJson(directory + 'contract.json')
  const { args } = readJson(directory + 'fixture.json')
  const template = source.match(/let brief = ("Innovation panel, lens (?:\\.|[^"\\])*")/)?.[1]
  const context = source.match(/else \{ ("\\nContext: \{value\}") \}/)?.[1]
  const call = source.match(/adapter\.ideate\(\{[^\n]*phase: "([^"]+)", label: "([^"]+)", profile: "([^"]+)"/)
  assert.ok(template && context && call, 'expected the Ratio ideation template, context and call metadata')
  const [, phase, label, profile] = call
  const lenses = [...source.matchAll(/\{ name: "([^"]+)", lean: "([^"]+)" \}/g)]
    .map(([, name, lean]) => ({ name, lean }))
  for (const tier of contract.tiers) {
    const events = golden[tier].filter((event) => event.label.startsWith('ideate:'))
    assert.ok(events.length > 0, 'expected ideation events at tier ' + tier)
    const names = new Set(events.map((event) => event.label))
    const panel = lenses.filter((lens) => names.has(label.replace('{lens.name}', lens.name)))
    assert.equal(panel.length, events.length, 'panel membership at tier ' + tier)
    for (const lens of panel) {
      const event = events.find((row) => row.label === label.replace('{lens.name}', lens.name))
      const fields = {
        'lens.name': lens.name,
        'lens.lean': lens.lean,
        'a.problem': args.problem,
        context_line: JSON.parse(context).replace('{value}', args.context),
        count: args.ideas,
        others: panel.filter((other) => other !== lens).map((other) => other.name).join(', '),
      }
      const prompt = JSON.parse(template).replace(/\{([^{}]+)\}/g, (token, key) => {
        assert.ok(Object.hasOwn(fields, key), 'unsupported Ratio interpolation ' + token)
        return fields[key]
      })
      assert.equal(event.phase, phase, event.label)
      assert.equal(event.profile, 'doctrine:' + profile, event.label)
      assert.equal(hash(prompt), event.promptHash, 'tier ' + tier + ' ' + event.label)
    }
  }
})
