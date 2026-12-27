// Run with node --test tests/orchestrations/ratio-static.test.mjs.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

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
