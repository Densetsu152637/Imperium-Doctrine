import { replyProblems } from '../orchestrations/schema.mjs'

export const coordinationSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    decision: { type: 'string', enum: ['assign', 'complete', 'block'] },
    assignments: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { id: { type: 'string' }, order: { type: 'integer' } }, required: ['id', 'order'] } },
    summary: { type: 'string' },
  },
  required: ['decision', 'assignments', 'summary'],
}

function validateCandidate(candidate, index) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error(`Coordinator candidate ${index} must be an object`)
  for (const key of ['id', 'role', 'phase', 'brief', 'agentType']) {
    if (typeof candidate[key] !== 'string' || !candidate[key].trim()) throw new Error(`Coordinator candidate ${index} needs ${key}`)
  }
  if (candidate.isolation != null && typeof candidate.isolation !== 'string') throw new Error(`Coordinator candidate ${index} has invalid isolation`)
  if (candidate.label !== undefined && (typeof candidate.label !== 'string' || !candidate.label)) throw new Error(`Coordinator candidate ${index} has invalid label`)
  if (candidate.child !== undefined && (typeof candidate.child !== 'string' || !candidate.child)) throw new Error(`Coordinator candidate ${index} has invalid child`)
  if (candidate.child && candidate.label) throw new Error(`Coordinator candidate ${index} cannot be both child and agent`)
  if (!candidate.child && !candidate.label) throw new Error(`Coordinator candidate ${index} needs a worker label`)
}

/** Invocation-scoped coordinator context; all turns share one transcript and assignment ledger. */
export function createCoordinator({ invocationId, workflow, call, record }) {
  const transcript = []
  const assignments = new Map()
  const finished = new Set()
  async function turn(event, phase, candidates, brief = '') {
    const request = { version: 'dct-orch-run/v1', invocationId, workflow, event, phase: phase ?? null, brief, candidates, outcomes: transcript.filter(item => item.event === 'outcome') }
    let answer
    let lastError
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        answer = await call({ request, transcript: [...transcript], attempt })
        const problems = replyProblems(coordinationSchema, answer)
        if (problems.length) throw new Error('Malformed coordinator response: ' + problems.join(', '))
        lastError = null
        break
      } catch (error) {
        lastError = error
        if (error?.unavailable || attempt === 1) break
      }
    }
    if (lastError) throw new Error(`Coordinator ${event} failed: ${lastError.message}`)
    const offered = new Map(candidates.map(candidate => [candidate.id, candidate]))
    if (answer.decision === 'block') throw new Error(`Coordinator blocked ${workflow}: ${answer.summary}`)
    if (answer.decision === 'complete' && (answer.assignments.length || candidates.length)) throw new Error('Coordinator complete response left available work unassigned')
    if (answer.decision === 'assign' && answer.assignments.length !== candidates.length) throw new Error('Coordinator assignment must cover every available candidate')
    for (let index = 0; index < answer.assignments.length; index++) {
      const item = answer.assignments[index]
      if (!item || item.order !== index || typeof item.id !== 'string' || !offered.has(item.id)) throw new Error('Coordinator assigned unavailable work or invalid order')
      if (assignments.has(item.id) || finished.has(item.id)) throw new Error(`Coordinator reassigned work: ${item.id}`)
    }
    const entry = { event, phase: phase ?? null, decision: answer.decision, assignments: answer.assignments, summary: answer.summary }
    for (const item of answer.assignments) assignments.set(item.id, offered.get(item.id))
    transcript.push(entry)
    record?.(entry)
    return answer
  }
  return {
    async plan(options) {
      if (!['plan', 'continue'].includes(options.event) || !Array.isArray(options.candidates)) throw new Error('Invalid coordinator planning request')
      options.candidates.forEach(validateCandidate)
      if (new Set(options.candidates.map(item => item.id)).size !== options.candidates.length) throw new Error('Duplicate coordinator candidate ID')
      if (options.event === 'plan' && transcript.length) throw new Error('Coordinator plan already started')
      if (options.event === 'continue' && !assignments.size) throw new Error('Coordinator continuation has no prior assignment')
      return turn(options.event, options.phase, options.candidates, options.brief ?? '')
    },
    claim(id, actual, kind = 'agent') {
      const candidate = assignments.get(id)
      if (!candidate || finished.has(id)) throw new Error(`Unassigned coordinator work: ${id}`)
      if (kind === 'child') {
        if (candidate.child !== actual.child) throw new Error(`Child does not match coordinator assignment: ${id}`)
      } else if ((candidate.label ?? actual.label) !== actual.label || candidate.agentType !== actual.agentType || candidate.brief !== actual.brief ||
        (candidate.phase ?? null) !== (actual.phase ?? null) || (candidate.isolation ?? null) !== (actual.isolation ?? null)) {
        throw new Error(`Worker does not match coordinator assignment: ${id}`)
      }
      return candidate
    },
    outcome(id, ok, summary = '') {
      if (!assignments.has(id) || finished.has(id)) throw new Error(`No active coordinator assignment: ${id}`)
      finished.add(id)
      const entry = { event: 'outcome', id, status: ok ? 'completed' : 'failed', summary: String(summary).slice(0, 2000) }
      transcript.push(entry)
      record?.(entry)
    },
    failPending(summary) {
      for (const id of assignments.keys()) {
        if (finished.has(id)) continue
        finished.add(id)
        const entry = { event: 'outcome', id, status: 'failed', summary: String(summary).slice(0, 2000) }
        transcript.push(entry)
        record?.(entry)
      }
    },
    get transcript() { return [...transcript] },
    get pendingCount() { return [...assignments.keys()].filter(id => !finished.has(id)).length },
  }
}

export function isCoordinationCall(options) {
  return options?.coordination && typeof options.coordination === 'object' && !Array.isArray(options.coordination)
}

export function normalizeWorkMarker(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const marker = value.coordination
  if (!marker || typeof marker !== 'object' || Array.isArray(marker) || marker.event !== 'work') return null
  if (typeof marker.id !== 'string' || !marker.id) throw new Error('Invalid coordinator work marker')
  const { coordination, ...data } = value
  return { id: marker.id, data }
}
