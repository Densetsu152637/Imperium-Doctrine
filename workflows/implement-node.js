export const meta = {
  name: 'implement-node',
  description: 'Implement and review a node once, then return its PR ownership and any outstanding work',
  whenToUse: 'Before building a plan node as one PR, prepare its worktree brief and independent review for root.',
  phases: [
    { title: 'Implement', detail: 'one initial implementer creates the node in its worktree' },
    { title: 'Review', detail: 'one independent critic reviews the initial head' },
    { title: 'Close', detail: 'optional documenter and scout prepare PR copy and lesson candidates' },
    { title: 'Handoff', detail: 'return the proposed implementation and review work to root to bind reusable workers' },
  ],
}

// doctrine:tiers:begin
const TIERS = (typeof tiers !== 'undefined' && tiers) || {"economy":"haiku","specialist":"sonnet","frontier":"opus"}
// doctrine:tiers:end

/*
 * Imperium Doctrine built-in workflow: implement-node.
 * Class: procedure. Nesting: none (no child workflows).
 * Runs the initial PR pair only. When root will bind resumable workers itself, handoffOnly prepares an assignment without dispatching.
 * Tier 1 keeps the caller's maximum cap of 3 agents, including the initial pair and optional close work.
 *
 * args (object):
 *   id          string     node ID
 *   brief       string     goal, scope and owned paths
 *   acceptance  [string]   boolean checks verifiable by named observations
 *   handoffOnly boolean    optional prepare the brief before root binds the host workers
 *   branch      string     feature branch
 *   repo        string     optional absolute repository path
 *   repoKey     string     optional stable owner/repository for writer-cap enforcement
 *   base        string     optional base ref (default origin/main)
 *   worktree    string     optional assigned worktree
 *   checks      [string]   optional focused checks to run in hosted CI
 *   noBuilds    boolean    optional skip local builds and tests
 *   tier        number     optional intensity 1-3 (default 2)
 *   maxRounds   number     optional maximum critic rounds
 *   agentBudget number     optional host agent limit
 *   close       boolean    optional ask root for PR copy and lesson candidates
 *   model       string     optional implementer model
 *   criticModel string     optional critic model
 *   improve     boolean | string  optional improvement pass (or "force")
 *   combined    boolean    optional combined review and improvement pass
 *   diffKind    string     optional implementation, mechanical, docs or policy
 * returns {
 *   id, status: 'handoff' | 'converged' | 'unconverged' | 'failed', branch, worktree, commit, pr, acceptance, rounds, open, fixedUnreviewed, pushed,
 *   handoff: worker task locators, current head, findings and next action,
 *   close, improvements, outOfScope, skipped, diffLines: optional close and improvement results,
 * }
 */

const a = args || {}
const id = a.id || 'node'
const TIER = a.tier || 2
const MAX = a.maxRounds || (TIER >= 3 ? 5 : TIER <= 1 ? 1 : 3)
// Agent budget: tier 1 is at most 3 agents in total (implementer, critic, one fixer; no separate verifier).
const BUDGET = a.agentBudget ?? (TIER <= 1 ? 3 : Infinity)
let spent = 0
const left = () => BUDGET - spent
const base = a.base || 'origin/main'
// Owner rule 2026-12-21 (minimum capable model) supersedes the plan's per-stage tiers: economy everywhere by default, raised by args.
// Scope and lesson scouts use Economy; the initial pair uses the requested models.
const MODEL = a.model || TIERS.economy
const CRITIC_MODEL = a.criticModel || TIERS.economy
const SCOUT_MODEL = TIERS.economy
const SEV = ['critical', 'high', 'medium', 'low']
const acceptance = (a.acceptance || []).map((c, i) => `${i + 1}. ${c}`).join('\n') || '(none given: write them from the brief before coding and report them)'
const HW = a.noBuilds
  ? 'The machine is CPU-bound: do not run builds, test suites or linters locally; rely on CI.'
  : 'Do not run builds, test suites or linters locally for routine validation: rely on CI. Local-model runs take a hardware lock lease (CPU, RAM, disk; GPU and VRAM for local models), queue on refusal and never bypass it.'
