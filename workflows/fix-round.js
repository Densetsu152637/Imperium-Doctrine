export const meta = {
  name: 'fix-round',
  description: 'Classify a CI failure or prepare a conflict fix for the PR’s existing implementer and critic',
  whenToUse: 'When a PR has failed checks on its current head or a merge conflict with its base.',
  phases: [
    { title: 'Classify', detail: 'a debugger classifies evidence for standalone work' },
    { title: 'Handoff', detail: 'root resumes the recorded PR workers with the decisive delta' },
  ],
}

// doctrine:tiers:begin
const TIERS = (typeof tiers !== 'undefined' && tiers) || {"economy":"haiku","specialist":"sonnet","frontier":"opus"}
// doctrine:tiers:end

/*
 * Imperium Doctrine built-in workflow: fix-round. Read-only; root keeps all PR actions.
 * Class: procedure. Nesting: none (no child workflows).
 * Tier 1 retains an upper bound of 3 agents; only the classifier can run here.
 *
 * args (object):
 *   repo            string     absolute path of the main checkout
 *   repoKey         string     optional stable owner/repository identifier for writer-cap enforcement
 *   worktree        string     optional absolute path of the PR's worktree (root assigns one if absent)
 *   branch          string     the PR branch
 *   pr              string     optional PR number or URL (branch and repository also identify the assignment)
 *   kind            string     optional 'ci' (default) or 'conflict'
 *   check           { name, os?, log?, logPath?, url? }  kind ci: the failing check with its log text, a saved log file or a run URL
 *   base            string     optional, kind conflict: the base ref to merge, e.g. "origin/main"
 *   head            string     the head commit the check failed on, or the PR head the conflict is against
 *   register        string     optional path of the project's flake register or failure-signature register
 *   known           boolean    optional: the signature matches a register entry, so the classifier runs at Economy
 *   securityBoundary boolean   optional: the fix touches a security boundary, so the critic runs at Frontier
 *   prior           [string]   optional earlier gate findings the fix must not reopen
 *   noBuilds        boolean    optional: the machine is CPU-bound; skip builds and heavy tests and rely on CI
 *   ceiling         string     optional capability ceiling: light (Economy), balanced (Specialist) or heavy (Frontier); clamps every stage's model
 *   tier            number     optional intensity 1-3 (default 2): critic rounds 1, 3 or 5 unless maxRounds is set
 *   maxRounds       number     optional fix and review rounds
 *   checks          [object]   optional, kind ci: every failing job of the head, each { name, os?, log?, logPath?, url? }; classified in one pass (instead of check)
 *   worktreeHead    string     optional: the PR worktree's current head; when it differs from head the failure is stale and no agent runs
 *   preflight       [string]   optional commands the implementer runs under a hardware lock lease before finishing, e.g. "cargo fmt --check"; a refused lease returns unverified
 *   slotAssignment  { name, file, from, to }  optional: a rename the implementer applies and verifies by grep (slotLeftovers must be 0 or the round fails)
 *
 * returns {
 *   kind, class: 'flake' | 'infra' | 'real' | 'unknown' | null (conflict),
 *   status: 'handoff' | 'rerun-recommended' | 'failed' | 'skipped-stale',
 *   commit, head: null (no fix ran), worktree,
 *   rounds: [{ round, confirmed: [{ id, severity, title, location, fix }] }],
 *   open: [finding], rerun: [check name], registerEntry: (a proposed new flake entry, unwritten, or null),
 *   ciMustCover: [] (root determines pending checks after the same implementer reports),
 *   pushed: false, handoff: root action, PR/head identity and concise evidence,
 * }
 */

const a = args || {}
const KIND = a.kind === 'conflict' ? 'conflict' : 'ci'
const TIER = a.tier || 2
const MAX = a.maxRounds || (TIER >= 3 ? 5 : TIER <= 1 ? 1 : 3)
const checks = (Array.isArray(a.checks) && a.checks.length ? a.checks : [a.check]).map((job) => job || {})
const check = checks[0]
const PREFLIGHT = (Array.isArray(a.preflight) ? a.preflight : []).filter((c) => typeof c === 'string' && c.trim())
const SLOT = a.slotAssignment && typeof a.slotAssignment === 'object' ? a.slotAssignment : null
const CLASSES = ['real', 'flake', 'infra', 'unknown']

