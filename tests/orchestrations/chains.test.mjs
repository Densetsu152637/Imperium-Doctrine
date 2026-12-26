// Run with node --test tests/orchestrations/chains.test.mjs.
// The chains mode of implement-node, against a fake backend that answers each agent call by its label.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadOrchestration } from '../../scripts/orchestrations/contracts.mjs'
import { runWorkflow } from '../../scripts/orchestrations/runtime.mjs'
import { valueProblems } from '../../scripts/orchestrations/schema.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const { source, contract } = loadOrchestration(root, 'implement-node')

const baseSha = 'a'.repeat(40)
const headSha = 'b'.repeat(40)
const pair = { implementer: 'worker.writer', critic: 'worker.critic' }
const node = (id, extra = {}) => ({ id, brief: 'Fix a caller', acceptance: ['ok'], branch: `node/${id}`,
  repoKey: 'example/project', base: 'origin/release/0.0.0', baseSha, worktree: `/w/${id}`, ...extra })
const written = (id, extra = {}) => ({ worktree: `/w/${id}`, branch: `node/${id}`, commit: headSha,
  pr: '', summary: '', acceptance: [{ check: 'ok', pass: true }], ...extra })
const done = (id, extra = {}) => ({ ...node(id), owners: pair, completion: {
  branch: `node/${id}`, worktree: `/w/${id}`, baseRef: node(id).base, base: baseSha, reviewedBase: baseSha,
  head: headSha, reviewedHead: headSha, acceptance: written(id).acceptance, open: [], needsProof: [],
}, ...extra })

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

test('ready nodes run in parallel, then root completion advances only its own chain', async () => {
  const wave = [[node('A1'), node('A2')], [node('B1'), node('B2')]]
  const first = await chains({ chains: wave }, () => undefined, (id) => (id === 'A1' ? 20 : 0))
  assert.deepEqual(labels(first.calls, ['A1', 'A2']), ['implement:A1', 'critic:A1:r1'])
  assert.deepEqual(labels(first.calls, ['B1', 'B2']), ['implement:B1', 'critic:B1:r1'])
  assert.ok(first.calls.findIndex((call) => call.label === 'critic:B1:r1') < first.calls.findIndex((call) => call.label === 'critic:A1:r1'))
  assert.deepEqual(first.result.chains.map((chain) => chain.nodes.map((item) => item.status)), [
    ['handoff', 'not-started'], ['handoff', 'not-started'],
  ])

  const second = await chains({ chains: [[done('A1'), node('A2')], [done('B1'), node('B2')]] })
  assert.deepEqual(labels(second.calls, ['A1', 'B1']), [])
  assert.deepEqual(labels(second.calls, ['A2', 'B2']).sort(), ['critic:A2:r1', 'critic:B2:r1', 'implement:A2', 'implement:B2'])
  assert.equal(second.result.chains[0].nodes[0].status, 'converged')
  assert.deepEqual(second.result.chains[0].nodes[0].handoff.owners, pair)
})

test('findings are returned to root without dispatching a fixer or relabelling a worker as an owner', async () => {
  const { calls, result } = await chains({ chains: [[node('A1'), node('A2')], [node('B1')]] },
    (label) => label === 'critic:A1:r1' ? { findings: [finding('missed caller')] } : undefined)
  assert.deepEqual(labels(calls, ['A1', 'A2']), ['implement:A1', 'critic:A1:r1'])
  const [stopped, other] = result.chains
  const handoff = stopped.nodes[0].handoff
  assert.equal(handoff.action, 'triage-pr-findings')
  assert.equal(handoff.owners, null)
  assert.equal(handoff.workerTasks.critic, 'A1/gate-impl-r1')
  assert.equal(handoff.reviewedBase, baseSha)
  assert.equal(handoff.reviewedHead, headSha)
  assert.deepEqual(handoff.findings, [finding('missed caller')])
  assert.equal(stopped.nodes[1].status, 'not-started')
  assert.equal(other.nodes[0].handoff.action, 'bind-reviewed-pair')
  const { class: _, ...bare } = finding('x')
  assert.match(valueProblems(calls.find((call) => call.label === 'critic:A1:r1').options.schema, { findings: [bare] }).join('\n'), /class/)
})

