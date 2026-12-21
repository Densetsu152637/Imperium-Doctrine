export const meta = {
  name: 'review-changes',
  description: 'Doctrine critic gate on a diff range: pick review dimensions, find per dimension, dedupe, adversarially verify with two lenses, report a verdict',
  whenToUse: 'Before merging or closing a change: gate one branch or commit range with independent critics instead of a single review.',
  phases: [
    { title: 'Scope', detail: 'one explorer maps the diff and picks the dimensions' },
    { title: 'Find', detail: 'one critic per dimension; an auditor for the security dimension' },
    { title: 'Verify', detail: 'dedupe, then two refuting lenses per batch; arbiter on disagreement' },
    { title: 'Report', detail: 'verdict: no findings, or confirmed findings by severity' },
  ],
}

/*
 * Imperium Doctrine built-in workflow: review-changes. Read-only; never edits, pushes or merges.
 * Class: procedure (the implementation gate). Nesting: none (no child workflows).
 *
 * args (object; a string is read as the range in the current checkout):
 *   repo        string     absolute checkout path (default: the session's working directory)
 *   range       string     git range, e.g. "origin/main...HEAD" (default)
 *   brief       string     optional: what the change is meant to do (the acceptance the critics judge against)
 *   dimensions  [string]   optional: override the scout's dimensions
 *   batch       number     optional: findings per verifier batch (default 12)
 *   tier        number     optional intensity 1-3 (default 2): tier 1 is 2 agents (one all-dimension critic, one
 *                          verifier, no scout); tier 3 adds a third verify lens and the majority decides
 *
 * returns {
 *   range, dimensions: [string], securityBoundary: boolean,
 *   verdict: 'no-findings' | 'findings' | 'incomplete' (a dimension or verify batch failed: re-run before trusting it),
 *   findings: [{ id, dimension, severity, title, location, evidence, fix, verify }],
 *   rejected: number, coverage: { files: number, failedDimensions: [string], unverifiedBatches: number },
 *   error: string (set only on the early return when the scope agent failed and the gate did not run),
 * }
 */

// Model per stage at the minimum capable tier (Doctrine minimum-capable rule): ECON (haiku) for explorers and source
// sweeps, SPEC (sonnet) for critics, debuggers, researchers, architects and innovators, FRONT (opus) only for a security
// auditor on a boundary.
const ECON = { model: 'haiku', effort: 'low' }
const SPEC = { model: 'sonnet', effort: 'medium' }
const FRONT = { model: 'opus', effort: 'high' }
const stageOf = (name) => (/secur/i.test(name) ? FRONT : SPEC)

const input = typeof args === 'string' ? { range: args } : (args || {})
const where = input.repo ? `the checkout at ${input.repo}` : 'the current checkout'
const range = input.range || 'origin/main...HEAD'
const TIER = input.tier || 2
const BATCH = input.batch || 12
const RULES = 'Read-only: do not edit files, commit, push or merge. Do not run builds or full test suites; read the diff and the code around it. Every finding needs path:line, evidence, impact and the smallest fix. No style nitpicks.'
const SEV = ['critical', 'high', 'medium', 'low']

const SCOPE = {
  type: 'object',
  properties: {
    files: { type: 'number' },
    summary: { type: 'string' },
    securityBoundary: { type: 'boolean' },
    dimensions: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, focus: { type: 'string' } }, required: ['name', 'focus'] } },
  },
  required: ['files', 'summary', 'securityBoundary', 'dimensions'],
}
const FINDINGS = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, severity: { type: 'string', enum: SEV }, title: { type: 'string' }, location: { type: 'string' }, evidence: { type: 'string' }, fix: { type: 'string' } },
        required: ['id', 'severity', 'title', 'location', 'evidence', 'fix'],
      },
    },
  },
  required: ['findings'],
}
const VERDICTS = {
  type: 'object',
  properties: { verdicts: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, real: { type: 'boolean' }, severity: { type: 'string', enum: SEV }, reason: { type: 'string' } }, required: ['id', 'real', 'severity', 'reason'] } } },
  required: ['verdicts'],
}

