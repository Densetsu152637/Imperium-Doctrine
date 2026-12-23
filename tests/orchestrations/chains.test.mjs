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
  const { calls, result } = await chains({ chains: [[node('A1', { criticType: 'nobody' }), node('A2')], [node('B1', { branch: '' })], [node('C1')], [node('C1', { branch: 'node/C2', worktree: '/w/C2' })]] })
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

test('an agent error keeps what its chain already has and leaves the other chains running', async () => {
  const boom = (at) => (label) => {
    if (label === at) throw new Error('host budget exhausted')
    return label === 'implement:A1' ? written('A1', { pr: 'https://example.invalid/pull/1' }) : undefined
  }
  const args = { chains: [[node('A1'), node('A2'), node('A3')], [node('B1')]] }
  const { result } = await chains(args, boom('implement:A2'))
  const [a, b] = result.chains
  assert.deepEqual(a.nodes.map((n) => n.status), ['converged', 'failed', 'not-started'])
  assert.deepEqual([a.nodes[0].commit, a.nodes[0].pr], ['c1', 'https://example.invalid/pull/1'])
  assert.match(a.nodes[1].why, /host budget exhausted/)
  assert.equal(b.status, 'converged')

  // Late in a node: its commit, open findings and owed commands stay.
  const late = await chains({ chains: [[node('A1')]] }, (label) => {
    if (label === 'fix:A1:r1') throw new Error('lost')
    if (label === 'implement:A1') return written('A1', { needsProof: ['run it'] })
    return label === 'critic:A1:r1' ? { findings: [finding('x')] } : undefined
  })
  const [n] = late.result.chains[0].nodes
  assert.deepEqual([n.status, n.commit, n.open.length, n.needsProof], ['failed', 'c1', 1, ['run it']])
})

test('the fixer reason reaches the next critic as an unproven claim, and a withdrawn finding does not count', async () => {
  const cls = (id) => ({ findings: [finding('missed caller', { id })] })
  const { calls, result } = await chains({ chains: [[node('A1')]] }, (label) => ({
    'fix:A1:r1': written('A1', { commit: 'c2', summary: 'R1-1 is wrong: the caller does not exist' }),
    'critic:A1:r1': cls('R1-1'),
    'critic:A1:r2': { ...cls('R2-1'), withdrawn: ['R1-1'] },
    'critic:A1:r3': cls('R3-1'),
  })[label])
  const prompt = calls.find((c) => c.label === 'critic:A1:r2').prompt
  assert.match(prompt, /unproven[\s\S]*the caller does not exist/)
  const [n] = result.chains[0].nodes
  assert.equal(n.rounds[0].fixer, 'R1-1 is wrong: the caller does not exist')
  assert.deepEqual(n.rounds[1].withdrawn, ['R1-1'])
  // Rounds 2 and 3 count, round 1 does not: the third counted round is the fourth.
  assert.ok(calls.some((c) => c.label === 'fix:A1:r3'))
  assert.equal(n.status, 'converged')
})

test('a finding the critic still reports, or was never shown, is not withdrawn', async () => {
  const { result } = await chains({ chains: [[node('A1')]] }, (label) => (label.startsWith('critic:')
    ? { findings: [finding('missed caller', { id: 'F1' })], withdrawn: ['F1', 'F2'] } : undefined))
  const [n] = result.chains[0].nodes
  assert.equal(n.status, 'decision needed')
  assert.deepEqual(n.rounds.map((r) => r.withdrawn), [undefined, undefined, undefined])
})

test('a requested check without a matching passing answer never converges, also after a fix round', async () => {
  const run = async (extra, answer) => (await chains({ chains: [[node('A1', extra)]] }, answer)).result.chains[0].nodes[0]
  const first = (acceptance) => (label) => (label === 'implement:A1' ? written('A1', { acceptance }) : undefined)
  for (const [extra, acceptance] of [[{}, []], [{ acceptance: ['ok', 'two'] }, [{ check: 'ok', pass: true }]],
    [{}, [{ check: 'other', pass: true }]], [{ acceptance: [] }, []], [{}, [{ check: 'ok', pass: 'false' }]]]) {
    assert.equal((await run(extra, first(acceptance))).status, 'unconverged')
  }
  // The fixer drops the check that failed: it stays owed.
  const dropped = await run({ acceptance: [] }, (label) => ({
    'implement:A1': written('A1', { acceptance: [{ check: 'mine', pass: false }] }),
    'critic:A1:r1': { findings: [finding('x')] },
    'fix:A1:r1': written('A1', { acceptance: [{ check: 'another', pass: true }] }),
  })[label])
  assert.equal(dropped.status, 'unconverged')
  assert.match(dropped.why, /not reported: mine/)
})

