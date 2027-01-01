export const meta = {
  name: 'innovate',
  description: 'Doctrine innovation panel: a small fixed panel of innovators, each leaning in one named direction, then one judge that dedupes, tiers and synthesizes',
  whenToUse: 'An open problem or concept space where breadth of approach matters more than depth: new ideas, designs or research directions.',
  phases: [
    { title: 'Coordinate', detail: 'root-authorized coordinator assigns available work and closes the invocation' },
    { title: 'Ideate', detail: 'one innovator per lens, each told the other lenses so ideas do not overlap' },
    { title: 'Judge', detail: 'one critic scores, dedupes and tiers every idea and synthesizes the best' },
  ],
}

// doctrine:tiers:begin
const TIERS = (typeof tiers !== 'undefined' && tiers) || {"economy":"haiku","specialist":"sonnet","frontier":"opus"}
// doctrine:tiers:end

// doctrine:reply-schemas:begin
const STRICT_REPLIES = {
  Ideas: {"type":"object","properties":{"ideas":{"type":"array","items":{"type":"object","properties":{"experiment":{"type":"string"},"idea":{"type":"string"},"title":{"type":"string"}},"required":["experiment","idea","title"],"additionalProperties":false}}},"required":["ideas"],"additionalProperties":false},
  Judgment: {"type":"object","properties":{"ideas":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"idea":{"type":"string"},"lens":{"type":"string"},"reason":{"type":"string"},"score":{"type":"number"},"tier":{"type":"string","enum":["promising","speculative","reject"]},"title":{"type":"string"}},"required":["id","idea","lens","reason","tier","title"],"additionalProperties":false}},"next":{"type":"array","items":{"type":"string"}},"synthesis":{"type":"string"}},"required":["ideas","next","synthesis"],"additionalProperties":false},
}
// doctrine:reply-schemas:end
const strictReplies = args?.replyFormat === 'ratio-strict-v1'
const replySchema = (legacy, report) => strictReplies ? STRICT_REPLIES[report] : legacy

// Prompt text comes from orchestrations/innovate/prompts.json (.github/ratio-parity.mjs --write).
// doctrine:prompts:begin
const PROMPTS = {
  context: (v) => `\nContext: ${v.context}`,
  ideate: (v) => `Innovation panel, lens "${v.name}": ${v.lean}.\nProblem: ${v.problem}${v.context}\nPropose up to ${v.count} distinct ideas that come from this lens only; the other panelists cover ${v.others}, so do not drift into their directions. For each, give a title, the idea and the cheapest test that would prove or kill it. Propose only: edit or commit nothing. Do not push any branch. Do not merge a pull request or push a merge to any remote branch. Do not manually rerun or trigger CI jobs.`,
  judge: (v) => `Judge an innovation panel for the problem: ${v.problem}${v.context}\nMerge duplicates across lenses, then tier every idea (promising, speculative, reject) with a 0-10 score and a reason grounded in feasibility, novelty and the cost of its test. Synthesize the strongest direction, grafting the best parts of runners-up, and list concrete next steps. Edit or commit nothing. Do not push any branch. Do not merge a pull request or push a merge to any remote branch. Do not manually rerun or trigger CI jobs.\nIdeas:\n${v.ideas}`,
}
// doctrine:prompts:end

/*
 * Imperium Doctrine built-in workflow: innovate. Proposes only; edits, pushes and merges nothing. Swarm size: a fixed
 * Class: feature swarm (needs its trigger word). Nesting: none (no child workflows).
 * panel of N lenses (tier 1: 2, tier 2: 5, tier 3: 6; explicit `lenses` win above tier 1) plus one judge. No duplicates: each
 * innovator sees the other lenses and stays in its own.
 *
 * args (object; a string is read as the problem):
 *   problem     string     the open problem or concept space
 *   context     string     optional constraints, prior work, what has been ruled out
 *   lenses      [{ name, lean }] or [string]   optional explicit directions
 *   tier        number     optional intensity 1-3 (default 2)
 *   ideas       number     optional ideas per innovator (default 4)
 *
 * returns {
 *   problem, lenses: [string],
 *   ideas: [{ id, lens, title, idea, tier: 'promising' | 'speculative' | 'reject', score, reason }],
 *   synthesis: string, next: [string], failedLenses: [string],
 * }
 */

