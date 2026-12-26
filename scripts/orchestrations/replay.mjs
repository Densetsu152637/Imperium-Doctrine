import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

/** Format a SHA-256 prefix for a prompt, schema, or child input. */
export const hash = (text, length = 16) => createHash('sha256').update(String(text)).digest('hex').slice(0, length)
/** Clone a fixture or script value without losing undefined. */
export const clone = (value) => (value === undefined ? undefined : structuredClone(value))
const byText = (a, b) => {
  const x = JSON.stringify(a)
  const y = JSON.stringify(b)
  return x < y ? -1 : x > y ? 1 : 0
}

/** Record effects in order, preserving the path through every nested concurrency barrier. */
export function createTraceRecorder() {
  const trace = []
  const scope = new AsyncLocalStorage()
  const sink = () => scope.getStore() ?? trace

  // The outer barrier still orders the flattened golden trace. Preserve all of the nested paths for tape parity.
  const concurrent = new WeakMap()
  const branchPaths = new WeakMap()
  let barriers = 0

  // Each branch of a barrier records into its own sequence, so its calls keep their order (a verifier before its
  // arbiter). The branches run concurrently, so the barrier appends the sequences sorted by content. A branch that
  // rejects does not hide its siblings: every branch settles first, the events of all of them are recorded, and only
  // then is the first rejection rethrown (so the labels and the agent count include the branches that completed).
  // A branch that throws synchronously is wrapped in an async call, so the throw becomes a rejection of that branch
  // alone: a plain `scope.run(branch, thunk)` would throw out of the map and stop the later siblings from starting.
  const barrier = async (thunks) => {
    const branches = thunks.map(() => [])
    const settled = await Promise.allSettled(thunks.map((thunk, i) => scope.run(branches[i], async () => thunk())))
    const id = ++barriers
    branches.forEach((events, i) => events.forEach((event) => {
      concurrent.set(event, [id, i])
      branchPaths.set(event, [[id, i], ...(branchPaths.get(event) ?? [])])
    }))
    const ordered = branches.map((events) => ({ key: JSON.stringify(events), events })).sort((a, b) => byText(a.key, b.key))
    sink().push(...ordered.flatMap((branch) => branch.events))
    const failure = settled.find((outcome) => outcome.status === 'rejected')
    if (failure) throw failure.reason
    return settled.map((outcome) => outcome.value)
  }
  const record = (event) => sink().push(event)
  return { trace, concurrent, branchPaths, record, barrier }
}

/** Replay child workflows and record each actual launch and settlement, including rejected lookups. */
export function createChildReplay({ fixture, tier, currentPhase, record, missing, childWorkflow }) {
  const children = []
  // Classify by event identity so an agent label beginning with workflow: stays an agent.
  const childEvents = new WeakSet()
  const childSpans = new WeakMap()
  const workflows = fixture.workflows ?? {}
  const workflowReplies = fixture.workflowReplies ?? {}
  let childClock = 0

  const workflow = async (name, input) => {
    const key = typeof name === 'string' ? name : JSON.stringify(name)
    const event = {
      phase: currentPhase(),
      label: `workflow:${key}`,
      profile: null,
      tier,
      isolation: null,
      schema: null,
      promptHash: hash(JSON.stringify(input ?? null)),
    }
    childEvents.add(event)
    record(event)
    const child = { name: key, input: clone(input ?? null), resolved: false }
    children.push(child)
    const span = { start: ++childClock, end: null }
    childSpans.set(event, span)
    try {
      const value = await childResponse(key, child.input)
      child.resolved = true
      return value
    } finally {
      span.end = ++childClock
    }
  }

  // Even an in-memory reply settles asynchronously, so the recorded lifetimes include overlapping starts.
  const childResponse = async (key, input) => {
    if (childWorkflow) return childWorkflow(key, input)
    if (Object.hasOwn(workflowReplies, key)) {
      const replies = workflowReplies[key]
      if (replies && typeof input?.id === 'string' && Object.hasOwn(replies, input.id)) return clone(replies[input.id])
      missing.push(`workflow ${key} reply for ${input?.id ?? '(missing id)'}`)
      throw new Error(`fixture has no reply for ${key} with this input id`)
    }
    if (!Object.hasOwn(workflows, key)) missing.push(`workflow ${key}`)
    // A null entry is a name the host does not register: the call throws, as a live host would.
    if (!Object.hasOwn(workflows, key) || workflows[key] === null) throw new Error(`workflow ${key} is not registered`)
    return clone(workflows[key])
  }
  return { workflow, children, childEvents, childSpans }
}
