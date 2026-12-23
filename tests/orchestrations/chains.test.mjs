// Run with node --test tests/orchestrations/chains.test.mjs.
// The chains mode of implement-node, against a fake backend that answers each agent call by its label.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadOrchestration } from '../../scripts/orchestrations/contracts.mjs'
import { runWorkflow } from '../../scripts/orchestrations/runtime.mjs'
import { valueProblems } from '../../scripts/orchestrations/schema.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const { source } = loadOrchestration(root, 'implement-node')

const node = (id, extra = {}) => ({ id, brief: `brief of ${id}`, acceptance: ['ok'], branch: `node/${id}`, base: 'origin/release/0.0.0', worktree: `/w/${id}`, ...extra })
const written = (id, extra = {}) => ({ worktree: `/w/${id}`, branch: `node/${id}`, commit: 'c1', pr: '', summary: '', acceptance: [{ check: 'ok', pass: true }], ...extra })
const finding = (name, extra = {}) => ({ id: 'F', severity: 'high', title: 't', location: 'x:1', evidence: 'e', fix: 'f', class: `${name} | searched the diff | none found`, ...extra })

// `answer(label)` returns the value of one call, or undefined for the default: a commit, or a clean review.
async function chains(args, answer = () => undefined, delay = () => 0) {
  const calls = []
  const run = await runWorkflow({
    source, args, tier: 2, fixture: {},
    dispatch: async (prompt, options) => {
      const [kind, id] = options.label.split(':')
      calls.push({ label: options.label, kind, id, prompt, options })
      for (let i = 0; i < delay(id); i++) await null
      const value = answer(options.label)
      if (value !== undefined) return value
      return kind === 'critic' ? { findings: [] } : written(id)
    },
  })
  assert.equal(run.error, null)
  return { calls, result: run.result }
}
const labels = (calls, ids) => calls.filter((c) => ids.includes(c.id)).map((c) => c.label)

test('two chains of two nodes run to convergence, in order within a chain and in parallel between chains', async () => {
  const review = (id) => (id.startsWith('A') ? { findings: [finding('weak test')] } : undefined)
  const { calls, result } = await chains({ chains: [[node('A1'), node('A2')], [node('B1'), node('B2')]] },
    (label) => (/^critic:.*:r1$/.test(label) ? review(label.split(':')[1]) : undefined), (id) => (id.startsWith('A') ? 20 : 0))
  assert.equal(result.status, 'converged')
  assert.deepEqual(result.chains.map((c) => [c.status, c.nodes.map((n) => n.status)]), [['converged', ['converged', 'converged']], ['converged', ['converged', 'converged']]])
  assert.deepEqual(labels(calls, ['A1', 'A2']), ['implement:A1', 'critic:A1:r1', 'fix:A1:r1', 'critic:A1:r2', 'implement:A2', 'critic:A2:r1', 'fix:A2:r1', 'critic:A2:r2'])
  assert.deepEqual(labels(calls, ['B1', 'B2']), ['implement:B1', 'critic:B1:r1', 'implement:B2', 'critic:B2:r1'])
  const order = calls.map((c) => c.label)
  assert.ok(order.indexOf('implement:B2') < order.indexOf('implement:A2'), 'the fast chain does not wait for the slow one')
})

test('a third review round in one defect class ends the chain with decision needed and no further fixer', async () => {
  const same = ['Missed caller | a | none found', 'missed  caller | b | x:2', 'MISSED CALLER']
  const { calls, result } = await chains({ chains: [[node('A1'), node('A2')], [node('B1'), node('B2')]] }, (label) => {
    const [kind, id, round] = label.split(':')
    return kind === 'critic' && id === 'A1' ? { findings: [finding('', { class: same[Number(round.slice(1)) - 1] ?? 'missed caller' })] } : undefined
  })
  assert.equal(result.status, 'decision needed')
  const [stopped, other] = result.chains
  assert.equal(stopped.status, 'decision needed')
  assert.deepEqual(stopped.nodes.map((n) => n.status), ['decision needed', 'not-started'])
  assert.deepEqual(stopped.nodes[0].classes, ['missed caller'])
  assert.deepEqual(labels(calls, ['A1', 'A2']), ['implement:A1', 'critic:A1:r1', 'fix:A1:r1', 'critic:A1:r2', 'fix:A1:r2', 'critic:A1:r3'])
  assert.equal(other.status, 'converged')
  assert.deepEqual(other.nodes.map((n) => n.status), ['converged', 'converged'])
})