test('root ownership and completion must bind the reviewed target and proof before advancing', async () => {
  const blocked = [
    done('A1', { owners: { implementer: 'implement:A1', critic: 'actual-critic' } }),
    done('A1', { completion: { ...done('A1').completion, worktree: '/w/B1' } }),
    done('A1', { completion: { ...done('A1').completion, reviewedBase: headSha } }),
    done('A1', { completion: { ...done('A1').completion, open: [finding('open')] } }),
    done('A1', { completion: { ...done('A1').completion, needsProof: ['run one'] } }),
    done('A1', { completion: { ...done('A1').completion, needsProof: undefined } }),
  ]
  for (const incomplete of blocked) {
    const { calls, result } = await chains({ chains: [[incomplete, node('A2')]] })
    assert.equal(calls.length, 0)
    assert.equal(result.chains[0].nodes[0].handoff.action, 'verify-completion')
    assert.equal(result.chains[0].nodes[1].status, 'not-started')
  }
  const { calls, result } = await chains({ chains: [[node('A1', { owners: pair })]] })
  assert.equal(calls.length, 0)
  assert.deepEqual(result.chains[0].nodes[0].handoff.owners, pair)
  assert.equal(result.chains[0].nodes[0].handoff.action, 'resume-recorded-pair')
})

test('root-bound identities are enforced before writing and again before reviewing', async () => {
  for (const [one, two, why] of [
    [{ worktree: 'F:\\Trees\\S' }, { worktree: 'f:/trees/s/' }, /worktree f:\/trees\/s/],
    [{ worktree: '/w/s' }, { worktree: '/w/./s' }, /worktree.*canonical/],
    [{ branch: 'node/s', repo: '/r/x', repoKey: 'O/X' }, { branch: 'node/s', repoKey: 'o/x' }, /branch node\/s in o\/x/],
    [{ repo: '/r/x', repoKey: 'O/X' }, { repo: '/r/x/', repoKey: 'o/y' }, /conflicting repoKey/],
  ]) {
    const { calls, result } = await chains({ chains: [[node('A1', one)], [node('B1', two)]] })
    assert.equal(calls.length, 0)
    assert.match(result.why, why)
  }

  const { calls, result } = await chains({ chains: [[node('A1')], [node('B1')]] },
    (label) => label === 'implement:A1' ? written('B1') : undefined)
  assert.deepEqual(labels(calls, ['A1']), ['implement:A1'])
  assert.match(calls.find((call) => call.label === 'implement:A1').prompt, /branch node\/A1 in \/w\/A1/)
  assert.equal(result.chains[0].nodes[0].handoff.action, 'recover-implementer')
  assert.equal(result.chains[0].nodes[0].commit, null)
  assert.equal(result.chains[1].nodes[0].handoff.action, 'bind-reviewed-pair')

  const separate = await chains({ chains: [
    [node('A1', { branch: 'node/shared', repoKey: 'o/a' })],
    [node('B1', { branch: 'node/shared', repoKey: 'o/b' })],
  ] }, (label) => label.startsWith('implement:') ? written(label.split(':')[1], { branch: 'node/shared' }) : undefined)
  assert.equal(separate.calls.length, 4)
  assert.deepEqual(separate.result.chains.map((chain) => chain.nodes[0].handoff.action), ['bind-reviewed-pair', 'bind-reviewed-pair'])
})

test('a stale receipt never discharges owed validation, even if review errors with noBuilds', async () => {
  const claim = { receipt: '/r/stale-receipt.json', needsProof: ['run the narrow test'] }
  for (const failed of [false, true]) {
    const { calls, result } = await chains({ noBuilds: true, chains: [[node('A1')]] }, (label) => {
      if (label === 'implement:A1') return written('A1', claim)
      if (label === 'critic:A1:r1' && failed) throw new Error('critic transport failed')
    })
    const [item] = result.chains[0].nodes
    assert.equal(item.commit, headSha)
    assert.equal(item.receipt, claim.receipt)
    assert.deepEqual(item.handoff.needsProof, claim.needsProof)
    assert.equal(item.handoff.action, failed ? 'resume-pr-review' : 'verify-proof')
    const prompt = calls.find((call) => call.kind === 'critic').prompt
    assert.match(prompt, /stale-receipt\.json/)
    assert.match(prompt, /run the narrow test/)
    assert.ok(prompt.includes(baseSha))
  }
})