// Tier 1 ("cook"): 2 agents in total. One critic covers every dimension (no scout), one verifier refutes its findings.
if (TIER <= 1) {
  log('tier 1: 1 critic over all dimensions + 1 verifier (no scout, no arbiter)')
  phase('Find')
  const one = await agent(
    `Critic gate on ${range} in ${where}${input.brief ? `. Intended behaviour: ${input.brief}` : ''}. Cover correctness, security, tests and docs alignment in one pass and find defects that could change acceptance. ${RULES} Prefix ids with D1-.`,
    { label: 'find:all', phase: 'Find', schema: FINDINGS, model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:critic' }
  )
  if (!one) return { range, dimensions: ['all'], securityBoundary: null, verdict: 'incomplete', findings: [], rejected: 0, coverage: { files: null, failedDimensions: ['all'], unverifiedBatches: 0 } }
  phase('Verify')
  const v = one.findings.length ? await agent(
    `Independent verifier for the critic gate on ${range} in ${where} (read-only). For EACH finding, open the code and try to REFUTE it; default real=false when the evidence does not hold. Give a corrected severity.
${JSON.stringify(one.findings, null, 1)}`,
    { label: 'verify', phase: 'Verify', schema: VERDICTS, model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:critic' }
  ) : null
  const vm = Object.fromEntries((v?.verdicts || []).map((x) => [x.id, x]))
  phase('Report')
  const findings = one.findings.filter((f) => !v || vm[f.id]?.real).map((f) => ({ ...f, dimension: 'all', severity: vm[f.id]?.severity || f.severity, verify: vm[f.id]?.reason || 'unverified (verifier failed)' }))
  const failed = one.findings.length && !v ? 1 : 0
  return { range, dimensions: ['all'], securityBoundary: null, verdict: failed ? 'incomplete' : findings.length ? 'findings' : 'no-findings', findings, rejected: one.findings.length - findings.length, coverage: { files: null, failedDimensions: [], unverifiedBatches: failed } }
}

phase('Scope')
const scope = await agent(
  `Map the change ${range} in ${where} (read-only). Count changed files, summarise what the change does${input.brief ? ` against this intent: ${input.brief}` : ''}, say whether it touches a security boundary (untrusted input, auth, permissions, sandbox, IPC or network surface, secrets, process spawning), and pick 3-6 review dimensions that fit this diff (for example correctness, security, tests, concurrency, docs alignment, paradigm), each with a one-line focus. ${RULES}`,
  { label: 'scope', phase: 'Scope', schema: SCOPE, model: ECON.model, effort: ECON.effort, agentType: 'doctrine:explorer' }
)
if (!scope) return { range, verdict: 'incomplete', findings: [], error: 'scope agent failed; the gate did not run' }
const dims = (input.dimensions ? input.dimensions.map((name) => ({ name, focus: name })) : scope.dimensions).slice(0, 6)
if (scope.securityBoundary && !dims.some((d) => /secur/i.test(d.name))) dims.push({ name: 'security', focus: 'the security boundary this diff touches' })
log(`${scope.files} changed files -> ${dims.length} dimension critics${scope.securityBoundary ? ' (security by an auditor)' : ''}`)

phase('Find')
const found = await parallel(dims.map((d, i) => () => agent(
  `Critic gate, dimension "${d.name}" (${d.focus}), on ${range} in ${where}. Change summary: ${scope.summary}${input.brief ? ` Intended behaviour: ${input.brief}` : ''}
Find defects in this dimension that could change acceptance. ${RULES} Prefix ids with D${i + 1}-.`,
  { label: `find:${d.name}`, phase: 'Find', schema: FINDINGS, model: stageOf(d.name).model, effort: stageOf(d.name).effort, agentType: /secur/i.test(d.name) ? 'doctrine:auditor' : 'doctrine:critic' }
)))
const failedDimensions = dims.filter((d, i) => !found[i]).map((d) => d.name)
if (failedDimensions.length) log(`Dimensions with no result: ${failedDimensions.join(', ')}`)

// Barrier justified: dedupe across all dimensions before the expensive verification.
const seen = new Set()
const all = []
found.forEach((r, i) => (r?.findings || []).forEach((f) => {
  const key = `${f.location}|${f.title.toLowerCase()}`
  if (!seen.has(key)) { seen.add(key); all.push({ ...f, dimension: dims[i].name }) }
}))

phase('Verify')
const batches = []
for (let i = 0; i < all.length; i += BATCH) batches.push(all.slice(i, i + BATCH))
const lens = (b, l) => agent(
  `Independent verifier (${l} lens) for the critic gate on ${range} in ${where} (read-only). For EACH finding, open the code and try to REFUTE it: is it real, reachable and in this diff's responsibility? Default real=false when the evidence does not hold. Give a corrected severity.
${JSON.stringify(b, null, 1)}`,
  { label: `verify-${l.split(' ')[0]}`, phase: 'Verify', schema: VERDICTS, model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:critic' }
)
const judged = await pipeline(batches, async (b) => {
  const names = ['correctness and reachability', scope.securityBoundary ? 'security and exploitability' : 'impact and severity', 'does it reproduce end to end'].slice(0, TIER >= 3 ? 3 : 2)
  const votes = await parallel(names.map((l) => () => lens(b, l)))
  if (votes.length !== 2) {
    const maps = votes.map((v) => Object.fromEntries((v?.verdicts || []).map((z) => [z.id, z])))
    const need = Math.floor(votes.length / 2) + 1
    return b.flatMap((f) => {
      const yes = maps.map((m) => m[f.id]).filter((z) => z && z.real)
      return yes.length >= need ? [{ ...f, severity: SEV[Math.min(...yes.map((z) => SEV.indexOf(z.severity)))], verify: yes.map((z) => z.reason).join(' | ') }] : []
    })
  }
  const [x, y] = votes
  const vx = Object.fromEntries((x?.verdicts || []).map((v) => [v.id, v]))
  const vy = Object.fromEntries((y?.verdicts || []).map((v) => [v.id, v]))
  const ok = []
  const disputed = []
  for (const f of b) {
    const p = vx[f.id]
    const q = vy[f.id]
    if (p && q && p.real && q.real) ok.push({ ...f, severity: SEV[Math.min(SEV.indexOf(p.severity), SEV.indexOf(q.severity))], verify: `${p.reason} | ${q.reason}` })
    else if (!(p && q && !p.real && !q.real)) disputed.push({ finding: f, a: p || null, b: q || null })
  }
  if (disputed.length) {
    const arb = await agent(
      `Arbiter for disputed critic-gate findings on ${range} in ${where} (read-only). Two verifiers disagreed; read the code and both reasons, then decide real or not, with severity.
${JSON.stringify(disputed, null, 1)}`,
      { label: 'arbiter', phase: 'Verify', schema: VERDICTS, model: SPEC.model, effort: SPEC.effort, agentType: 'doctrine:critic' }
    )
    const vz = Object.fromEntries((arb?.verdicts || []).map((v) => [v.id, v]))
    for (const d of disputed) if (vz[d.finding.id]?.real) ok.push({ ...d.finding, severity: vz[d.finding.id].severity, verify: `arbiter: ${vz[d.finding.id].reason}` })
  }
  return ok
})

phase('Report')
const findings = judged.filter(Boolean).flat().sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity))
const lostBatches = judged.filter((j) => !j).length
if (lostBatches) log(`${lostBatches} verification batch(es) failed; their findings are unverified and not reported as confirmed`)
log(`${all.length} raw findings -> ${findings.length} confirmed`)
return {
  range,
  dimensions: dims.map((d) => d.name),
  securityBoundary: scope.securityBoundary,
  verdict: failedDimensions.length || lostBatches ? 'incomplete' : findings.length ? 'findings' : 'no-findings',
  findings,
  rejected: all.length - findings.length,
  coverage: { files: scope.files, failedDimensions, unverifiedBatches: lostBatches },
}
