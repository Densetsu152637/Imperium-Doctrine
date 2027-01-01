import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runPortable } from '../../../scripts/workflows/runner.mjs'
import { settings } from '../../../scripts/workflows/profiles.mjs'
import { loadOrchestration } from '../../../scripts/orchestrations/contracts.mjs'

const config = await settings('.', 'codex', 'tests/xhost/workflows/tiers.json')
const cases = [
  ['swarm-review', undefined],
  ['research', undefined],
  ['innovate', { problem: 'p', lenses: ['one'] }],
  ['innovate', { problem: 'p', lenses: ['one', 'two', 'three', 'four'] }],
  ['swarm-roadmap', undefined],
]
const answer = (request) => ({
  decision: request.candidates.length ? 'assign' : 'complete',
  assignments: request.candidates.map(({ id }, order) => ({ id, order })),
  summary: 'Use the available work.',
})

test('feature swarms use one coordinator context, including one-worker cases', async () => {
  for (const [name, args] of cases) {
    const calls = []
    const run = await runPortable(name, args, {
      mode: 'fake', config,
      coordinator: async (call) => { calls.push(call); return answer(call.request) },
    })
    assert.equal(run.error, null, name + ': ' + run.error)
    assert.ok(calls.length, name + ': missing coordinator')
    assert.equal(new Set(calls.map(({ request }) => request.invocationId)).size, 1)
    assert.ok(calls.some(({ request }) => request.event === 'plan'))
    assert.ok(run.calls.length)
  }
})

test('coordinator assigns every offered candidate, continues, and receives outcomes', async () => {
  const calls = []
  const run = await runPortable('innovate', { problem: 'p', lenses: ['a', 'b', 'c', 'd'] }, {
    mode: 'fake', config,
    coordinator: async (call) => { calls.push(call); return answer(call.request) },
  })
  assert.equal(run.error, null, run.error)
  assert.ok(calls.some(({ request }) => request.event === 'continue'))
  assert.ok(calls.some(({ request }) => request.outcomes && request.outcomes.length))
  assert.ok(run.calls.length > 1)
})

test('concurrent invocation contexts stay isolated and ordinary procedures bypass coordination', async () => {
  const seen = [[], []]
  const invoke = (i, lenses) => runPortable('innovate', { problem: 'run ' + i, lenses }, {
    mode: 'fake', config,
    coordinator: async (call) => { seen[i].push(call); return answer(call.request) },
  })
  const [a, b] = await Promise.all([invoke(0, ['a', 'b']), invoke(1, ['c', 'd'])])
  assert.equal(a.error, null, a.error)
  assert.equal(b.error, null, b.error)
  assert.notEqual(seen[0][0].request.invocationId, seen[1][0].request.invocationId)
  for (const calls of seen) assert.ok(calls.every(({ request }) => request.invocationId === calls[0].request.invocationId))

  let called = false
  const ordinary = await runPortable('migrate', undefined, {
    mode: 'fake', config, coordinator: async () => { called = true; throw new Error('unexpected') },
  })
  assert.equal(ordinary.error, null, ordinary.error)
  assert.equal(called, false)
})

test('one-forest roadmap zerg assigns one child while ordinary single bypasses coordination', async () => {
  const fixture = loadOrchestration('.', 'swarm-roadmap').fixture
  const args = { ...fixture.args, only: ['EX/1'], tier: 2 }
  const candidates = []
  let contexts = new Set()
  const zerg = await runPortable('swarm-roadmap', { ...args, zerg: true }, {
    mode: 'fake', config,
    coordinator: async ({ request }) => {
      contexts.add(request.invocationId)
      candidates.push(...(request.candidates ?? []))
      return answer(request)
    },
  })
  assert.equal(zerg.error, null, zerg.error)
  assert.equal(contexts.size, 1)
  assert.equal(candidates.filter((item) => item.child).length, 1)

  let ordinaryCalls = 0
  const ordinary = await runPortable('swarm-roadmap', args, {
    mode: 'fake', config, coordinator: async () => { ordinaryCalls++; throw new Error('unexpected') },
  })
  assert.equal(ordinary.error, null, ordinary.error)
  assert.equal(ordinaryCalls, 0)
})