test('a review without a findings list is not a clean review', async () => {
  const { result } = await chains({ chains: [[node('A1')]] }, (label) => (label === 'critic:A1:r1' ? {} : undefined))
  assert.equal(result.chains[0].nodes[0].status, 'failed')
})

test('arguments and node fields that chain mode would drop are refused by name', async () => {
  const good = [[node('A1')]]
  for (const [args, why] of [
    [{ chains: good, worktree: '/w/top', acceptance: ['top'] }, /worktree, acceptance|acceptance, worktree/],
    [{ chains: good, maxRounds: 0 }, /maxRounds/],
    [{ chains: [] }, /non-empty/],
    [{ chains: [node('A1')] }, /non-empty/],
    [{ chains: 'A1', brief: 'b', branch: 'node/x' }, /non-empty/],
  ]) {
    const { calls, result } = await chains(args)
    assert.equal(calls.length, 0)
    assert.equal(result.status, 'failed')
    assert.match(result.why, why)
  }
  const { calls, result } = await chains({ chains: [[node('A1', { acceptence: ['x'] })], [node('B1', { acceptance: 'ok' })]] })
  assert.equal(calls.length, 0)
  assert.match(result.chains[0].nodes[0].why, /acceptence/)
  assert.match(result.chains[1].nodes[0].why, /arrays of strings/)
})

test('a turn without a commit keeps its reason, and the latest receipt reaches the result', async () => {
  const { result } = await chains({ chains: [[node('A1')], [node('B1')]] }, (label) => (
    label === 'implement:A1' ? written('A1', { commit: '', summary: 'blocked: no such file' })
      : label === 'implement:B1' ? written('B1', { receipt: '/r/receipt.json' }) : undefined))
  assert.match(result.chains[0].nodes[0].why, /no such file/)
  assert.equal(result.chains[1].nodes[0].receipt, '/r/receipt.json')
})

test('nodes of different chains may not share a worktree or a branch; nodes of one chain may', async () => {
  const at = (id, extra) => node(id, extra)
  for (const [one, two, why] of [
    [{ worktree: 'F:\\Trees\\S' }, { worktree: 'f:/trees/s/' }, /worktree f:\/trees\/s/],
    [{ worktree: '/w/s/' }, { worktree: '/w/s' }, /worktree \/w\/s/],
    [{ branch: 'node/s' }, { branch: 'node/s' }, /branch node\/s/],
    [{ branch: 'node/s', repo: '/r/x' }, { branch: 'node/s', repo: '/r/x/', repoKey: 'o/x' }, /branch node\/s/],
    [{ branch: 'node/s', repoKey: 'O/X' }, { branch: 'node/s', repoKey: 'o/x' }, /branch node\/s o\/x/],
  ]) {
    const { calls, result } = await chains({ chains: [[at('A1', one)], [at('B1', two)]] })
    assert.equal(calls.length, 0)
    assert.match(result.why, why)
    assert.match(result.why, /A1 and B1/)
  }
  for (const args of [
    { chains: [[node('A1', { branch: 'node/s', worktree: '/w/s' }), node('A2', { branch: 'node/s', worktree: '/w/s' })], [node('B1')]] },
    { chains: [[node('A1', { branch: 'node/s', repo: '/r/a' })], [node('B1', { branch: 'node/s', repo: '/r/b' })]] },
    { chains: [[node('A1', { worktree: '/w/S' })], [node('B1', { worktree: '/w/s' })]] },
  ]) assert.equal((await chains(args)).result.status, 'converged')
})

test('checks given as a string is refused with its name', async () => {
  const { calls, result } = await chains({ chains: [[node('A1')]], checks: 'lint' })
  assert.equal(calls.length, 0)
  assert.match(result.why, /checks must be an array/)
})