// Model per stage at the minimum capable tier (skills/dispatch/model-and-effort.md), clamped to the ceiling.
const MODELS = [TIERS.economy, TIERS.specialist, TIERS.frontier]
const CAP = { light: 0, economy: 0, balanced: 1, specialist: 1, heavy: 2, frontier: 2 }[String(a.ceiling || 'heavy').toLowerCase()] ?? 2
const pick = (want) => {
  const t = Math.min(want, CAP)
  return { model: MODELS[t], effort: t === 0 ? 'low' : t === 1 ? 'medium' : 'high' }
}
const CLASSIFY_AT = pick(a.known ? 0 : 1)

const HW = a.noBuilds
  ? 'The machine is CPU-bound: do not run builds, test suites or linters locally; rely on CI.'
  : 'Do not run builds, test suites or linters locally unless the failing job log cannot explain the failure. In that case run only the focused reproduction. Local-model runs take a hardware lock lease (CPU, RAM, disk; GPU and VRAM for local models), queue on refusal and never bypass it.'
const NOACT = 'Never push, rerun CI, merge, comment on the PR or write the flake register.'
const logOf = (c) => (c.log ? `Log excerpt:\n${String(c.log).slice(-12000)}` : c.logPath ? `Read the saved log at ${c.logPath} (tail and error matches first).` : c.url ? `Fetch the job log from ${c.url} (tail and error matches first).` : 'No log was given: classify unknown.')
const prior = (a.prior || []).length ? `\nEarlier gate findings the fix must not reopen:\n${a.prior.map((p) => `- ${typeof p === 'string' ? p : JSON.stringify(p)}`).join('\n')}` : ''
const where = a.worktree
  ? `Work in the existing worktree ${a.worktree} (PR branch ${a.branch || '(current)'}).`
  : a.repo
    ? `Create a worktree of ${a.repo} for the PR branch ${a.branch || '(name it from the PR)'} at ${a.head || 'its head'} under the Doctrine worktree rules and work only there.`
    : 'Work in your fresh worktree on the PR branch.'

const CLASS = {
  type: 'object',
  properties: {
    class: { type: 'string', enum: CLASSES },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    cause: { type: 'string' },
    signature: { type: 'string' },
    excerpt: { type: 'string' },
    formatOnly: { type: 'boolean', description: 'true only when every failing line is a formatting or lint-style diff that a formatter or a mechanical edit fixes' },
  },
  required: ['class', 'confidence', 'cause', 'signature', 'excerpt'],
}
const out = (o) => ({ kind: KIND, class: null, status: 'failed', commit: null, head: null, worktree: a.worktree || null, rounds: [], open: [], rerun: [], registerEntry: null, ciMustCover: [], pushed: false, ...o })

const handoff = (action, classification, evidence) => {
  phase('Handoff')
  return out({
    status: 'handoff',
    class: classification,
    handoff: {
      action,
      repo: a.repo || null,
      repoKey: a.repoKey || null,
      pr: a.pr || null,
      branch: a.branch || null,
      base: a.base || 'origin/main',
      head: a.head || null,
      worktree: a.worktree || null,
      checks: checks.map(({ name, os, log, logPath, url }) => ({
        name, os, logPath, url, excerpt: typeof log === 'string' ? log.slice(-2000) : null,
      })),
      evidence,
    },
  })
}

// A PR head that moved since the failure was recorded: the failure is stale, so no agent runs.
if (a.head && a.worktreeHead && a.head !== a.worktreeHead) {
  log(`fix-round: the PR head moved from ${a.head} to ${a.worktreeHead}; the failure is stale and no agent runs`)
  return out({ status: 'skipped-stale' })
}
if (SLOT && (!SLOT.file || !SLOT.from)) {
  return out({ status: 'failed', open: [{ id: 'slot-args', severity: 'high', title: 'slotAssignment needs file and from', location: '', evidence: JSON.stringify(SLOT), fix: 'pass { name, file, from, to }' }] })
}

