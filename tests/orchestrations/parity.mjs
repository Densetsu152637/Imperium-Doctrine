// The Ratio parity inputs: generated prompt text and fixtures are current. `ratio test` does the comparison itself.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runWorkflow } from '../../scripts/orchestrations/runtime.mjs'
import { test } from 'node:test'
import { packagesOf, SUPPORT } from '../../.github/ratio-packages.mjs'
import { PARITY, difference, dispatches, ratioBlock, scriptBlock, stale, withBlock } from '../../.github/ratio-parity.mjs'

test('every declared workflow package has executable trace parity coverage', () => {
  const manifest = readFileSync(new URL('../../imperium-workflow.toml', import.meta.url), 'utf8')
  const packages = packagesOf(manifest)
  assert.equal(packages.ok, true)
  assert.deepEqual(PARITY.toSorted(), packages.value.map(({ name }) => name).filter((name) => name !== SUPPORT).toSorted())
})

test('the shared prompt text and the parity fixtures are current', async () => {
  assert.deepEqual((await stale()).map(({ path }) => path), [])
})

test('one template gives both languages, with their own escapes', () => {
  const prompts = { judge: 'Say "{word}" {x}\n`${`' }
  assert.equal(scriptBlock(prompts), 'const PROMPTS = {\n  judge: (v) => `Say "${v.word}" ${v.x}\\n\\`\\${\\``,\n}')
  assert.equal(ratioBlock(prompts), 'fn judge_prompt(word: Untrusted<Str>, x: Untrusted<Str>) -> Untrusted<Str> {\n  "Say \\"{word}\\" {x}\\n`$\\{`"\n}')
  assert.equal(withBlock('no markers', 'x'), null)
})

test('the tape reader keeps order and branches, and reports the first difference', () => {
  const line = (key, text) => JSON.stringify({ e: key, v: ['s', text] })
  const tape = [
    line('test@0/e1#0', 'PARITY-TIER:1'),
    line('test@0/c1#0.b1/e2#0', 'PARITY:b'),
    line('test@0/c1#0.b0/e2#0', 'PARITY:a'),
    JSON.stringify({ e: 'test@0/e3#0', k: 'invalid', x: { msg: 'no scripted result for `read_file`' } }),
  ].join('\n')
  const made = dispatches(tape)[1]
  const wanted = [{ id: 'a', barrier: 1, branch: 0 }, { id: 'b', barrier: 1, branch: 1 }]
  assert.match(difference(wanted, made), /^step 2: the script sends nothing, the package sent "unexpected"$/)
  assert.equal(difference(wanted, made.slice(0, 2)), null)
  assert.match(difference(wanted, [{ id: 'a', barrier: null }, { id: 'b', barrier: null }]), /^step 1: /)
})

test('scenario and tier markers identify tapes even with no matching call', () => {
  const line = (index, text) => JSON.stringify({ e: 'test@0/e' + index + '#0', v: ['s', text] })
  const tape = [
    line(0, 'PARITY-TIER:1'),
    line(1, 'PARITY-TIER:checks:1'),
    line(2, 'PARITY:changed "prompt"'),
    line(3, 'PARITY-TIER:checks:2'),
  ].join('\n')
  assert.deepEqual(dispatches(tape)[1], [])
  assert.equal(dispatches(tape)[2], undefined)
  const checks = dispatches(tape, 'checks')
  assert.equal(checks[1][0].id, 'changed "prompt"')
  assert.deepEqual(checks[2], [])
  assert.match(difference([], checks[1]), /^step 1: the script sends nothing/)
})

test('nested concurrent calls commute only inside their barrier', () => {
  const line = (key, id) => JSON.stringify({ e: 'test@0/' + key, v: ['s', id] })
  const mark = line('e0#0', 'PARITY-TIER:1')
  const a = line('c1#0.b0/c2#0.b0/e1#0', 'PARITY:a')
  const b = line('c1#0.b0/c2#0.b1/e2#0', 'PARITY:b')
  const c = line('c1#0.b0/e3#0', 'PARITY:c')
  const peer = line('c1#0.b1/e4#0', 'PARITY:peer')
  const calls = (...rows) => dispatches([mark, ...rows].join('\n'))[1]
  const expected = calls(a, b, c, peer)
  assert.equal(difference(expected, calls(peer, b, a, c)), null)
  assert.match(difference(expected, calls(a, line('c1#0.b0/e2#0', 'PARITY:b'), c, peer)), /^step 1:/)
  assert.match(difference(expected, calls(c, b, a, peer)), /^step 1:/)
})

const roadmapSource = () => readFileSync(new URL('../../workflows/swarm-roadmap.js', import.meta.url), 'utf8')
const roadmapFixture = () => JSON.parse(readFileSync(new URL('../../orchestrations/swarm-roadmap/fixture.json', import.meta.url), 'utf8'))

test('the script falls back only after the preferred roadmap child name is missing', async () => {
  const source = roadmapSource()
  const fixture = roadmapFixture()
  const { implementNode: selector, ...args } = fixture.args
  const fallback = { ...fixture, workflows: { 'doctrine:implement-node': null } }
  const failed = { ...fallback, workflows: { ...fallback.workflows, 'implement-node': null }, workflowReplies: {} }
  const attempts = (run) => run.children.map(({ name, resolved }) => [name, resolved])
  assert.equal(selector, 'implement-node')

  const succeeded = await runWorkflow({ source, args: { ...args, tier: 1 }, tier: 1, fixture: fallback })
  assert.deepEqual(attempts(succeeded), [['doctrine:implement-node', false], ['implement-node', true]])
  assert.deepEqual(succeeded.result.delivered.map(({ id }) => id), ['EX/1'])

  const stopped = await runWorkflow({ source, args: { ...args, tier: 1 }, tier: 1, fixture: failed })
  assert.deepEqual(attempts(stopped), [['doctrine:implement-node', false], ['implement-node', false]])
  assert.deepEqual(stopped.result.delivered, [])
  assert.deepEqual(stopped.result.failed, ['EX/1'])
})

test('unbound child receipts keep the launched JavaScript writer scope reserved', async () => {
  const source = roadmapSource()
  const fixture = roadmapFixture()
  const [first, dependent, , other] = fixture.agents.plan.nodes
  const nodes = [{ ...first, paths: ['src/shared'] }, dependent, { ...other, paths: ['src/shared/part'] }]
  const replies = fixture.workflowReplies['implement-node']
  const { id, ...body } = replies[other.id]
  for (const identity of [{ id }, {}]) {
    for (const live of [{ pr: 'https://example.invalid/pull/27' }, { handoff: { action: 'triage-pr-findings' } }]) {
      const reply = { ...body, ...identity, ...live }
      const workflowReplies = { 'implement-node': { ...replies, [first.id]: reply } }
      const run = await runWorkflow({
        source, args: { ...fixture.args, nodes, tier: 2, stack: true }, tier: 2,
        fixture: { ...fixture, workflowReplies },
      })
      assert.equal(run.error, null)
      assert.deepEqual(run.children.map(({ input }) => input.id), [first.id])
      assert.deepEqual(run.result.delivered, [])
      assert.deepEqual(run.result.failed, [first.id])
      assert.equal(run.result.readyAfterMerge.includes(dependent.id), false)
      assert.deepEqual(run.result.blocked, [{ id: other.id, reason: 'overlapping write reservation' }])
    }
  }
})
