import '../sandbox-home.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCoordinator } from '../../scripts/workflows/orchestrator.mjs'
import { runPortable } from '../../scripts/workflows/runner.mjs'
import { settings } from '../../scripts/workflows/profiles.mjs'

const config = await settings('.', 'codex', 'tests/xhost/workflows/tiers.json')

const candidate = { id: 'w1', role: 'doctrine:implementer', phase: 'Build', brief: 'Build one thing', label: 'build' }
const actualWorker = { label: 'build', agentType: 'doctrine:implementer', phase: 'Build', brief: 'Build one thing' }
const valid = async ({ request }) => ({
  decision: request.candidates.length ? 'assign' : 'complete',
  assignments: request.candidates.map(({ id }, order) => ({ id, order })),
  summary: 'Recorded.',
})

test('coordinator records a complete assignment and worker outcome', async () => {
  const history = []
  const coordinator = createCoordinator({ invocationId: 'run-1', workflow: 'demo', call: valid, record: (item) => history.push(item) })
  await coordinator.plan({ event: 'plan', phase: 'Build', candidates: [candidate] })
  coordinator.claim('w1', actualWorker)
  coordinator.outcome('w1', true, 'done')
  assert.equal(coordinator.pendingCount, 0)
  assert.deepEqual(history.map(({ event }) => event), ['plan', 'outcome'])
})

test('coordinator rejects reassignment, unoffered work and duplicate completion', async () => {
  const coordinator = createCoordinator({ invocationId: 'run-2', workflow: 'demo', call: valid })
  await coordinator.plan({ event: 'plan', phase: 'Build', candidates: [candidate] })
  assert.throws(() => coordinator.claim('w2', candidate), /Unassigned/)
  coordinator.outcome('w1', false, 'failed')
  assert.throws(() => coordinator.outcome('w1', true, 'again'), /No active/)
})

test('malformed coordinator reply retries once; unavailable callback fails immediately', async () => {
  let attempts = 0
  const coordinator = createCoordinator({
    invocationId: 'run-3', workflow: 'demo',
    call: async ({ request }) => ++attempts === 1 ? {} : valid({ request }),
  })
  await coordinator.plan({ event: 'plan', phase: 'Build', candidates: [candidate] })
  assert.equal(attempts, 2)

  let unavailableAttempts = 0
  const unavailable = createCoordinator({
    invocationId: 'run-4', workflow: 'demo',
    call: async () => { unavailableAttempts++; const error = new Error('unavailable'); error.unavailable = true; throw error },
  })
  await assert.rejects(unavailable.plan({ event: 'plan', phase: 'Build', candidates: [candidate] }), /Coordinator plan failed/)
  assert.equal(unavailableAttempts, 1)
})


test('worker execution cannot change the assigned role or enter a recursive coordinator profile', async () => {
  const coordinator = createCoordinator({ invocationId: 'run-5', workflow: 'demo', call: valid })
  await coordinator.plan({ event: 'plan', phase: 'Build', candidates: [candidate] })
  assert.throws(() => coordinator.claim('w1', { ...actualWorker, agentType: 'doctrine:orchestrator' }), /does not match/)
})



test('unplanned child work and merge-authority fields are rejected', async () => {
  const coordinator = createCoordinator({
    invocationId: 'run-6', workflow: 'demo',
    call: async () => ({ decision: 'assign', assignments: [{ id: 'w1', order: 0, merge: true }], summary: 'approve merge' }),
  })
  await assert.rejects(coordinator.plan({ event: 'plan', phase: 'Build', candidates: [candidate] }), /Coordinator plan failed/)
  assert.equal(coordinator.pendingCount, 0)

  const assigned = createCoordinator({ invocationId: 'run-7', workflow: 'demo', call: valid })
  await assigned.plan({ event: 'plan', phase: 'Build', candidates: [candidate] })
  assert.throws(() => assigned.claim('unplanned-child', { child: 'implement-node' }, 'child'), /Unassigned/)
})

test('same-process concurrent invocations keep distinct IDs when the clock is constant', async () => {
  const originalNow = Date.now
  const ids = []
  const run = () => runPortable('innovate', { problem: 'p', lenses: ['one'] }, {
    mode: 'fake', config,
    coordinator: async ({ request }) => {
      ids.push(request.invocationId)
      return {
        decision: 'assign',
        assignments: request.candidates.map(({ id }, order) => ({ id, order })),
        summary: 'assigned',
      }
    },
  })
  let results
  Date.now = () => 1700000000000
  try {
    results = await Promise.all([run(), run()])
  } finally {
    Date.now = originalNow
  }
  assert.ok(results.every((item) => item.error === null))
  assert.ok(ids.length >= 2)
  assert.equal(new Set(ids).size, 2)
})