test('coordinator budget does not consume worker capacity', async () => {
  const run = await runPortable('innovate', { problem: 'p', lenses: ['a', 'b', 'c', 'd'], tier: 1 }, {
    mode: 'fake', config, limit: 100, coordinator: async ({ request }) => answer(request),
  })
  assert.equal(run.error, null, run.error)
  assert.ok(run.calls.length <= 3)
})

test('missing coordinator fails; malformed reply retries once; unoffered IDs fail closed', async () => {
  const args = { problem: 'p', lenses: ['a', 'b'] }
  const missing = await runPortable('innovate', args, { mode: 'fake', config })
  assert.match(missing.error, /coordinator/i)
  assert.equal(missing.calls.length, 0)

  let attempts = 0
  const retry = await runPortable('innovate', args, {
    mode: 'fake', config,
    coordinator: async ({ request }) => ++attempts === 1
      ? { decision: 'assign', assignments: 'malformed' }
      : answer(request),
  })
  assert.equal(retry.error, null, retry.error)
  assert.equal(attempts, 2)

  const denied = await runPortable('innovate', args, {
    mode: 'fake', config,
    coordinator: async () => ({ decision: 'assign', assignments: [{ id: 'unoffered', order: 0 }], summary: 'bad' }),
  })
  assert.ok(denied.error)
  assert.equal(denied.calls.length, 0)
})

test('roadmap child work returns a terminal outcome in coordinator history', async () => {
  const run = await runPortable('swarm-roadmap', undefined, {
    mode: 'fake', config, coordinator: async ({ request }) => answer(request),
  })
  assert.equal(run.error, null, run.error)
  assert.ok(run.coordination && run.coordination.some((item) => item.event === 'outcome' && ['completed', 'failed'].includes(item.status)))
})


test('custom roadmap child scriptPath matches its assigned identity before the child starts', async () => {
  const fixture = loadOrchestration('.', 'swarm-roadmap').fixture
  const argsFor = (implementNode) => ({
    ...fixture.args, only: ['EX/1'], tier: 2, zerg: true, implementNode,
  })
  const requests = []
  const accepted = await runPortable('swarm-roadmap', argsFor({ scriptPath: 'workflows/implement-node.js' }), {
    mode: 'fake', config,
    coordinator: async ({ request }) => { requests.push(request); return answer(request) },
  })
  assert.equal(accepted.error, null, accepted.error)
  assert.equal(requests.flatMap(({ candidates }) => candidates ?? []).find((item) => item.child)?.child, 'workflows/implement-node.js')
  assert.ok(accepted.children?.some((child) => child.resolved))
  assert.ok(accepted.calls.some((call) => call.name === 'implement-node'))

  for (const implementNode of [
    { scriptPath: 'workflows/implement-node.js', extra: true },
    { scriptPath: '../scripts/workflows/runner.mjs' },
  ]) {
    const rejected = await runPortable('swarm-roadmap', argsFor(implementNode), {
      mode: 'fake', config, coordinator: async ({ request }) => answer(request),
    })
    assert.equal(rejected.calls.some((call) => call.name === 'implement-node'), false)
    assert.equal(rejected.coordination?.some((event) => event.event === 'outcome' && event.status === 'completed'), false)
  }

  const unplanned = await runPortable('swarm-roadmap', argsFor({ scriptPath: 'workflows/implement-node.js' }), {
    mode: 'fake', config,
    coordinator: async ({ request }) => ({
      decision: 'assign',
      assignments: [{ id: 'unplanned-child-id', order: 0 }],
      summary: 'assign unoffered child',
    }),
  })
  assert.equal(unplanned.children?.length ?? 0, 0)
  assert.equal(unplanned.calls.some((call) => call.name === 'implement-node'), false)
})
