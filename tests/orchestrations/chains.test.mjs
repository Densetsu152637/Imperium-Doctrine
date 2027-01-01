// Run with node --test tests/orchestrations/chains.test.mjs.
// The chains mode of implement-node, against a fake backend that answers each agent call by its label.
import '../sandbox-home.mjs';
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
const resume = async (checkpoint, transition) => {
  const { calls, result } = await chains({ chains: [[node('A1', { owners: pair, checkpoint, transition })]] })
  assert.equal(calls.length, 0)
  return result.chains[0].nodes[0]
}
const labels = (calls, ids) => calls.filter((c) => ids.includes(c.id)).map((c) => c.label)

test('strict reply opt-in refuses chains before dispatch without affecting default chain routing', async () => {
  const args = { chains: [[node('A1')]] }
  const strict = await chains({ ...args, replyFormat: 'ratio-strict-v1' })
  assert.deepEqual(strict.calls, [])
  assert.equal(strict.result.status, 'failed')
  assert.equal(strict.result.why, 'ratio-strict-v1 does not cover implement-node chains')
  const legacy = await chains(args)
  assert.deepEqual(labels(legacy.calls, ['A1']), ['implement:A1', 'critic:A1:r1'])
})

test('ready nodes run in parallel, then root completion advances only its own chain', async () => {
  const wave = [[node('A1'), node('A2')], [node('B1'), node('B2')]]
  const first = await chains({ chains: wave }, () => undefined, (id) => (id === 'A1' ? 20 : 0))
  assert.deepEqual(labels(first.calls, ['A1', 'A2']), ['implement:A1', 'critic:A1:r1'])
  assert.deepEqual(labels(first.calls, ['B1', 'B2']), ['implement:B1', 'critic:B1:r1'])
  assert.ok(first.calls.findIndex((call) => call.label === 'critic:B1:r1') < first.calls.findIndex((call) => call.label === 'critic:A1:r1'))
  assert.deepEqual(first.result.chains.map((chain) => chain.nodes.map((item) => item.status)), [
    ['handoff', 'not-started'], ['handoff', 'not-started'],
  ])

  const second = await chains({ chains: [[done('A1'), node('A2', { start: true })], [done('B1'), node('B2', { start: true })]] })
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
  assert.equal(result.chains[0].nodes[0].handoff.action, 'verify-checkpoint')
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
  assert.match(commit.calls[0].prompt, /Commit-only: do not push any branch or open a pull request/)
})