log(`fix-round ${KIND}${a.pr ? ` (PR ${a.pr})` : ''}: tier ${TIER}, up to ${MAX} round(s)${KIND === 'ci' ? ', CI evidence first' : ''}`)

// Stage 1 (ci only): classify. Only a real failure goes on to a fix. Every failing job of the head is read in one pass.
const nameOf = (c) => `"${c.name || '(unnamed)'}"`
const CLASSIFY_HEAD = checks.length > 1
  ? `Classify the ${checks.length} failing CI checks ${checks.map(nameOf).join(', ')} together, from every log below`
  : `Classify the failing CI check ${nameOf(check)}${check.os ? ` on ${check.os}` : ''}`
const LOGS = checks.length > 1 ? checks.map((c) => `Log of ${nameOf(c)}:\n${logOf(c)}`).join('\n') : logOf(check)
let cls = null
let excerpt = ''
if (KIND === 'ci') {
  const missing = checks.filter((job) => !(typeof job.log === 'string' && job.log.trim()) && !job.logPath && !job.url)
  if (missing.length) {
    return handoff('collect-ci-evidence', 'unknown', {
      missing: missing.map((job) => job.name || '(unnamed)'),
      next: 'Collect the decisive error or log locator for each failing job on the exact head before assigning a fix.',
    })
  }
  if (a.classification) {
    const reported = a.classification
    if (!a.head || reported.head !== a.head || !CLASSES.includes(reported.class) || !reported.excerpt) {
      return handoff('classify-pr-ci', 'unknown', {
        reason: 'The supplied classification has no decisive excerpt or is for a different head.',
      })
    }
    cls = reported
  } else if (a.pr || a.standalone !== true) {
    return handoff('classify-pr-ci', 'unknown', {
      next: 'Root classifies the complete evidence or asks the assigned implementer for diagnosis. Reuse the recorded critic when an independent check is required.',
    })
  } else {
    phase('Classify')
    cls = await agent(
      `${CLASSIFY_HEAD}${a.pr ? ` (PR ${a.pr})` : ''}${a.head ? `, failed on head ${a.head}` : ''}.${a.register ? ` Compare with the register at ${a.register} first; a signature that matches an entry is a flake.` : ''}
flake: passes on rerun or depends on timing, ordering or a shared resource; infra: runner, network, quota, toolchain download or cache trouble outside the code; real: the change or its base breaks the build or a test deterministically; unknown: the evidence does not decide. Give the cause, a short exact failure signature (the decisive error line) and the decisive log excerpt. Read-only: do not rerun jobs, push, comment, merge or edit files. ${a.noBuilds ? 'Do not run builds or tests; read logs and code.' : 'Only if the job log cannot explain the failure, reproduce with a cheap focused command.'}
${LOGS}`,
      { label: `classify:${check.name || 'check'}`, phase: 'Classify', schema: CLASS, agentType: 'doctrine:debugger', model: CLASSIFY_AT.model, effort: CLASSIFY_AT.effort }
    )
    if (!cls) { log('classifier failed'); return out({ status: 'failed', open: [{ id: 'classify', severity: 'high', title: 'the classifier agent failed', location: check.name || '', evidence: '', fix: 'classify the existing evidence before routing any fix' }] }) }
  }
  excerpt = cls.excerpt
  const klass = cls.class
  // Require the same independent opinion as before, via the recorded PR critic.
  if (TIER >= 2 && (klass === 'flake' || klass === 'infra')) {
    return handoff('confirm-classification', klass, {
      classification: cls,
      next: 'Have the PR critic try to refute the classification on this head before recommending a rerun. A disputed classification remains unresolved.',
    })
  }
  if (klass === 'flake' || klass === 'infra') {
    return out({
      class: klass,
      status: 'rerun-recommended',
      rerun: checks.map((c) => c.name || ''),
      registerEntry: klass === 'flake' ? { signature: cls.signature, cause: cls.cause, check: check.name || '', os: check.os || null } : null,
    })
  }
  if (klass !== 'real') {
    return out({ class: 'unknown', status: 'failed', open: [{ id: 'unclassified', severity: 'medium', title: 'the failure could not be classified', location: check.name || '', evidence: cls.cause, fix: 'obtain decisive evidence or ask the PR implementer for a focused diagnosis before any fix' }] })
  }
}