test('different classes do not add up, and maxRounds bounds the loop', async () => {
  const { result } = await chains({ chains: [[node('A1')]], maxRounds: 4 }, (label) => (label.startsWith('critic:') ? { findings: [finding(`class ${label}`)] } : undefined))
  assert.equal(result.status, 'unconverged')
  assert.equal(result.chains[0].nodes[0].rounds.length, 4)
})

test('the findings schema refuses a finding without class', async () => {
  const { calls } = await chains({ chains: [[node('A1')]] })
  const { schema } = calls.find((c) => c.kind === 'critic').options
  const { class: _, ...bare } = finding('x')
  assert.deepEqual(valueProblems(schema, { findings: [finding('x')] }), [])
  assert.match(valueProblems(schema, { findings: [bare] }).join('\n'), /class/)
})

test('each node chooses its repository, base, models and critic type, and needsProof reaches the result', async () => {
  const one = node('A1', { repo: '/r/one', model: 'sonnet', criticModel: 'opus', criticType: 'auditor', base: 'origin/release/1' })
  const two = node('A2', { repoKey: 'example/two' })
  const { calls, result } = await chains({ chains: [[one, two]] }, (label) => (label === 'implement:A1' ? written('A1', { needsProof: ['run the narrow test'] }) : undefined))
  const call = (label) => calls.find((c) => c.label === label)
  assert.equal(call('implement:A1').options.model, 'sonnet')
  assert.equal(call('critic:A1:r1').options.model, 'opus')
  assert.equal(call('critic:A1:r1').options.agentType, 'doctrine:auditor')
  assert.equal(call('critic:A2:r1').options.agentType, 'doctrine:critic')
  assert.match(call('implement:A1').prompt, /open a draft PR against release\/1 /)
  assert.match(call('critic:A1:r1').prompt, /against origin\/release\/1 [\s\S]*run the narrow test/)
  assert.match(call('implement:A2').prompt, /^Implement plan node A2\.\nrepo: example\/two\n/)
  assert.deepEqual(result.chains[0].nodes[0].needsProof, ['run the narrow test'])
  assert.equal('needsProof' in result.chains[0].nodes[1], false)
})

test('a node that cannot run stops its own chain before any agent', async () => {
  const { calls, result } = await chains({ chains: [[node('A1', { criticType: 'nobody' }), node('A2')], [node('B1', { branch: '' })], [node('C1')], [node('C1')]] })
  assert.equal(calls.length, 0)
  assert.deepEqual(result.chains.map((c) => c.status), ['failed', 'failed', 'failed', 'failed'])
  assert.equal(result.chains[0].nodes[1].status, 'not-started')
})

test('an agent that returns nothing, or a failing check, does not converge', async () => {
  const { result } = await chains({ chains: [[node('A1')], [node('B1')], [node('C1')]] }, (label) => (
    label === 'implement:A1' ? null : label === 'critic:B1:r1' ? null : label === 'implement:C1' ? written('C1', { acceptance: [{ check: 'ok', pass: false }] }) : undefined))
  assert.deepEqual(result.chains.map((c) => c.status), ['failed', 'failed', 'unconverged'])
  assert.equal(result.status, 'unconverged')
})

test('host token counts are reported per node only when one chain can own them', async () => {
  let used = 0
  const run = async (args) => runWorkflow({ source, args, tier: 2, fixture: {}, budget: { spent: () => (used += 5) },
    dispatch: (_, o) => (o.label.startsWith('critic') ? { findings: [] } : written(o.label.split(':')[1])) })
  assert.equal((await run({ chains: [[node('A1')]] })).result.chains[0].nodes[0].tokens, 5)
  assert.equal('tokens' in (await run({ chains: [[node('A1')], [node('B1')]] })).result.chains[0].nodes[0], false)
})
