const assert = require('node:assert/strict')
const { test } = require('node:test')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')
const { readdirSync } = require('node:fs')

const backend = import('../../../scripts/workflows/backend.mjs')
const runner = import('../../../scripts/workflows/runner.mjs')
const profiles = import('../../../scripts/workflows/profiles.mjs')
const call = { model: 'flash', effort: 'low', prompt: 'prompt', schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } }
const tiers = join(__dirname, 'tiers.json')
const expectedCalls = require('../workflow-tiers/models.json')
const nodeArgs = { id: 'example', brief: 'Implement the example', acceptance: ['check the example'], branch: 'example' }

function cli(...args) {
  const result = spawnSync(process.execPath, ['scripts/workflows/run.mjs', ...args], {
    encoding: 'utf8', env: { ...process.env, DOCTRINE_TIERS: tiers },
  })
  assert.equal(result.status, 0, result.stderr + result.stdout.slice(0, 150))
  return JSON.parse(result.stdout)
}

test('offline command checks every contract and loads all remaining scripts', () => {
  const { checked } = cli('--backend', 'fake', '--all')
  assert.deepEqual(checked.map(x => x.name).sort(), readdirSync('workflows').filter(x => x.endsWith('.js')).map(x => x.slice(0, -3)).sort())
  assert.equal(checked.filter(x => x.golden).length, readdirSync('orchestrations', { withFileTypes: true }).filter(x => x.isDirectory()).length)
})

test('offline replay follows the parent fixture through its child result', () => {
  const run = cli('capture-rule', '--backend', 'fake')
  assert.deepEqual(run.calls.map(call => call.label), ['locate', 'audit'])
  assert.equal(run.result.commit, 'abc1234')
  assert.equal(run.result.verified, true)
})

test('shell-free commands use the host sandbox and structured output flags', async () => {
  const { command } = await backend
  assert.deepEqual(command('codex', call, 'private'), ['codex', 'exec', '--json', '--sandbox', 'workspace-write',
    '--model', 'flash', '-c', 'model_reasoning_effort="low"', '--output-schema', join('private', 'schema.json'),
    '-o', join('private', 'result.json'), '-'])
  assert.deepEqual(command('antigravity', call), ['agy', '--model', 'flash', '--output-format', 'json', '--json-schema', JSON.stringify(call.schema), '-p', 'prompt'])
  assert.deepEqual(command('gemini-cli', call), ['gemini', '--model', 'flash', '--output-format', 'json', '-p', 'prompt'])
})

test('each host maps both inherited and explicit calls on all scripts through user overrides', async () => {
  const { cases } = await import('../workflow-tiers/cases.mjs')
  const { runPortable } = await runner
  const { settings } = await profiles
  const hosts = readdirSync('hosts', { withFileTypes: true }).filter(x => x.isDirectory())
  for (const host of hosts) {
    const config = await settings('.', host.name, tiers)
    for (const input of cases()) {
      const run = await runPortable(input.name.split('/')[0], input.args, { mode: 'fake', config })
      assert.equal(run.error, null, input.name + ' ' + run.error)
      assert.equal(run.calls.length, expectedCalls[input.name].length, input.name)
      for (const record of run.calls) assert.equal(record.model, require('./tiers.json')[record.tier].model)
    }
  }
})

test('dry run prints every fixture call, generic returns procedure roles', () => {
  const run = cli('innovate', '--host', 'codex', '--print-plan')
  assert.equal(run.calls.length, run.trace.length)
  assert.equal(run.calls.at(-1).label, 'judge')
  assert.ok(run.calls.every(c => c.argv[0] === 'codex'))
  assert.equal(cli('innovate', '--host', 'generic').roles.judge.profile, 'doctrine:critic')
})