// Model per stage at the minimum capable tier (Doctrine minimum-capable rule): ECON (haiku) for explorers and source
// sweeps, SPEC (sonnet) for critics, debuggers, researchers, architects and innovators, FRONT (opus) only for a security
// auditor on a boundary.
const ECON = { model: TIERS.economy, effort: 'low' }
const SPEC = { model: TIERS.specialist, effort: 'medium' }
const FRONT = { model: TIERS.frontier, effort: 'high' }

const COORDINATION = {
  type: 'object',
  properties: {
    decision: { type: 'string', enum: ['assign', 'complete', 'block'] },
    assignments: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, order: { type: 'integer' } }, required: ['id', 'order'] } },
    summary: { type: 'string' },
  },
  required: ['decision', 'assignments', 'summary'],
}
let coordinatorStarted = false
let planning = Promise.resolve()
async function coordinatedWave(tasks) {
  if (!tasks.length) return []
  const pending = new Map(tasks.map((task) => [task.id, task]))
  const values = new Map()
  while (pending.size) {
    const candidates = [...pending.values()].map(({ id, prompt, options }) => ({ id, label: options.label, role: options.agentType, phase: options.phase, brief: prompt, isolation: options.isolation }))
    const plan = planning.then(async () => {
      const response = await agent(
        `Coordinate the ${meta.name} workflow for this invocation. Problem: ${a.problem || ''}. Context: ${a.context || ''}. Assign only declared available work, in a useful order. Do not invent work, widen permissions, start nested swarms, or authorize edits, commits, pushes, merges or CI. Report a blocker when work cannot proceed. Candidates:\n${JSON.stringify(candidates)}`,
        { label: coordinatorStarted ? 'orchestrator:continue' : 'orchestrator:plan', phase: 'Coordinate', schema: COORDINATION, model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:orchestrator', coordination: { event: coordinatorStarted ? 'continue' : 'plan', candidates } }
      )
      coordinatorStarted = true
      if (!response || !['assign', 'complete', 'block'].includes(response.decision) || !Array.isArray(response.assignments)) throw new Error('Coordinator returned a malformed plan')
      if (response.decision === 'block') throw new Error(`Coordinator blocked ${meta.name}: ${response.summary}`)
      if (response.decision !== 'assign' || !response.assignments.length) throw new Error(`Coordinator did not assign available ${meta.name} work`)
      const ids = new Set(candidates.map((candidate) => candidate.id))
      const assigned = [...response.assignments].sort((a, b) => a.order - b.order)
      if (assigned.some((item, index) => !ids.has(item.id) || item.order !== index) || new Set(assigned.map((item) => item.id)).size !== assigned.length) throw new Error('Coordinator returned invalid assignments')
      return assigned.map((item) => pending.get(item.id))
    })
    planning = plan.then(() => undefined, () => undefined)
    const assigned = await plan
    const results = await parallel(assigned.map((task) => () => agent(task.prompt, { ...task.options, model: task.options.model, coordination: { event: 'work', id: task.id } })))
    assigned.forEach((task, index) => { values.set(task.id, results[index]); pending.delete(task.id) })
  }
  return tasks.map((task) => values.get(task.id))
}
async function closeCoordination() {
  const response = await planning.then(() => agent(
    `Review the ${meta.name} outcomes and close this invocation. Report any blocker; otherwise mark complete. No new work is available.`,
    { label: 'orchestrator:continue', phase: 'Coordinate', schema: COORDINATION, model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:orchestrator', coordination: { event: 'continue', candidates: [] } }
  ))
  if (!response || response.decision !== 'complete' || response.assignments.length) throw new Error('Coordinator did not complete the workflow cleanly')
}

const a = typeof args === 'string' ? { problem: args } : (args || {})
const TIER = a.tier || 2
const DEFAULT_LENSES = [
  { name: 'first principles', lean: 'rebuild the problem from its physical, mathematical or information-theoretic limits' },
  { name: 'cross-domain analogy', lean: 'borrow mechanisms that already work in unrelated fields' },
  { name: 'inversion', lean: 'question the framing: invert the goal, remove an assumed constraint, solve the opposite problem' },
  { name: 'minimal viable', lean: 'the smallest testable idea that proves or kills the concept fast and cheaply' },
  { name: 'failure-mode first', lean: 'start from how current approaches fail and design around those failures' },
  { name: 'user and operator', lean: 'start from the people who build, run or depend on the result' },
]
const size = TIER <= 1 ? 2 : TIER >= 3 ? 6 : 5
const asked = (a.lenses || DEFAULT_LENSES.slice(0, size)).map((l) => (typeof l === 'string' ? { name: l, lean: l } : l))
// Tier 1 is at most 3 agents in total: 2 lenses plus the judge, even when more lenses were given.
const lenses = TIER <= 1 ? asked.slice(0, 2) : asked
if (lenses.length < asked.length) log(`tier 1 cap: lenses not run: ${asked.slice(2).map((l) => l.name).join(', ')}`)
const PER = a.ideas || 4
const ctx = a.context ? PROMPTS.context({ context: a.context }) : ''

const IDEAS = {
  type: 'object',
  properties: { ideas: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, idea: { type: 'string' }, test: { type: 'string' } }, required: ['title', 'idea', 'test'] } } },
  required: ['ideas'],
}
const JUDGED = {
  type: 'object',
  properties: {
    ideas: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, lens: { type: 'string' }, title: { type: 'string' }, idea: { type: 'string' }, tier: { type: 'string', enum: ['promising', 'speculative', 'reject'] }, score: { type: 'number' }, reason: { type: 'string' } }, required: ['id', 'lens', 'title', 'idea', 'tier', 'score', 'reason'] } },
    synthesis: { type: 'string' },
    next: { type: 'array', items: { type: 'string' } },
  },
  required: ['ideas', 'synthesis', 'next'],
}

