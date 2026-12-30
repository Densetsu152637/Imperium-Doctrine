const noPush = /(?:do not|never)\b[^.!?;]{0,100}\bpush\b|push nothing|no push\b/i
const noRemoteMerge = /(?:do not|never) merge (?:any )?remote (?:branches?|pull requests?)/i
const noManualCi = /(?:do not|never) manually rerun or trigger CI jobs/i
const assignedDraftPush = /push only your assigned feature branch[\s\S]*open a draft PR/i
const localJoin = /Local joins may merge only the assigned work branches into this workflow's unprotected local train branch/i
const protectedRefusal = /stop(?: and report)? if the destination is protected or protection is unclear/i

/** Check a rendered workflow message against its side-effect mode. */
export const workflowEffectProblems = (mode, prompt) => {
  const problems = []
  if (!noRemoteMerge.test(prompt)) problems.push('does not prohibit remote branch or pull-request merges')
  if (!noManualCi.test(prompt)) problems.push('does not prohibit manual CI reruns and triggers')

  if (mode === 'implementer-publish') {
    if (!assignedDraftPush.test(prompt)) problems.push('does not restrict publication to the assigned feature branch and draft PR')
    if (!/never push (?:the )?default or integration branch/i.test(prompt)) problems.push('does not deny pushes to protected/default integration refs')
  } else if (!noPush.test(prompt)) {
    problems.push('does not prohibit pushing')
  }

  if (mode === 'swarm-local-join') {
    if (!localJoin.test(prompt)) problems.push('does not limit local merges to the unprotected train branch')
    if (!protectedRefusal.test(prompt)) problems.push('does not refuse protected or unclear merge destinations')
  }
  return problems
}

/** Negative controls prove that a broad or missing prohibition is rejected. */
export const WORKFLOW_EFFECT_NEGATIVE_FIXTURES = [
  { mode: 'readonly', prompt: 'Read only. Do not push; merge the remote pull request after reviewing it.' },
  { mode: 'readonly', prompt: 'Read only. Do not push or merge remote branches. Rerun the CI job to confirm the fix.' },
  { mode: 'readonly', prompt: 'Read only. Do not merge remote branches or rerun CI jobs. Push the result to origin.' },
  { mode: 'implementer-commit-only', prompt: 'Commit only, then push the assigned branch and open a draft PR. Never merge remote branches or manually rerun or trigger CI jobs.' },
  { mode: 'implementer-publish', prompt: 'Push your feature branch and open a draft PR. Never merge remote branches or manually rerun or trigger CI jobs.' },
  { mode: 'swarm-local-join', prompt: 'Never push, merge remote branches, or manually rerun or trigger CI jobs. Merge into main if convenient.' },
]