test('failure values stop dependent stages and invalid inputs never dispatch', async () => {
  const { runPortable } = await runner
  const config = await (await profiles).settings('.', 'codex', tiers)
  const mode = 'live'
  for (const execute of [async () => { throw new Error('exit 1') }, async () => '{}', async () => 'bad json', async () => '{"denied":true}']) {
    const run = await runPortable('implement-node', { ...nodeArgs, worktree: '.' }, { mode, backend: 'codex', config, execute })
    assert.ok(run.error)
    assert.equal(run.calls.length, 1)
    assert.equal(run.result, null)
  }
  assert.match((await runPortable('implement-node', { ...nodeArgs, model: 'unknown' }, { mode, config })).error, /Unknown tier/)
  assert.match((await runPortable('../sample', {}, { mode, config })).error, /Invalid workflow/)
  assert.match((await runPortable('innovate', undefined, { mode: 'fake', config, limit: 1 })).error, /budget/)
})

test('Gemini retries schema failure once and Antigravity refuses soft denials', async () => {
  const { invoke } = await backend
  const replies = ['{"response":"{}"}', '{"response":{"ok":true}}']
  assert.deepEqual(await invoke('gemini-cli', call, '.', async () => replies.shift()), { ok: true })
  assert.equal(replies.length, 0)
  await assert.rejects(invoke('antigravity', call, '.', async () => '{"status":"denied","result":{"ok":true}}'), /refused/)
})

test('worktree cleanup preserves changed and advanced trees including untracked files', async () => {
  const { finishTree } = await import('../../../scripts/workflows/isolation.mjs')
  for (const [status, head, keep] of [['?? file', 'base', true], ['', 'other', true], ['', 'base', false]]) {
    const commands = []
    const execute = async (cwd, ...args) => {
      commands.push(args)
      return { status, 'rev-parse': head, diff: 'patch' }[args[0]]
    }
    const report = await finishTree('.', { path: 'path', sha: 'base' }, execute)
    assert.equal(report.retained, keep)
    assert.equal(report.diff, 'patch')
    assert.equal(commands.some(args => args.includes('remove')), !keep)
  }
})

test('both CLI packs run offline without the checkout and pass lock verification', async t => {
  const { buildPackage, verifyLock } = await import('../../../scripts/hosts/lib/pack.mjs')
  const { loadRegistry } = await import('../../../scripts/hosts/lib/registry.mjs')
  const { mkdtempSync, rmSync } = require('node:fs')
  const out = mkdtempSync(join(require('node:os').tmpdir(), 'runner-pack-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  for (const host of loadRegistry().hosts.filter(h => ['codex', 'antigravity'].includes(h.id))) {
    const { dir } = buildPackage(host, { root: process.cwd(), out })
    assert.deepEqual(verifyLock(dir), [])
    const child = spawnSync(process.execPath, ['scripts/workflows/run.mjs', '--backend', 'fake', '--all'],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, DOCTRINE_TIERS: tiers } })
    assert.equal(child.status, 0, child.stderr + child.stdout.slice(0, 200))
    assert.ok(JSON.parse(child.stdout).checked.some(c => c.golden))
  }
})

test('plan mode never invokes a child or opens an isolated tree, failed live calls return dirty evidence', async () => {
  const { runPortable } = await runner
  const config = await (await profiles).settings('.', 'codex', tiers)
  const options = { config, backend: 'codex', open: assert.fail, finish: assert.fail, execute: assert.fail }
  const plan = await runPortable('implement-node', undefined, { ...options, mode: 'plan' })
  assert.equal(plan.error, null)
  assert.equal(plan.calls[0].isolation, 'worktree')
  const failed = await runPortable('implement-node', nodeArgs, { ...options, mode: 'live',
    open: async () => ({ path: 'isolated' }), finish: async () => ({ retained: true, diff: 'edit' }),
    execute: async (backend, request, cwd) => {
      assert.equal(cwd, 'isolated')
      assert.match(request.prompt, /Leave edits for root/)
      return 'invalid'
    },
  })
  assert.match(failed.error, /invalid JSON/)
  assert.equal(failed.worktrees[0].diff, 'edit')
})
import('./partitions.mjs')
import('./orchestrator.mjs')