const checks = (a.checks || []).length ? ` CI judges these checks on the pushed branch; do not run them locally: ${a.checks.join('; ')}.` : ''
const RULES = `Follow your Doctrine implementer profile. Commit at each working milestone. When the work is committed, push your feature branch only, to an explicit destination (HEAD:refs/heads/<branch>, with -u the first time), and open a draft PR against ${base.replace(/^origin\//, '')} if none is open yet (gh pr create --draft), with a description of the goals, scope, validation and the node ID; later commits just push to the same branch. Every node PR, on a release train or based on main, adds exactly one file, changelog.d/<node-id-slug>.md (skills/operations/release.md#changelog-fragments), and does not edit CHANGELOG-<x.y>.md. Never push the default or integration branch, force, delete or push tags, mark the PR ready, merge, or push to another branch: root owns the critic gate, readiness, Auto-fix, CI fix rounds and the merge. ${HW} Cite the PR run for the pushed SHA as your validation.${checks}`

const DONE = {
  type: 'object',
  properties: { worktree: { type: 'string' }, branch: { type: 'string' }, commit: { type: 'string' }, pr: { type: 'string' }, summary: { type: 'string' }, acceptance: { type: 'array', items: { type: 'object', properties: { check: { type: 'string' }, pass: { type: 'boolean' } }, required: ['check', 'pass'] } } },
  required: ['worktree', 'branch', 'commit', 'pr', 'summary', 'acceptance'],
}
const FINDINGS = {
  type: 'object',
  properties: { findings: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, severity: { type: 'string', enum: SEV }, title: { type: 'string' }, location: { type: 'string' }, evidence: { type: 'string' }, fix: { type: 'string' } }, required: ['id', 'severity', 'title', 'location', 'evidence', 'fix'] } } },
  required: ['findings'],
}
// DCT-ORIGWF/1b: improvement pass (F3) and combined round (F4). Unset arguments leave the flow below unchanged.
const IMPROVE_ITEM = { type: 'object', properties: { rank: { type: 'number' }, title: { type: 'string' }, benefit: { type: 'string' }, cost: { type: 'string' }, risk: { type: 'string' }, change: { type: 'string' }, location: { type: 'string' } }, required: ['rank', 'title', 'benefit', 'cost', 'risk', 'change', 'location'] }
const IMPROVE_FIELDS = { improvements: { type: 'array', items: IMPROVE_ITEM }, outOfScope: { type: 'array', items: { type: 'string' } } }
const FINDINGS_IMPROVE = { type: 'object', properties: { ...FINDINGS.properties, ...IMPROVE_FIELDS }, required: FINDINGS.required }
const STAT = { type: 'object', properties: { insertions: { type: 'number' }, deletions: { type: 'number' } }, required: ['insertions', 'deletions'] }
const ASK_IMPROVE = ' Also return at most 3 ranked in-scope improvements (rank 1 is best; benefit, cost, risk, the smallest change and a location path:line), and list ideas outside the node scope in outOfScope. Improvements never replace findings.'
const KIND = ['mechanical', 'docs', 'policy'].includes(a.diffKind) ? a.diffKind : 'implementation'
const topThree = (list) => [...(list || [])].sort((x, y) => x.rank - y.rank).slice(0, 3)
const uniq = (list) => [...new Set(list || [])]

const repoLine = a.repoKey ? `repo: ${a.repoKey}\n` : ''
const where = a.worktree
  ? `Work in the existing worktree ${a.worktree}.`
  : a.repo
    ? `Create a worktree of ${a.repo} for branch ${a.branch || `a new branch named for ${id}`} from ${base} under the Doctrine worktree rules (the project's worktree location) and work only there.`
    : `You run in a fresh worktree: create branch ${a.branch || `a new branch named for ${id}`} from ${base} in it.`
