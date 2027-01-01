import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveTrainVersion } from '../scripts/train-version.mjs'

const sha = (digit) => digit.repeat(40)
const record = (baseTag, nodes = []) => ({ schemaVersion: 1, baseTag, baseCommit: sha('a'), nodes })

test('derives patch targets from distinct completed node IDs', () => {
  assert.deepEqual(deriveTrainVersion(record('v0.13.0-experimental', [
    { id: 'APP-1', commit: sha('b') }, { id: 'APP-2', commit: sha('c') },
  ])), { ok: true, version: '0.13.2', tag: 'v0.13.2-experimental', nodeCount: 2, nodeIds: ['APP-1', 'APP-2'] })
})

test('does not increment an empty train and resets patch on a new minor baseline', () => {
  assert.equal(deriveTrainVersion(record('v0.13.8-experimental')).version, '0.13.8')
  assert.equal(deriveTrainVersion(record('v0.14.0-experimental', [{ id: 'DCT-1', commit: sha('b') }])).version, '0.14.1')
})

test('normalizes identical repeated evidence and rejects conflicting node evidence', () => {
  const duplicate = { id: 'APP-1', commit: sha('b') }
  assert.equal(deriveTrainVersion(record('v0.13.0-experimental', [duplicate, duplicate])).nodeCount, 1)
  assert.equal(deriveTrainVersion(record('v0.13.0-experimental', [duplicate, { ...duplicate, commit: sha('c') }])).ok, false)
})

test('rejects malformed, stale-shape and incomplete records', () => {
  assert.equal(deriveTrainVersion({ ...record('v0.13.0-experimental'), schemaVersion: 2 }).ok, false)
  assert.equal(deriveTrainVersion(record('v0.13.0-experimental', [{ id: 'APP-1' }])).ok, false)
  assert.equal(deriveTrainVersion(record('v0.13.0-experimental.1')).ok, false)
  assert.equal(deriveTrainVersion({ ...record('v0.13.0-experimental'), baseCommit: 'bad' }).ok, false)
})
