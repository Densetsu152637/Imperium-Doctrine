// Run with node --test tests/orchestrations/ratio-packages.test.mjs.
import '../sandbox-home.mjs';
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SUPPORT, checkPackages, packagesOf } from '../../.github/ratio-packages.mjs'

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
const LIBRARY = ['implement-node', 'innovate', 'migrate', 'research', 'review-changes', 'swarm-review', 'swarm-roadmap', 'triage-ci']

test('the manifest lists every library package', () => {
  const rows = packagesOf(read('imperium-workflow.toml'))
  assert.ok(rows.ok, rows.error)
  assert.deepEqual(rows.value.map(({ name }) => name).sort(), [...LIBRARY, SUPPORT].sort())
  for (const { name, dir } of rows.value.filter((row) => row.name !== SUPPORT)) assert.equal(dir, 'orchestrations/' + name)
})

test('the merging packages declare the critic obligation', () => {
  for (const name of ['implement-node', 'swarm-roadmap']) {
    assert.match(read('orchestrations/' + name + '/main.ratio'),
      /^obligation before\(agents\.merge\) requires critic_converged\(verdicts\)\r?$/m, name)
  }
})

test('a missing or malformed table is refused', () => {
  for (const text of ['', '[ratio.packages]\n', '[ratio.packages]\nwf_support = "ratio/wf_support/main.ratio"\n',
    '[ratio.packages]\nmigrate = "orchestrations/migrate/main.ratio"\n',
    '[ratio.packages]\nwf_support = "ratio/wf_support/main.ratio"\nmigrate = "elsewhere"\n']) {
    assert.equal(packagesOf(text).ok, false, text)
  }
})

test('a failed command or a package with no passing test is reported', () => {
  const rows = [{ name: SUPPORT, dir: 's' }, { name: 'a', dir: 'a' }]
  const good = { status: 0, stdout: '{"passed":1,"failed":0}' }
  const problems = (check, result) => checkPackages(rows, ([command]) => (command === 'check' ? check : result))
  assert.deepEqual(problems(good, good), [])
  for (const [check, result] of [[{ status: 1 }, good], [good, { status: 1 }], [good, { status: null }],
    [good, { status: 0, stdout: '{"passed":0,"failed":0}' }], [good, { status: 0, stdout: 'not json' }]]) {
    assert.equal(problems(check, result).length, 1)
  }
})

test('a regex quantifier sits in a raw string, where Ratio does not interpolate it', () => {
  const rows = packagesOf(read('imperium-workflow.toml'))
  assert.ok(rows.ok, rows.error)
  for (const { dir } of rows.value) {
    const source = read(dir + '/main.ratio')
    for (const [literal] of source.matchAll(/r?"\^[^"\n]*\{\d+(,\d*)?\}[^"\n]*"/g)) assert.ok(literal.startsWith('r"'), dir + ': ' + literal)
  }
})