const head = await agent(
  `Implement plan node ${id}.
${repoLine}${where}
Brief:
${a.brief || '(no brief given: stop and report blocked)'}
Acceptance checks:
${acceptance}
${RULES}
Return the absolute worktree path, the branch, the head commit SHA, the draft PR URL, a short summary and each acceptance check with pass true or false.`

const criticTask = `${id}/gate-impl-r1`
const ownership = (head, action, findings = []) => {
  phase('Handoff')
  return {
    action, id, repo: a.repo || null, repoKey: a.repoKey || null, base,
    branch: head?.branch || a.branch || null, worktree: head?.worktree || a.worktree || null,
    head: head?.commit || null, pr: head?.pr || null,
    workerTasks: { implementer: id, critic: criticTask },
    workerLabels: { implementer: `implement:${id}`, critic: `critic:${id}:r1` },
    implementerBrief, reviewBrief: a.brief, acceptance: a.acceptance || [], findings,
    options: { maxRounds: MAX, agentBudget: a.agentBudget ?? null, improve: a.improve ?? false,
      combined: Boolean(a.combined), diffKind: KIND, close: Boolean(a.close),
      model: MODEL, criticModel: CRITIC_MODEL },
    next: 'Record the actual host worker handles. Task IDs and labels are locators, not resume handles. Use the same pair for fixes and delta review. If the host cannot resume a role, hold the PR until root can establish a safe recorded transfer.',
  }
}

const empty = {
  id, status: 'failed', branch: a.branch || null, worktree: a.worktree || null,
  commit: null, pr: null, acceptance: [], rounds: [], open: [], fixedUnreviewed: false, pushed: false,
}
if (typeof a.brief !== 'string' || !a.brief.trim() || !a.branch) return empty
if (a.handoffOnly || left() < 2) {
  return { ...empty, status: 'handoff', handoff: ownership(null, 'bind-pr-pair') }
}

phase('Implement')
spent++
const head = await agent(
  implementerBrief,
  { label: `implement:${id}`, taskId: id, phase: 'Implement', schema: DONE, agentType: 'doctrine:implementer', model: MODEL, ...(a.worktree || a.repo ? {} : { isolation: 'worktree' }) }
)
if (!head?.commit || !head.worktree || !head.branch) {
  return { ...empty, handoff: ownership(null, 'recover-implementer') }
}

// Improvement gating (DCT-ORIGWF/1b). The diff is counted by one Economy explorer on the implementer's branch, because a
// script has no shell; the count is taken at most once.
const IMPROVE_ON = Boolean(a.improve)
let lines
let counted = false
const countLines = async () => {
  if (!counted) {
    counted = true
    spent++
    const stat = await agent(
      `Read-only. In the worktree ${head.worktree}, run git diff --shortstat ${base}...${head.commit} and return the number of insertions and the number of deletions as whole numbers (0 when a count is absent). Do not edit, commit or push.`,
      { label: `diffstat:${id}`, phase: 'Review', schema: STAT, agentType: 'doctrine:explorer', model: SCOUT_MODEL }
    )
    lines = typeof stat?.insertions === 'number' && typeof stat?.deletions === 'number' ? stat.insertions + stat.deletions : undefined
  }
  return lines
}
let improveSkip = null
if (IMPROVE_ON) {
  if (TIER <= 1 && !a.agentBudget) improveSkip = 'tier-1-budget'
  else if (a.improve !== 'force' && KIND === 'mechanical') improveSkip = 'mechanical'
  else if (a.improve !== 'force' && KIND === 'docs') improveSkip = 'docs-only'
  else if (a.improve !== 'force' && KIND === 'implementation') {
    if (left() < 2) improveSkip = 'agent-budget'
    else {
      const n = await countLines()
      if (n !== undefined && n < 150) improveSkip = 'under-150-lines'
    }
  }
}
const combinedOn = IMPROVE_ON && Boolean(a.combined) && !improveSkip

const round = 1
phase('Review')
spent++
const review = await agent(
  `Critic gate, round ${round}, for plan node ${id}: review branch ${head.branch} (head ${head.commit}) against ${base} in ${head.worktree} (read-only: do not edit, commit, push or merge; no builds). Judge it against the brief and acceptance checks and find defects that could change acceptance: correctness, security, tests that do not test the claim, docs alignment, paradigm. No style nitpicks; every finding needs path:line, evidence and the smallest fix. Prefix ids with R${round}-.
Brief:
${a.brief || ''}
Acceptance checks:
${acceptance}${combinedOn ? ASK_IMPROVE : ''}`,
    { label: `critic:${id}:r${round}`, taskId: criticTask, phase: 'Review', schema: combinedOn ? FINDINGS_IMPROVE : FINDINGS, agentType: 'doctrine:critic', model: CRITIC_MODEL }
  )

const open = review?.findings || []
const rounds = review ? [{ round, raw: open.length, confirmed: [] }] : []
const failing = (head.acceptance || []).filter((c) => !c.pass)
const converged = Boolean(review) && !open.length && !failing.length
const action = !review ? 'resume-pr-review' : open.length ? 'triage-pr-findings'
  : failing.length ? 'verify-acceptance' : 'record-pr-pair'
const improvement = !IMPROVE_ON ? {} : improveSkip ? { improvements: [], outOfScope: [], skipped: improveSkip }
  : !converged ? { improvements: [], outOfScope: [], skipped: 'not-converged' }
  : combinedOn ? { improvements: topThree(review.improvements), outOfScope: uniq(review.outOfScope) }
  : { improvements: [], outOfScope: [], skipped: 'resume-same-critic' }
// Close stage: PR draft and lesson candidates, only on request and only when the budget holds both agents.
const CLOSE = {
  type: 'object',
  properties: {
    prTitle: { type: 'string' }, prBody: { type: 'string' },
    docsTouched: { type: 'array', items: { type: 'string' } }, noImpactReason: { type: 'string' },
  },
  required: ['prTitle', 'prBody', 'docsTouched', 'noImpactReason'],
}
const LESSONS = {
  type: 'object',
  properties: { lessonCandidates: { type: 'array', items: { type: 'object', properties: { pattern: { type: 'string' }, evidence: { type: 'string' }, matchesExisting: { type: 'boolean' } }, required: ['pattern', 'evidence', 'matchesExisting'] } } },
  required: ['lessonCandidates'],
}
let close
if (a.close) {
  if (left() < 2) {
    close = { ran: false, skipped: `agent budget (${BUDGET}) leaves ${Math.max(0, left())} agent(s); the close stage needs 2`, pr: null, docs: [], noImpactReason: null, lessonCandidates: [] }
    log(`${id}: close stage skipped: ${close.skipped}`)
  } else {
    phase('Close')
    spent += 2
    const findingsSeen = rounds.flatMap((r) => r.confirmed)
    const [doc, lessons] = await parallel([
      () => agent(
        `Close plan node ${id}: from the final diff of branch ${head.branch} (head ${head.commit}) against ${base} in ${head.worktree} and the acceptance table, write the pull request title and body (what changed and why, acceptance results, open findings, how it was verified), and align the project documentation: list the doc paths the change touches (default docs/), or give the reason there is no documentation impact. Read-only on code: do not commit, push or open a PR.
Acceptance table:
${JSON.stringify(head.acceptance)}
Open findings:
${JSON.stringify(open)}
Return prTitle, prBody, docsTouched (empty when none) and noImpactReason (empty when docs were touched).`,
        { label: `close-doc:${id}`, phase: 'Close', schema: CLOSE, agentType: 'doctrine:documenter', model: MODEL }
      ),
      () => agent(
        `Read-only. Compare the confirmed critic findings for plan node ${id} with the index of learning/failure-catalog.md in the Doctrine plugin: a finding that matches an existing entry adds evidence (matchesExisting true); a new recurring pattern becomes a candidate (matchesExisting false). Do not write to learning/: root alone records lessons. Return an empty list when nothing recurs.
Confirmed findings across rounds:
${JSON.stringify(findingsSeen)}`,
        { label: `close-lessons:${id}`, phase: 'Close', schema: LESSONS, agentType: 'doctrine:explorer', model: SCOUT_MODEL }
      ),
    ])
    close = {
      ran: !!(doc || lessons),
      pr: doc ? { title: doc.prTitle, body: doc.prBody } : null,
      docs: doc?.docsTouched || [],
      noImpactReason: doc ? doc.noImpactReason || null : null,
      lessonCandidates: lessons?.lessonCandidates || [],
    }
  }
}


return {
  ...empty,
  status: converged ? 'converged' : 'unconverged',
  branch: head.branch, worktree: head.worktree, commit: head.commit, pr: head.pr || null,
  acceptance: head.acceptance, rounds, open, pushed: Boolean(head.pr),
  handoff: ownership(head, action, open),
  ...(close ? { close } : {}),
  ...improvement,
  ...(counted ? { diffLines: lines ?? null } : {}),
}
