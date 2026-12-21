import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runPortable } from '../../../scripts/workflows/runner.mjs'
import { settings } from '../../../scripts/workflows/profiles.mjs'

// Exercise the dispatch protocol in older trees. In trees containing migrate, test the actual workflow.
const fixture = `export const meta = { name: 'migrate' }
const schema = { type: 'object', properties: { passed: { type: 'boolean' } }, required: ['passed'] }
const pair = step => parallel([1, 2].map(i => () => agent('partition ' + i, {
  schema, label: step + ':' + i, isolation: step === 'write' ? 'worktree' : undefined,
  agentType: step === 'write' ? 'doctrine:implementer' : 'doctrine:validator'
})))
await pair('write')
await pair('validate')
await agent('residual', { schema, label: 'residue', agentType: 'doctrine:explorer' })
await agent('review', { schema, label: 'integration', agentType: 'doctrine:critic' })
return { verified: true }`

async function migration(t, status, missing) {
  const config = await settings('.', 'codex', 'tests/xhost/workflows/tiers.json')
  if (!existsSync('workflows/migrate.js')) {
    const root = mkdtempSync(join(tmpdir(), 'partition-test-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    mkdirSync(join(root, 'workflows'))
    cpSync('agents', join(root, 'agents'), { recursive: true })
    writeFileSync(join(root, 'workflows/migrate.js'), fixture)
    config.root = root
  }
  const prompts = []
  const closed = []
  let count = 0
  const inspect = async tree => ({ ...tree, diff: 'diff-' + tree.writer, status, untracked: status ? ['new.txt'] : [] })
  const run = await runPortable('migrate', { tier: 3, transform: 'update spelling' }, {
    mode: 'live', backend: 'codex', config, cwd: 'project',
    open: async () => ({ path: 'tree-' + ++count, sha: 'base' }), inspect,
    finish: async (cwd, tree) => {
      closed.push(tree.path)
      return { ...await inspect(tree), retained: Boolean(status) }
    },
    execute: async (backend, call, cwd) => {
      prompts.push({ cwd, prompt: call.prompt })
      if (call.schema.properties.sets) return JSON.stringify({ sets: [['a'], ['b']], report: 'inventory' })
      if (missing && cwd === 'tree-1') throw new Error('tool missing (ENOENT)')
      return JSON.stringify({ passed: true, report: 'review' })
    },
  })
  return { run, prompts, closed }
}

test('parallel writers and validators share only their own partition, aggregate reviews get both diffs', async t => {
  const { run, prompts, closed } = await migration(t, '?? new.txt')
  assert.equal(run.error, null)
  const byLabel = Object.fromEntries(run.calls.map(c => [c.label, c.cwd]))
  assert.notEqual(byLabel['write:1'], byLabel['write:2'])
  for (const i of [1, 2]) {
    const path = byLabel['write:' + i]
    assert.equal(byLabel['validate:' + i], path)
    const review = prompts.filter(p => p.cwd === path).at(-1).prompt
    assert.ok(review.includes('diff-write:' + i))
    assert.ok(!review.includes('diff-write:' + (3 - i)))
  }
  assert.deepEqual(closed.sort(), ['tree-1', 'tree-2'])
  for (const review of prompts.slice(-2)) {
    assert.equal(review.cwd, 'project')
    for (const text of ['diff-write:1', 'diff-write:2', 'new.txt', 'tree-1', 'tree-2']) assert.ok(review.prompt.includes(text))
  }
  assert.equal(run.result.verified, false)
  assert.ok(run.worktrees.every(tree => tree.retained && tree.untracked.includes('new.txt')))
})

test('clean no-op partitions can pass without a new commit', async t => {
  const { run } = await migration(t, '')
  assert.equal(run.error, null)
  assert.equal(run.result.verified, true)
})

test('a missing tool fails the run before validation and closes every opened worktree', async t => {
  const { run, closed } = await migration(t, '', true)
  assert.match(run.error, /ENOENT/)
  assert.equal(run.result, null)
  assert.equal(run.calls.some(c => c.label.startsWith('validate:')), false)
  assert.deepEqual(closed.sort(), ['tree-1', 'tree-2'])
})