const brief = KIND === 'ci'
  ? `Fix the failing CI ${checks.length > 1 ? 'checks' : 'check'} ${checks.length > 1 ? checks.map((c) => `"${c.name || ''}"`).join(', ') : `"${check.name || ''}"`}${check.os && checks.length === 1 ? ` (${check.os})` : ''} at its cause, not its symptom.${a.head ? ` It failed on head ${a.head}.` : ''}
Cause found: ${cls.cause}
Decisive log excerpt:
${excerpt}
Add or keep a test that would have caught it. Do not skip, weaken or loosen any test and do not widen a tolerance; if an old expectation was truly wrong, say why in the commit message. Change nothing beyond the failure.`
  : `Resolve the merge conflict of the PR branch against ${a.base || 'origin/main'}${a.head ? ` (PR head ${a.head})` : ''}: merge the base into the branch, resolve every conflict, and record in the commit message what each side intended and why the resolution keeps both intents. Do not drop either side's behaviour silently. Change nothing beyond the conflict.`
// Preflight checks run under a lease when one can be had; a refused lease is reported, never waited on, and CI must cover them.
const PREFLIGHT_RULE = !a.noBuilds && PREFLIGHT.length
  ? `\nBefore you finish, run these preflight checks in the worktree. Before acquiring a Doctrine-managed lease, read the owner override file per guides/owner-overrides.md. If it sets builds_use_hardware_lock: false, skip the explicit lease for build commands only. Still honor any host-enforced lock or refusal. Otherwise use the normal lease. Checks: ${PREFLIGHT.map((c) => `\`${c}\``).join(', ')}. This round does not wait for a lease: if it is refused, do not run them, set leaseRefused to true and list each one you did not run in notRun.`
  : ''
const repoLine = a.repoKey ? `repo: ${a.repoKey}\n` : ''
const SLOT_RULE = SLOT
  ? `\nApply the slot assignment "${SLOT.name || 'slot'}": in ${SLOT.file}, change "${SLOT.from}" to "${SLOT.to}" and nothing else. Then search the worktree for "${SLOT.from}" and report the matches left as slotLeftovers (0 when none).`
  : ''
const SLOT_CHECK = SLOT ? `\n4. The slot assignment: search ${SLOT.file} and the rest of the worktree for "${SLOT.from}"; any remaining match is a finding.` : ''
const RULES = `${prior}${PREFLIGHT_RULE}${SLOT_RULE}\nFollow your Doctrine implementer profile. Commit at each working milestone; ${NOACT} ${HW} Report the commit SHA. Root pushes the reviewed SHA and CI judges it.`

return handoff('resume-pr-fix', cls?.class || null, {
  classification: cls,
  securityBoundary: Boolean(a.securityBoundary),
  ceiling: a.ceiling || null,
  implementerBrief: `${repoLine}${brief}\n${where}${RULES}`,
  criticBrief: `Review only the fix diff since ${a.head || 'the failing head'} on the exact new SHA. Read-only; do not edit, commit or run builds. Check the cause, whether tests or controls were weakened, whether earlier findings reopened, and whether the fix stays in scope.${prior}${SLOT_CHECK} ${NOACT}`,
  preflight: a.noBuilds ? [] : PREFLIGHT,
  slotAssignment: SLOT,
  maxRounds: MAX,
  next: 'Resume the recorded PR implementer, then the same independent critic on the exact fix head. Verify the failed SHA still identifies the relevant change before writing. Root pushes only the reviewed head after checking preflight and slot evidence.',
})