log(`innovate (tier ${TIER}): ${lenses.length} lenses -> ${lenses.length} innovators + 1 judge: ${lenses.map((l) => l.name).join(', ')}`)
phase('Ideate')
const others = (l) => lenses.filter((x) => x !== l).map((x) => x.name).join(', ')
const ideaTasks = lenses.map((l) => {
  const options = { label: `ideate:${l.name}`, phase: 'Ideate', schema: replySchema(IDEAS, 'Ideas'), model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:innovator' }
  return { id: options.label, prompt: PROMPTS.ideate({ name: l.name, lean: l.lean, problem: a.problem || '', context: ctx, count: PER, others: others(l) }), options }
})
const raw = await coordinatedWave(ideaTasks)
const failedLenses = lenses.filter((l, i) => !raw[i]).map((l) => l.name)
if (failedLenses.length) log(`Lenses with no ideas (agent failed): ${failedLenses.join(', ')}`)
const pool = raw.flatMap((r, i) => (r?.ideas || []).map((x, j) => ({ id: `L${i + 1}-${j + 1}`, lens: lenses[i].name, ...(strictReplies ? { title: x.title, idea: x.idea, test: x.experiment } : x) })))

phase('Judge')
const judgeOptions = { label: 'judge', phase: 'Judge', schema: replySchema(JUDGED, 'Judgment'), model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:critic' }
const judged = pool.length ? (await coordinatedWave([{ id: judgeOptions.label, prompt: PROMPTS.judge({ problem: a.problem || '', context: ctx, ideas: JSON.stringify(pool, null, 1) }), options: judgeOptions }]))[0] : null

await closeCoordination()
return {
  problem: a.problem || '',
  lenses: lenses.map((l) => l.name),
  ideas: judged?.ideas || pool.map((x) => ({ ...x, tier: 'speculative', score: null, reason: 'not judged' })),
  synthesis: judged?.synthesis || null,
  next: judged?.next || [],
  failedLenses,
}