test('publication reflects a draft-producing wave and a commit-only wave', async () => {
  const pr = 'https://example.invalid/pull/1'
  const draft = await chains({ chains: [[node('A1')]] }, (label) => label === 'implement:A1' ? written('A1', { pr }) : undefined)
  assert.equal(draft.result.pushed, true)
  assert.equal(draft.result.chains[0].nodes[0].handoff.pr, pr)
  assert.match(draft.calls[0].prompt, /open a draft PR/)
  const commit = await chains({ commitOnly: true, chains: [[node('A1')]] })
  assert.equal(commit.result.pushed, false)
  assert.equal(commit.result.chains[0].nodes[0].pushed, false)
  assert.match(commit.calls[0].prompt, /Commit only/)
})

test('the documented chain example validates and selects the requested auditor', async () => {
  const guide = readFileSync(new URL('../../guides/workflow-scripts.md', import.meta.url), 'utf8')
  const chainExample = guide.split('### Chains of nodes')[1].split('```json')[1].split('```')[0]
  const example = JSON.parse(chainExample)
  assert.deepEqual(valueProblems(contract.args, example), [])
  const { calls } = await chains(example, () => null)
  assert.deepEqual(calls.map((call) => call.label).sort(), ['implement:A'])
  const reviewed = await chains({ chains: [[node('A1', { model: 'sonnet', criticType: 'auditor', criticModel: 'opus' })]] })
  assert.equal(reviewed.calls[0].options.model, 'sonnet')
  assert.equal(reviewed.calls[1].options.model, 'opus')
  assert.equal(reviewed.calls[1].options.agentType, 'doctrine:auditor')
})

test('malformed chain input is refused before dispatch, including a present null chains field', async () => {
  const good = [[node('A1')]]
  for (const [args, why] of [
    [{ chains: null, brief: 'b', branch: 'node/x' }, /chains/],
    [{ chains: [] }, /chains/],
    [{ chains: [node('A1')] }, /chains/],
    [{ chains: good, noBuilds: 'false' }, /noBuilds/],
    [{ chains: good, commitOnly: 'false' }, /commitOnly/],
    [{ chains: good, tier: '2' }, /tier/],
    [{ chains: good, agentBudget: -1 }, /agentBudget/],
    [{ chains: good, agentBudget: '2' }, /agentBudget/],
    [{ chains: good, maxRounds: 0 }, /maxRounds/],
    [{ chains: good, worktree: '/w/top' }, /worktree/],
    ...[[{ id: 3 }, /id/], [{ branch: false }, /branch/], [{ worktree: [] }, /worktree/], [{ baseSha: 'short' }, /baseSha/],
      [{ checks: 'lint' }, /checks/], [{ acceptance: null }, /acceptance/], [{ repoKey: null }, /repoKey/],
      [{ criticType: 'nobody' }, /criticType/], [{ acceptence: ['x'] }, /acceptence/]]
      .map(([extra, why]) => [{ chains: [[node('A1', extra)]] }, why]),
  ]) {
    const { calls, result } = await chains(args)
    assert.equal(calls.length, 0)
    assert.equal(result.status, 'failed')
    assert.match(result.why, why)
  }
})

test('acceptance without an answer and review without findings both stay open', async () => {
  const missingCheck = await chains({ chains: [[node('A1')]] }, (label) => label === 'implement:A1' ? written('A1', { acceptance: [] }) : undefined)
  assert.equal(missingCheck.result.chains[0].nodes[0].handoff.action, 'verify-acceptance')
  const missingFindings = await chains({ chains: [[node('A1')]] }, (label) => label === 'critic:A1:r1' ? {} : undefined)
  assert.equal(missingFindings.result.chains[0].nodes[0].handoff.action, 'resume-pr-review')
})

test('host token counts are reported per node only when one chain can own them', async () => {
  let used = 0
  const run = async (args) => runWorkflow({ source, args, tier: 2, fixture: {}, budget: { spent: () => (used += 5) },
    dispatch: (_, options) => options.label.startsWith('critic') ? { findings: [] } : written(options.label.split(':')[1]) })
  assert.equal((await run({ chains: [[node('A1')]] })).result.chains[0].nodes[0].tokens, 5)
  assert.equal('tokens' in (await run({ chains: [[node('A1')], [node('B1')]] })).result.chains[0].nodes[0], false)
})
