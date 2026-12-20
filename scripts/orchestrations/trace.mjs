// The trace harness: runs a built-in workflow script in Node against canned results (a fixture) and records every
// call it makes. The host shims are `agent`, `parallel`, `pipeline`, `phase`, `log`, `workflow`, `args` and `budget`.
// The trace is what a golden file pins: one event per agent or child-workflow call, in order. Branches of a
// `parallel` or `pipeline` barrier run concurrently, so the barrier records each branch's calls as one sequence and
// lists the sequences as a multiset, sorted by content: the order inside a branch is kept, the order between
// branches is not.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { valueProblems } from './schema.mjs'

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const HOST = ['agent', 'parallel', 'pipeline', 'phase', 'log', 'workflow', 'args', 'budget']

/** The event fields, in the order every golden file writes them. */
export const EVENT_FIELDS = ['phase', 'label', 'profile', 'tier', 'isolation', 'schema', 'promptHash']

export const hash = (text, length = 16) => createHash('sha256').update(String(text)).digest('hex').slice(0, length)
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
const byText = (a, b) => {
  const x = JSON.stringify(a)
  const y = JSON.stringify(b)
  return x < y ? -1 : x > y ? 1 : 0
}

/** The script source with its `export const meta` turned into a plain binding, so it runs as a function body. */
export function bodyOf(source) {
  if (!/^export const meta = /m.test(source)) throw new Error('a workflow script must begin with `export const meta = {`')
  return source.replace(/^export const meta = /m, 'const meta = ')
}

/**
 * Run one script under a fixture and tier. Returns the script's return value, the trace (events in order), the
 * log lines, and `missing`: each agent label or child workflow the script asked for that the fixture does not hold.
 */
export async function runWorkflow({ source, args, tier, fixture }) {
  const trace = []
  const logs = []
  const missing = []
  const scope = new AsyncLocalStorage()
  const state = { phase: null }
  const agents = fixture.agents ?? {}
  const workflows = fixture.workflows ?? {}
  const sink = () => scope.getStore() ?? trace

  // Each branch of a barrier records into its own sequence, so its calls keep their order (a verifier before its
  // arbiter). The branches run concurrently, so the barrier appends the sequences sorted by content.
  const barrier = async (thunks) => {
    const branches = thunks.map(() => [])
    const results = await Promise.all(thunks.map((thunk, i) => scope.run(branches[i], thunk)))
    const ordered = branches.map((events) => ({ key: JSON.stringify(events), events })).sort((a, b) => byText(a.key, b.key))
    sink().push(...ordered.flatMap((branch) => branch.events))
    return results
  }

  const agent = async (prompt, options = {}) => {
    const label = options.label ?? null
    sink().push({
      phase: options.phase ?? state.phase ?? null,
      label,
      profile: options.agentType ?? null,
      tier,
      isolation: options.isolation ?? null,
      schema: options.schema === undefined ? null : hash(JSON.stringify(options.schema), 12),
      promptHash: hash(prompt),
    })
    if (!Object.hasOwn(agents, label)) {
      missing.push(`agent ${label}`)
      return null
    }
    const value = clone(agents[label])
    if (options.schema !== undefined) {
      const problems = valueProblems(options.schema, value)
      if (problems.length) throw new Error(`fixture for ${label} breaks its schema: ${problems.join('; ')}`)
    }
    return value
  }

  const workflow = async (name, input) => {
    const key = typeof name === 'string' ? name : JSON.stringify(name)
    sink().push({
      phase: state.phase,
      label: `workflow:${key}`,
      profile: null,
      tier,
      isolation: null,
      schema: null,
      promptHash: hash(JSON.stringify(input ?? null)),
    })
    if (!Object.hasOwn(workflows, key)) {
      missing.push(`workflow ${key}`)
      throw new Error(`workflow ${key} is not registered`)
    }
    // A null entry is a name the host does not register: the call throws, as a live host would.
    if (workflows[key] === null) throw new Error(`workflow ${key} is not registered`)
    return clone(workflows[key])
  }

  const parallel = (items) => barrier(items.map((item) => (typeof item === 'function' ? item : async () => item)))
  const pipeline = (items, ...stages) => barrier(items.map((item) => async () => {
    let value = item
    for (const stage of stages) value = await stage(value, item)
    return value
  }))
  const phase = (title) => {
    state.phase = title
  }
  const log = (message) => {
    logs.push(String(message))
  }

  const fn = new AsyncFunction(...HOST, bodyOf(source))
  const result = await fn(agent, parallel, pipeline, phase, log, workflow, clone(args), clone(fixture.budget ?? null))
  return { result: clone(result), trace, logs, missing }
}

/** Golden file text: one event per line, tiers in ascending order, fields in EVENT_FIELDS order. */
export function formatGolden(traces) {
  const tiers = Object.keys(traces).sort()
  const lines = ['{']
  tiers.forEach((tier, i) => {
    const events = traces[tier]
    lines.push(`  "${tier}": [`)
    events.forEach((event, j) => {
      const ordered = Object.fromEntries(EVENT_FIELDS.map((field) => [field, event[field] ?? null]))
      lines.push(`    ${JSON.stringify(ordered)}${j < events.length - 1 ? ',' : ''}`)
    })
    lines.push(`  ]${i < tiers.length - 1 ? ',' : ''}`)
  })
  lines.push('}', '')
  return lines.join('\n')
}
