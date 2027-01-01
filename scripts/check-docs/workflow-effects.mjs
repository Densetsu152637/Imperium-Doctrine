const NO_REMOTE_MERGE = 'Do not merge a pull request or push a merge to any remote branch.'
const NO_MANUAL_CI = 'Do not manually rerun or trigger CI jobs.'
const SYNTHESIS_READONLY = 'do not edit code, commit or push, merge any remote branch or pull request, or manually rerun or trigger CI jobs.'
const NO_PUSH = 'Do not push any branch.'
const NO_COMMIT = 'no commit,'
const COMMIT_ONLY = 'Commit-only: do not push any branch or open a pull request'
const ASSIGNED_DRAFT_PUSH = 'push only your assigned feature branch'
const DRAFT_PR = 'open a draft PR'
const NO_OTHER_PUSH = 'Never push any other branch.'
const NO_PROTECTED_PUSH = 'Never push the default or integration branch'
const LOCAL_BASE_SYNC = 'Only the Join role may fetch the recorded train base and merge it locally into an unprotected local train branch.'
const LOCAL_WORK_BRANCH = 'The Join role may also merge assigned work branches only into that local train branch.'
const PROTECTED_DESTINATION = 'Stop if the destination is protected or its protection is unclear.'

const contains = (text, marker) => text.toLowerCase().includes(marker.toLowerCase())
const REQUIRED = {
  'swarm-review': [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI],
  'review-changes': [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI],
  research: [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI],
  innovate: [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI],
  'triage-ci': [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI],
  'swarm-roadmap': [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI, LOCAL_BASE_SYNC, LOCAL_WORK_BRANCH, PROTECTED_DESTINATION],
}

const lineAt = (source, marker) => {
  const at = source.indexOf(marker)
  return at < 0 ? 1 : source.slice(0, at).split('\n').length
}

/** Source-level publication policy checks for the original workflow set; this never runs a workflow. */
export const workflowEffectProblems = (name, source) => {
  if (name === 'implement-node') {
    const publishAt = source.indexOf('const publishRule')
    const doneAt = source.indexOf('\nconst DONE', publishAt)
    const publishPolicy = publishAt < 0 || doneAt < 0 ? '' : source.slice(publishAt, doneAt)
    const problems = []
    for (const [id, marker] of [
      ['remote-merge', NO_REMOTE_MERGE],
      ['manual-ci', NO_MANUAL_CI],
      ['commit-only-push', COMMIT_ONLY],
      ['assigned-draft-push', ASSIGNED_DRAFT_PUSH],
      ['draft-pr-only', DRAFT_PR],
      ['other-branch-push', NO_OTHER_PUSH],
      ['protected-branch-push', NO_PROTECTED_PUSH],
    ]) if (!contains(publishPolicy, marker)) problems.push({ id, line: lineAt(source, 'const publishRule'), message: `implement-node publication policy is missing its ${id} restriction` })
    if (!contains(source, 'const COMMIT_ONLY = BUILD_ONLY || a.commitOnly')) problems.push({
      id: 'build-only-commit-only', line: lineAt(source, 'const COMMIT_ONLY'),
      message: 'implement-node source is missing its build-only commit-only policy',
    })
    return problems
  }

  const required = REQUIRED[name]
  if (!required) return []
  const problems = required.flatMap((marker, index) => contains(source, marker) ? [] : [{
    id: ['no-push', 'remote-merge', 'manual-ci', 'local-base-sync', 'local-work-branch', 'protected-destination'][index],
    line: lineAt(source, 'const RULES'),
    message: `${name} source is missing its ${['no-push', 'remote-merge', 'manual-ci', 'local-base-sync', 'local-work-branch', 'protected-destination'][index]} policy`,
  }])
  if (name === 'swarm-review' && !contains(source, SYNTHESIS_READONLY)) problems.push({
    id: 'synthesis-readonly', line: lineAt(source, SYNTHESIS_READONLY),
    message: 'swarm-review source is missing its combined synthesis read-only policy',
  })
  return problems
}

const PROMPT_POLICIES = Object.freeze({
  readonly: [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI],
  'swarm-local': [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI, LOCAL_BASE_SYNC, LOCAL_WORK_BRANCH, PROTECTED_DESTINATION],
  'swarm-command': [NO_PUSH, NO_REMOTE_MERGE, NO_MANUAL_CI, NO_COMMIT],
  'swarm-synthesize': [SYNTHESIS_READONLY],
  'implementer-publish': [NO_REMOTE_MERGE, NO_MANUAL_CI, ASSIGNED_DRAFT_PUSH, DRAFT_PR, NO_OTHER_PUSH, NO_PROTECTED_PUSH],
  'implementer-commit-only': [NO_REMOTE_MERGE, NO_MANUAL_CI, COMMIT_ONLY],
})

/** Check one rendered agent prompt in the same side-effect mode Rule 16 enforces in source. */
export const promptEffectProblems = (mode, prompt) => {
  if (!Object.hasOwn(PROMPT_POLICIES, mode)) return [`rendered prompt has unknown effect policy mode: ${mode}`]
  const required = PROMPT_POLICIES[mode]
  return required.flatMap((marker) => contains(prompt, marker) ? [] : [`rendered prompt is missing: ${marker}`])
}

export const workflowEffectPolicy = Object.freeze({
  noPush: NO_PUSH,
  commandNoCommit: NO_COMMIT,
  noRemoteMerge: NO_REMOTE_MERGE,
  noManualCi: NO_MANUAL_CI,
  commitOnly: COMMIT_ONLY,
  assignedDraftPush: ASSIGNED_DRAFT_PUSH,
  draftPr: DRAFT_PR,
  noOtherPush: NO_OTHER_PUSH,
  noProtectedPush: NO_PROTECTED_PUSH,
  localBaseSync: LOCAL_BASE_SYNC,
  localWorkBranch: LOCAL_WORK_BRANCH,
  protectedDestination: PROTECTED_DESTINATION,
  synthesisReadonly: SYNTHESIS_READONLY,
})