test('the documented chain example validates and selects the requested auditor', async () => {
  const guide = readFileSync(new URL('../../guides/workflow-scripts.md', import.meta.url), 'utf8')
  const chainExample = guide.split('### Chains of nodes')[1].split('```json')[1].split('```')[0]
  const example = JSON.parse(chainExample)
  assert.deepEqual(valueProblems(contract.args, example), [])
  assert.deepEqual(valueProblems(contract.args, { id: 'A', brief: 'Fix it', branch: 'node/a', acceptance: ['ok'] }), [])
  const { calls } = await chains(example, () => null)
  // A reply of nothing hands over to a fresh implementer, three times.
  assert.deepEqual(calls.map((call) => call.label).sort(), ['implement:A', 'implement:A:h1', 'implement:A:h2', 'implement:A:h3'])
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

test('root resumes the same pair through two fixes and stops only the third-review chain', async () => {
  const sha = (letter) => letter.repeat(40)
  const first = await chains({ chains: [[node('A1'), node('A2')]] }, (label) =>
    label.startsWith('critic:') ? { findings: [finding('lost result', { id: 'R1' })] } : undefined)
  let checkpoint = first.result.chains[0].nodes[0].checkpoint
  for (let round = 1; round <= 2; round++) {
    const previous = checkpoint.head
    const chosen = await resume(checkpoint, { kind: 'triage', head: previous, accepted: [`R${round}`] })
    assert.equal(chosen.handoff.action, 'resume-implementer')
    const wrongWriter = await resume(chosen.checkpoint, {
      kind: 'fix', worker: 'fresh-writer', head: previous, written: written('A1', { commit: sha('c') }),
    })
    assert.equal(wrongWriter.handoff.action, 'verify-transition')
    assert.equal(wrongWriter.commit, previous)
    const commit = sha(round === 1 ? 'c' : 'd')
    const fixed = await resume(chosen.checkpoint, {
      kind: 'fix', worker: pair.implementer, head: previous, written: written('A1', { commit, summary: 'Dispute R' + round + ': caller already verifies output' }),
    })
    assert.equal(fixed.handoff.reviewedHead, previous)
    assert.deepEqual(fixed.handoff.owners, pair)
    const claim = { head: commit, summary: 'Dispute R' + round + ': caller already verifies output', verified: false }
    assert.deepEqual(fixed.checkpoint.writerClaim, claim)
    assert.deepEqual(fixed.handoff.writerClaim, claim)
    const transition = { kind: 'review', worker: pair.critic, base: baseSha, head: commit,
      findings: [finding('lost result', { id: `R${round + 1}` })], withdrawn: [] }
    if (round === 2) {
      const third = await resume(fixed.checkpoint, transition)
      assert.equal(third.handoff.action, 'triage-pr-findings')
      assert.deepEqual(third.handoff.writerClaim, claim)
      const triage = { kind: 'triage', head: commit, accepted: ['R3'] }
      const wave = await chains({ chains: [[node('A1', { checkpoint: third.checkpoint, transition: triage }), node('A2', { start: true })],
        [node('B1', { start: true })]] })
      assert.equal(wave.result.status, 'decision needed')
      assert.deepEqual(wave.result.chains[0].nodes.map((node) => node.status), ['decision needed', 'not-started'])
      assert.equal(wave.result.chains[0].nodes[0].rounds.length, 3)
      assert.match(wave.result.chains[0].nodes[0].why, /Three accepted review rounds in: lost result/)
      const decision = wave.result.chains[0].nodes[0].checkpoint
      const pretended = { ...decision, stage: 'fix', stopReason: null }
      const bypass = await chains({ chains: [[node('A1', { checkpoint: pretended, transition: {
        kind: 'fix', head: commit, worker: pair.implementer, written: written('A1', { commit: sha('e') }),
      } }), node('A2', { start: true })]] })
      assert.equal(bypass.calls.length, 0)
      assert.equal(bypass.result.status, 'failed')
      assert.match(bypass.result.why, /checkpoint/)
      assert.deepEqual(labels(wave.calls, ['A1', 'A2', 'B1']), ['implement:B1', 'critic:B1:r1'])
    } else {
      checkpoint = (await resume(fixed.checkpoint, transition)).checkpoint
    }
  }
})

test('withdrawn earlier findings do not count toward three review rounds', async () => {
  const initial = await chains({ chains: [[node('A1')]] }, (label) =>
    label.startsWith('critic:') ? { findings: [finding('lost result', { id: 'R1' })] } : undefined)
  let item = initial.result.chains[0].nodes[0]
  for (const [prior, id, next, withdrawn] of [['R1', 'R2', 'c', ['R1']], ['R2', 'R3', 'd', []]]) {
    item = await resume(item.checkpoint, { kind: 'triage', head: item.commit, accepted: [prior] })
    item = await resume(item.checkpoint, { kind: 'fix', head: item.commit, worker: pair.implementer,
      written: written('A1', { commit: next.repeat(40) }) })
    item = await resume(item.checkpoint, { kind: 'review', head: item.commit, base: baseSha, worker: pair.critic,
      findings: [finding('lost result', { id })], withdrawn })
  }
  assert.equal(item.handoff.action, 'triage-pr-findings')
  assert.deepEqual(item.rounds[1].withdrawn, ['R1'])
})

test('wave replay preserves an unfinished sibling and permits only explicit new dispatch', async () => {
  const cfg = { commitOnly: true, noBuilds: true, checks: ['CI docs'], maxRounds: 4 }
  const open = finding('lost result')
  const b = node('B1', { criticModel: 'opus', model: 'sonnet' })
  const initial = await chains({ ...cfg, chains: [[node('A1'), node('A2')], [b]] },
    (label) => label === 'implement:B1' ? written('B1', { needsProof: ['focused proof'], receipt: '/r/stale' })
      : label === 'critic:B1:r1' ? { findings: [open] } : undefined)
  const saved = initial.result.chains[1].nodes[0].checkpoint
  for (const withCheckpoint of [true, false]) {
    const sibling = withCheckpoint ? { ...b, owners: pair, checkpoint: saved } : b
    const replay = await chains({ chains: [[done('A1'), node('A2', { start: true })], [sibling]] })
    assert.deepEqual(replay.calls.map((call) => call.label), ['implement:A2', 'critic:A2:r1'])
    const [result] = replay.result.chains[1].nodes
    if (withCheckpoint) {
      assert.equal(result.commit, headSha)
      assert.deepEqual(result.open, [open])
      assert.deepEqual(result.needsProof, ['focused proof'])
      assert.equal(result.receipt, '/r/stale')
      assert.deepEqual(result.handoff.options, { ...cfg, model: 'sonnet', criticModel: 'opus', criticType: 'critic' })
    } else {
      assert.equal(result.handoff.action, 'verify-checkpoint')
    }
  }
})

test('proof clearance verifies the current head and owed commands before advancing', async () => {
  const initial = await chains({ chains: [[node('A1')]] },
    (label) => label === 'implement:A1' ? written('A1', { needsProof: ['one', 'two'], receipt: '/r/stale' }) : undefined)
  const saved = initial.result.chains[0].nodes[0].checkpoint
  const clearance = { kind: 'proof', head: headSha, commands: ['one'], receipt: '/r/verified' }
  const stale = await resume(saved, { ...clearance, head: baseSha })
  assert.equal(stale.handoff.action, 'verify-transition')
  assert.deepEqual(stale.needsProof, ['one', 'two'])
  const partial = await resume(saved, clearance)
  assert.deepEqual(partial.needsProof, ['two'])
  assert.equal(partial.status, 'handoff')
  const finished = await resume(partial.checkpoint, { ...clearance, commands: ['two'] })
  assert.deepEqual(finished.needsProof, [])
  assert.equal(finished.status, 'converged')
})

test('root can declare case-sensitive branch identity and unknown hosts stay conservative', async () => {
  for (const [branchCase, count] of [['sensitive', 4], ['insensitive', 0], [undefined, 0]]) {
    const a = node('A1', { branch: 'node/Fix' })
    const b = node('B1', { branch: 'node/fix' })
    const options = branchCase ? { branchCase } : {}
    const wave = await chains({ ...options, chains: [[a], [b]] }, (label) =>
      label === 'implement:A1' ? written('A1', { branch: a.branch })
        : label === 'implement:B1' ? written('B1', { branch: b.branch }) : undefined)
    assert.equal(wave.calls.length, count)
    if (!count) assert.match(wave.result.why, /branch node\/fix/)
  }
})

test('malformed root records cannot converge or initiate any worker', async () => {
  const good = done('A1')
  for (const [candidate, why] of [
    [{ ...good, completion: { ...good.completion, pr: {} } }, /completion/],
    [{ ...good, owners: { implementer: 1, critic: 'host' } }, /owners/],
    [node('A1', { checkpoint: {} }), /checkpoint/],
    [node('A1', { transition: { kind: 'fix' } }), /transition/],
  ]) {
    const result = await chains({ chains: [[candidate]] })
    assert.equal(result.calls.length, 0)
    assert.equal(result.result.status, 'failed')
    assert.match(result.result.why, why)
  }
})

test('rejected reports never count, and root can clear findings on the final review', async () => {
  const contested = (round) => finding('contested', { id: 'X' + round })
  const accepted = (round) => finding('different-' + round, { id: 'Y' + round })
  const first = await chains({ maxRounds: 3, chains: [[node('A1')]] }, (label) =>
    label.startsWith('critic:') ? { findings: [contested(1), accepted(1)] } : undefined)
  let item = first.result.chains[0].nodes[0]
  for (let round = 1; round <= 2; round++) {
    item = await resume(item.checkpoint, { kind: 'triage', head: item.commit, accepted: ['Y' + round] })
    const head = (round === 1 ? 'c' : 'd').repeat(40)
    item = await resume(item.checkpoint, { kind: 'fix', head: item.commit, worker: pair.implementer,
      written: written('A1', { commit: head }) })
    item = await resume(item.checkpoint, { kind: 'review', head, base: baseSha, worker: pair.critic,
      findings: round === 1 ? [contested(2), accepted(2)] : [contested(3)], withdrawn: [] })
    assert.equal(item.handoff.action, 'triage-pr-findings')
  }
  assert.equal(item.rounds.length, 3)
  const rootAccepts = await resume(item.checkpoint, { kind: 'triage', head: item.commit, accepted: ['X3'] })
  assert.equal(rootAccepts.status, 'decision needed')
  assert.equal(rootAccepts.why, 'Review round limit reached after triage')
  const rootRejects = await resume(item.checkpoint, { kind: 'triage', head: item.commit, accepted: [] })
  assert.equal(rootRejects.status, 'converged')
  assert.deepEqual(rootRejects.rounds.map((round) => round.accepted), [['Y1'], ['Y2'], []])
})

test('a writer-only checkpoint cannot impersonate reviewed stages or start a successor', async () => {
  const first = await chains({ chains: [[node('A1'), node('A2')]] }, (label) => {
    if (label.startsWith('critic:')) throw new Error('critic transport failed')
  })
  const [written] = first.result.chains[0].nodes
  assert.equal(written.checkpoint.stage, 'review')
  for (const stage of ['triage', 'fix', 'decision', 'acceptance', 'proof', 'bind', 'converged']) {
    const { calls, result } = await chains({ chains: [[node('A1', {
      owners: pair, checkpoint: { ...written.checkpoint, stage },
    }), node('A2', { start: true })]] })
    assert.equal(calls.length, 0)
    assert.equal(result.status, 'failed')
    assert.match(result.why, /checkpoint/)
  }
})

test('replayed convergence needs a current reviewed round and independent host handles', async () => {
  const initial = (await chains({ chains: [[node('A1')]] })).result.chains[0].nodes[0]
  const valid = await resume(initial.checkpoint)
  assert.equal(valid.status, 'converged')
  const self = { implementer: 'worker.one', critic: 'worker.one' }
  const synthetic = { implementer: 'implement:A1', critic: 'critic:A1:r1' }
  for (const checkpoint of [
    { ...valid.checkpoint, owners: self },
    { ...valid.checkpoint, owners: synthetic },
    { ...valid.checkpoint, rounds: [] },
  ]) {
    const { calls, result } = await chains({ chains: [[node('A1', { checkpoint }), node('A2', { start: true })]] })
    assert.equal(calls.length, 0)
    assert.equal(result.status, 'failed')
  }
})

test('a publication checkpoint cannot be relabelled as review or allow a successor to run', async () => {
  const pr = 'https://example.invalid/pull/99'
  const initial = await chains({ commitOnly: true, chains: [[node('A1'), node('A2')]] },
    (label) => label === 'implement:A1' ? written('A1', { pr }) : undefined)
  assert.deepEqual(initial.calls.map((call) => call.label), ['implement:A1'])
  const item = initial.result.chains[0].nodes[0]
  assert.equal(item.checkpoint.stage, 'publication')
  assert.equal(item.pr, pr)
  const transition = { kind: 'review', head: headSha, base: baseSha, worker: pair.critic, findings: [], withdrawn: [] }
  for (const stage of ['review', 'bind', 'converged']) {
    const { calls, result } = await chains({ chains: [[node('A1', { owners: pair,
      checkpoint: { ...item.checkpoint, stage }, transition }), node('A2', { start: true })]] })
    assert.equal(calls.length, 0)
    assert.equal(result.status, 'failed')
    assert.match(result.why, /checkpoint/)
  }
  const held = await resume(item.checkpoint, transition)
  assert.equal(held.checkpoint.stage, 'publication')
  assert.equal(held.pr, pr)
  assert.equal(held.handoff.action, 'verify-transition')
})

test('duplicate IDs in an initial critic result retain a usable review checkpoint', async () => {
  const reported = [finding('ambiguous', { id: 'same' }), finding('other', { id: 'same', title: 'Different finding' })]
  const { result } = await chains({ chains: [[node('A1')]] }, (label) =>
    label === 'implement:A1' ? written('A1', { needsProof: ['docs'], receipt: '/proof/stale' }) : { findings: reported })
  const item = result.chains[0].nodes[0]
  assert.equal(item.handoff.action, 'resume-pr-review')
  assert.match(item.why, /duplicate finding IDs/)
  assert.equal(item.commit, headSha)
  assert.deepEqual(item.rounds, [])
  assert.deepEqual(item.needsProof, ['docs'])
  assert.equal(item.receipt, '/proof/stale')
  const retried = await resume(item.checkpoint, { kind: 'review', head: headSha, base: baseSha,
    worker: pair.critic, findings: [reported[0]], withdrawn: [] })
  assert.equal(retried.handoff.action, 'triage-pr-findings')
  assert.equal(retried.rounds.length, 1)
  assert.deepEqual(retried.needsProof, ['docs'])
})

test('duplicate IDs in a resumed review retain the previously accepted finding and evidence', async () => {
  const accepted = finding('accepted', { id: 'R1' })
  const initial = await chains({ chains: [[node('A1')]] }, (label) =>
    label === 'implement:A1' ? written('A1', { needsProof: ['docs'] }) : { findings: [accepted] })
  const first = initial.result.chains[0].nodes[0]
  const chosen = await resume(first.checkpoint, { kind: 'triage', head: headSha, accepted: ['R1'] })
  const fixedHead = 'c'.repeat(40)
  const fixed = await resume(chosen.checkpoint, { kind: 'fix', head: headSha, worker: pair.implementer,
    written: written('A1', { commit: fixedHead, receipt: '/proof/stale', summary: 'Dispute R1' }) })
  const duplicate = [finding('old', { id: 'R2' }), finding('new', { id: 'R2', title: 'Different finding' })]
  const seen = { kind: 'review', head: fixedHead, base: baseSha, worker: pair.critic, findings: duplicate, withdrawn: ['R1'] }
  for (const identity of [{ head: headSha }, { base: headSha }, { worker: 'misrouted-critic' }]) {
    const stale = await resume(fixed.checkpoint, { ...seen, ...identity })
    assert.equal(stale.handoff.action, 'verify-transition')
    assert.match(stale.why, /transition does not match/)
    assert.deepEqual(stale.checkpoint, fixed.checkpoint)
  }
  const blocked = await resume(fixed.checkpoint, seen)
  assert.equal(blocked.handoff.action, 'resume-pr-review')
  assert.match(blocked.why, /duplicate finding IDs/)
  assert.deepEqual(blocked.checkpoint, fixed.checkpoint)
  assert.deepEqual(blocked.open, [accepted])
  assert.deepEqual(blocked.needsProof, ['docs'])
  assert.equal(blocked.handoff.writerClaim.head, fixedHead)
  const retried = await resume(blocked.checkpoint, { ...seen, findings: [] })
  assert.equal(retried.handoff.action, 'verify-proof')
  assert.equal(retried.handoff.reviewedHead, fixedHead)
  assert.deepEqual(retried.rounds[1].withdrawn, ['R1'])
})
