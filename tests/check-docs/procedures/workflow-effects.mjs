import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promptEffectProblems, workflowEffectPolicy } from '../../../scripts/check-docs/workflow-effects.mjs';
import { workflowProblems } from '../../../scripts/check-docs/workflow-scripts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const agents = new Set(readdirSync(join(root, 'agents')).filter((file) => file.endsWith('.md')).map((file) => file.slice(0, -3)));
const effectIds = (name, source) => workflowProblems(`workflows/${name}.js`, source, agents)
  .map(([, message]) => /^\[workflow-effect/.test(message) ? message.match(/^\[workflow-effect\/([^\]]+)\]/)?.[1] : null)
  .filter(Boolean);
const sourceOf = (name) => readFileSync(join(root, 'workflows', `${name}.js`), 'utf8').replace(/\r\n/g, '\n');
const removeAll = (source, text) => source.split(text).join('');
const removeAllInsensitive = (source, text) => source.replace(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '');
const ratioSourceOf = (name) => readFileSync(join(root, 'orchestrations', name, 'main.ratio'), 'utf8')
  .replace(/\r\n/g, '\n')
  .replace(/\/\/ doctrine:prompts:begin[\s\S]*?\/\/ doctrine:prompts:end/, '');

const mutations = {
  'swarm-review': ['noPush', 'noRemoteMerge', 'noManualCi', 'synthesisReadonly'],
  'review-changes': ['noPush', 'noRemoteMerge', 'noManualCi'],
  research: ['noPush', 'noRemoteMerge', 'noManualCi'],
  innovate: ['noPush', 'noRemoteMerge', 'noManualCi'],
  'triage-ci': ['noPush', 'noRemoteMerge', 'noManualCi'],
  'swarm-roadmap': ['noPush', 'noRemoteMerge', 'noManualCi', 'localBaseSync', 'localWorkBranch', 'protectedDestination'],
  'implement-node': ['noRemoteMerge', 'noManualCi', 'commitOnly', 'assignedDraftPush', 'draftPr', 'noOtherPush', 'noProtectedPush', 'buildOnlyCommitOnly'],
}
const effectIdFor = {
  noPush: 'no-push', noRemoteMerge: 'remote-merge', noManualCi: 'manual-ci', synthesisReadonly: 'synthesis-readonly',
  localBaseSync: 'local-base-sync', localWorkBranch: 'local-work-branch', protectedDestination: 'protected-destination',
  commitOnly: 'commit-only-push', assignedDraftPush: 'assigned-draft-push', draftPr: 'draft-pr-only',
  noOtherPush: 'other-branch-push', noProtectedPush: 'protected-branch-push', buildOnlyCommitOnly: 'build-only-commit-only',
  boundDraftGate: 'bound-draft-gate', unboundCommitGate: 'unbound-commit-gate',
  boundRemoteMerge: 'bound-remote-merge', unboundRemoteMerge: 'unbound-remote-merge',
  boundManualCi: 'bound-manual-ci', unboundManualCi: 'unbound-manual-ci', boundRulesInterpolation: 'bound-rules-interpolation',
  unboundNoPush: 'unbound-no-push',
}
const ratioMutations = {
  'implement-node': ['boundRemoteMerge', 'unboundRemoteMerge', 'boundManualCi', 'unboundManualCi', 'unboundNoPush', 'commitOnly', 'assignedDraftPush', 'draftPr', 'noOtherPush', 'noProtectedPush', 'boundDraftGate', 'unboundCommitGate', 'boundRulesInterpolation'],
  research: ['noPush', 'noRemoteMerge', 'noManualCi'],
  'review-changes': ['noPush', 'noRemoteMerge', 'noManualCi'],
  'swarm-review': ['noPush', 'noRemoteMerge', 'noManualCi'],
  'triage-ci': ['noPush', 'noRemoteMerge', 'noManualCi'],
}
const ratioMarkerFor = {
  ...workflowEffectPolicy,
  commitOnly: 'Commit-only.',
  boundDraftGate: 'if maybe.is_some(a.baseSha) and not (a.commitOnly ?? false) {',
  unboundCommitGate: 'if (a.commitOnly ?? false) and (a.noBuilds ?? false) {',
  boundRulesInterpolation: '{rules}{cache}{approved_plan}{checks}',
  boundRemoteMerge: workflowEffectPolicy.noRemoteMerge,
  unboundRemoteMerge: workflowEffectPolicy.noRemoteMerge,
  boundManualCi: workflowEffectPolicy.noManualCi,
  unboundManualCi: workflowEffectPolicy.noManualCi,
  unboundNoPush: workflowEffectPolicy.noPush,
}
const sourceSlice = (source, start, end) => {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  return from < 0 || to < 0 ? '' : source.slice(from, to)
}
const implementNodeCallProblems = (source) => sourceSlice(source, 'const briefFor = ', '// doctrine:prompts:begin')
  .includes('${rulesFor(from, node.checks)}') ? [] : ['rules-interpolation']
const ratioEffectProblems = (name, source) => {
  if (name !== 'implement-node') return (ratioMutations[name] || [])
    .filter((field) => !source.toLowerCase().includes(ratioMarkerFor[field].toLowerCase()))
    .map((field) => effectIdFor[field])
  const unbound = sourceSlice(source, 'fn writer_rules(no_builds: Bool)', 'fn local_brief(')
  const bound = sourceSlice(source, 'let rules = if maybe.is_some(a.baseSha)', '\n  let checks =')
  const brief = sourceSlice(source, 'let brief = "Implement plan node {options.id}', '\n\n  adapter.write_head')
  const scoped = {
    boundRemoteMerge: bound,
    unboundRemoteMerge: unbound,
    boundManualCi: bound,
    unboundManualCi: unbound,
    unboundNoPush: unbound,
    commitOnly: unbound,
    assignedDraftPush: bound,
    draftPr: bound,
    noOtherPush: bound,
    noProtectedPush: bound,
    boundDraftGate: source,
    unboundCommitGate: source,
    boundRulesInterpolation: brief,
  }
  return Object.entries(scoped).filter(([field, text]) => !text.toLowerCase().includes(ratioMarkerFor[field].toLowerCase()))
    .map(([field]) => effectIdFor[field])
}
const ratioPolicyRegion = (name, source, field) => {
  if (name !== 'implement-node') return source
  if (field === 'boundRulesInterpolation') return sourceSlice(source, 'let brief = "Implement plan node {options.id}', '\n\n  adapter.write_head')
  if (field === 'unboundCommitGate' || field === 'boundDraftGate') return source
  if (field.startsWith('unbound') || field === 'commitOnly') return sourceSlice(source, 'fn writer_rules(no_builds: Bool)', 'fn local_brief(')
  return sourceSlice(source, 'let rules = if maybe.is_some(a.baseSha)', '\n  let checks =')
}
const ratioCallsites = {
  'implement-node': [
    'if maybe.is_some(a.baseSha) and not (a.commitOnly ?? false) {',
    'if (a.commitOnly ?? false) and (a.noBuilds ?? false) {',
    'Commit-only. Do not push any branch.',
    '{rules}{cache}{approved_plan}{checks}',
    'Critic gate, round {round}, for plan node {options.id}: review branch',
  ],
  research: [
    'Write no files. {rules()}\\nLedger:',
    '{blind_note} {rules()}\\nList what is missing:',
    'do not weigh or vote on them. {rules()}\\nAnswer:',
  ],
  'review-changes': [
    'Give a corrected severity. {rules()}\\n{host.pretty(json.encode(list.map(reply.findings, finding_json)))}',
    'Give a corrected severity.\\n{rules()}\\n{host.pretty(json.encode(list.map(batch, candidate_json)))}',
    'then decide real or not, with severity. {rules()}\\n{host.pretty(json.encode(list.map(disputed, disputed_json)))}',
  ],
  'swarm-review': [
    'Give a corrected severity.\\n{s.rules}\\nFindings:\\n{host.pretty(json.encode(list.map(findings, finding_json)))}',
    'Two verifiers disagreed. For each, read the code and both reasons, then decide real or not, with severity.\\n{s.rules}\\n{host.pretty(json.encode(list.map(pending, dispute_json)))}',
    'Write no files; do not edit code, commit or push, merge any remote branch or pull request, or manually rerun or trigger CI jobs.',
    'Order critical and high security first.\\n{report_step}\\nDo not edit code, commit or push, merge any remote branch or pull request, or manually rerun or trigger CI jobs.',
  ],
  'triage-ci': [
    'Do not act on any route. {rules()}\\n{text.join(headings, "\\n\\n")}',
    'runner trouble? {rules()}\\n{excerpt(c)}',
    'Do not act on any route. {rules()}\\n{details}',
  ],
}
const staleRatioCallsites = {
  research: ['return none if coverage is adequate. {rules()}\\nLedger:'],
  'swarm-review': [
    'Do not edit files or commit. Do not push any branch. Do not merge a pull request or push a merge to any remote branch. Do not manually rerun or trigger CI jobs. Two verifiers disagreed.',
    '3. Write no files.\\nDo not edit code or commit. Do not push any branch.',
  ],
  'triage-ci': ['do not edit files or comment'],
}
const ratioCallsiteProblems = (name, source) => [
  ...(ratioCallsites[name] || []).filter((marker) => !source.includes(marker)).map(() => 'missing corrected prompt placement'),
  ...(staleRatioCallsites[name] || []).filter((marker) => source.toLowerCase().includes(marker.toLowerCase())).map(() => 'stale prompt placement'),
]

const policyMode = (name, call, scenario) => {
  const label = call.opts.label || ''
  if (name === 'swarm-roadmap') {
    if (label.startsWith('merge:')) {
      if (call.opts.agentType !== 'doctrine:implementer') throw new Error(`swarm-roadmap merge call has unexpected role: ${label}`)
      return 'swarm-local'
    }
    if (label.startsWith('hand:') || label.startsWith('security:')) {
      if (call.opts.agentType !== 'doctrine:implementer') throw new Error(`swarm-roadmap command call has unexpected role: ${label}`)
      return 'swarm-command'
    }
    if (label.startsWith('implement:') && call.opts.phase === 'Implement') {
      if (call.opts.agentType !== 'doctrine:implementer') throw new Error(`swarm-roadmap nested implement call has unexpected role: ${label}`)
      return 'implementer-commit-only'
    }
    if (call.opts.agentType === 'doctrine:implementer') throw new Error(`swarm-roadmap implementer call has no effect policy: ${label}`)
    return 'readonly'
  }
  if (name === 'implement-node') {
    if (call.opts.agentType !== 'doctrine:implementer') return 'readonly'
    return scenario.commitOnly || scenario.buildOnly ? 'implementer-commit-only' : 'implementer-publish'
  }
  if (name === 'swarm-review') {
    const synthesis = label === 'synthesize' || call.opts.phase === 'Synthesize' || call.opts.agentType === 'doctrine:architect'
    if (synthesis && (label !== 'synthesize' || call.opts.phase !== 'Synthesize' || call.opts.agentType !== 'doctrine:architect')) throw new Error('swarm-review synthesis call has an unexpected label, phase or role')
    if (synthesis) return 'swarm-synthesize'
    return 'readonly'
  }
  if (['review-changes', 'research', 'innovate', 'triage-ci'].includes(name)) return 'readonly'
  throw new Error(`workflow has no rendered prompt effect policy: ${name}`)
}

const reviewRange = `${'a'.repeat(40)}...${'b'.repeat(40)}`
const reviewEvidence = {
  reviewedRange: reviewRange,
  analyzerEvidence: { checks: [], noApplicable: 'No analyzer applies to this fixed fixture.' },
}
const reviewFinding = {
  id: 'D1-1', severity: 'medium', title: 'A supported behavior mismatch', location: 'src/review.js:12',
  evidence: 'The changed branch returns before applying the documented result.',
  fix: 'Apply the result before returning from the branch.',
}
const reviewScope = {
  files: 2, summary: 'Updates the review gate and its tests.', securityBoundary: false,
  dimensions: [{ name: 'tests', focus: 'review-gate behavior' }], ...reviewEvidence,
}
const reviewResponse = (opts, disagree = false) => {
  if (opts.label === 'diffstat') return { insertions: 100, deletions: 100 }
  if (opts.label === 'scope') return reviewScope
  if (opts.label === 'find:all' || opts.label === 'find:tests') return { findings: [reviewFinding], ...reviewEvidence }
  if (opts.label === 'verify' || opts.label === 'verify-correctness' || opts.label === 'verify-impact' || opts.label === 'arbiter') {
    const real = !(disagree && opts.label === 'verify-impact')
    return { verdicts: [{ id: reviewFinding.id, real, severity: 'medium', reason: real ? 'The cited path confirms the finding.' : 'This verifier does not reproduce the finding.' }] }
  }
  return undefined
}
const schemaReply = (schema, path = 'v', index = 0) => {
  if (schema?.enum) return schema.enum[0]
  if (schema?.type === 'object') return Object.fromEntries(Object.entries(schema.properties || {}).filter(([key]) => key !== 'handover')
    .map(([key, value]) => [key, key === 'id' ? `id${index}` : schemaReply(value, `${path}.${key}`, index)]))
  if (schema?.type === 'array') return [0, 1].map((item) => schemaReply(schema.items || {}, `${path}${item}`, item))
  if (schema?.type === 'boolean') return true
  if (schema?.type === 'number') return 1
  return path
}
const trainFixtureReply = (counter, prompt, opts) => {
  if (opts.label?.startsWith('hand:')) {
    const wanted = /--want "([^"]*)"/.exec(prompt)?.[1].split(',').filter(Boolean) || []
    return { ran: true, claimed: wanted.map((id) => {
      const slug = id.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      return { id, branch: `node/${slug}`, worktree: `/worktrees/${slug}` }
    }), taken: [], cursor: 1 }
  }
  if (opts.label?.startsWith('implement:')) {
    const id = opts.label.slice('implement:'.length)
    const child = counter.children.filter((item) => item.id === id).at(-1)
    const branch = child?.branch || `node/${id.toLowerCase()}`
    const worktree = child?.worktree || `/worktrees/${id.toLowerCase()}`
    const ordinal = Number(/(\d+)$/.exec(id)?.[1] || 1).toString(16)
    const commit = ordinal.repeat(40).slice(0, 40)
    const acceptance = (child?.acceptance || []).map((check) => ({ check, pass: true }))
    return { branch, worktree, commit, pr: null, summary: `${id} built for the train fixture.`, acceptance,
      commits: [`${commit.slice(0, 12)} ${id}: implement acceptance`], tests: [{ name: id, item: acceptance[0]?.check || 'acceptance' }] }
  }
  if (opts.label?.startsWith('critic:')) return { findings: [], coveredAll: true, moreFindings: false, securityTouched: false }
  if (opts.label?.startsWith('merge:')) {
    const raw = /Merge these in order: (\[[\s\S]*?\])\./.exec(prompt)?.[1] || '[]'
    const units = JSON.parse(raw)
    const ids = units.map((unit) => unit.id)
    return { status: 'done', head: 'f'.repeat(40), compiles: true, merged: ids, failures: [], ran: ids,
      newSuites: ids.map((id) => ({ id, name: `${id} fixture suite` })),
      tests: ids.map((id) => ({ id: `${id}/${id}`, result: 'passed', suite: id })) }
  }
  return undefined
}

export const registerWorkflowEffectTests = ({ test, dryRun, cases, nodes }) => {
  test('Rule 16 checks source restrictions and rejects one-at-a-time policy removals', () => {
    for (const name of Object.keys(mutations)) {
      const source = sourceOf(name)
      assert.deepEqual(effectIds(name, source), [], `${name}: source policy`)
      for (const field of mutations[name]) {
        const marker = workflowEffectPolicy[field]
        const changed = field === 'buildOnlyCommitOnly'
          ? source.replace('const COMMIT_ONLY = BUILD_ONLY || a.commitOnly', 'const COMMIT_ONLY = a.commitOnly')
          : field === 'synthesisReadonly' ? removeAllInsensitive(source, marker) : removeAll(source, marker)
        assert.notEqual(changed, source, `${name}: negative fixture for ${field} did not alter its source`)
        if (field === 'synthesisReadonly') assert.equal(changed.toLowerCase().includes(marker.toLowerCase()), false, 'synthesis negative fixture must remove both case-insensitive occurrences')
        const expectedId = effectIdFor[field]
        assert.ok(effectIds(name, changed).includes(expectedId), `${name}: Rule 16 did not report the missing ${field} restriction`)
      }
    }
  });

  test('implement-node bound policy and rules interpolation negatives stay scoped to production definitions', () => {
    const source = sourceOf('implement-node')
    const publish = sourceSlice(source, 'const publishRule', '\nconst DONE')
    const withoutDraft = publish.replace(workflowEffectPolicy.draftPr, '')
    assert.notEqual(withoutDraft, publish, 'bound draft policy fixture did not target publishRule')
    assert.ok(effectIds('implement-node', source.replace(publish, withoutDraft)).includes('draft-pr-only'), 'Rule 16 accepted a bound branch without its draft-only restriction')

    assert.deepEqual(implementNodeCallProblems(source), [], 'implement-node must interpolate rulesFor into its actual implementer brief')
    const brief = sourceSlice(source, 'const briefFor = ', '// doctrine:prompts:begin')
    const withoutRules = brief.replace('${rulesFor(from, node.checks)}', '')
    assert.notEqual(withoutRules, brief, 'rules interpolation fixture did not target briefFor')
    assert.ok(implementNodeCallProblems(source.replace(brief, withoutRules)).includes('rules-interpolation'), 'removing rulesFor from the implementer brief was not detected')
  });

  test('handwritten Ratio adapter prompts retain separate effect restrictions outside generated blocks', () => {
    for (const name of Object.keys(ratioMutations)) {
      const source = ratioSourceOf(name)
      assert.deepEqual(ratioEffectProblems(name, source), [], `${name}: manual Ratio policy`)
      for (const field of ratioMutations[name]) {
        const marker = ratioMarkerFor[field]
        const region = ratioPolicyRegion(name, source, field)
        const changedRegion = removeAll(region, marker)
        const changed = source.replace(region, changedRegion)
        assert.notEqual(changed, source, `${name}: Ratio negative fixture for ${field} did not alter the adapter`)
        assert.ok(ratioEffectProblems(name, changed).includes(effectIdFor[field]), `${name}: Ratio policy drift was not reported for ${field}`)
      }
    }
  });

  test('handwritten Ratio policy is attached to each affected adapter call path', () => {
    for (const [name, markers] of Object.entries(ratioCallsites)) {
      const source = ratioSourceOf(name)
      assert.deepEqual(ratioCallsiteProblems(name, source), [], `${name}: policy call sites`)
      for (const marker of markers) {
        const changed = removeAll(source, marker)
        assert.notEqual(changed, source, `${name}: call-site negative fixture did not alter the adapter`)
        assert.ok(ratioCallsiteProblems(name, changed).length, `${name}: removing a manual policy call site was not detected`)
      }
    }
  });

  test('rendered prompts carry the restrictions in read-only, implementer, and local-join modes', async () => {
    const capture = async (name, args, respond, recursive = false) => {
      const counter = { agents: 0, calls: [], children: [] }
      if (recursive) counter.agent = (prompt, opts) => trainFixtureReply(counter, prompt, opts) ?? (opts.schema ? schemaReply(opts.schema) : 'text')
      await dryRun(name, args, counter, { respond: recursive ? null : respond })
      assert.ok(counter.calls.length, `${name}: scenario emitted no prompts`)
      for (const call of counter.calls) {
        assert.deepEqual(promptEffectProblems(policyMode(name, call, args), call.prompt), [], `${name} ${call.opts.label}`)
      }
      return counter.calls
    }

    const tierOneCalls = await capture('swarm-review', { ...cases['swarm-review'][0], tier: 1 })
    const ordinaryCalls = await capture('swarm-review', cases['swarm-review'][1])
    assert.ok(tierOneCalls.some(({ opts }) => opts.label === 'synthesize' && opts.phase === 'Synthesize'), 'tier 1 did not capture its dedicated synthesis mode')
    assert.ok(ordinaryCalls.some(({ opts }) => opts.label === 'synthesize' && opts.phase === 'Synthesize'), 'no-report flow did not capture its dedicated synthesis mode')
    for (const field of ['label', 'phase', 'agentType']) {
      const opts = { label: 'synthesize', phase: 'Synthesize', agentType: 'doctrine:architect', [field]: 'invalid' }
      assert.throws(() => policyMode('swarm-review', { opts }, {}), /unexpected label, phase or role/, `invalid synthesis ${field} must fail closed`)
    }
    const synthesisPolicy = workflowEffectPolicy.synthesisReadonly
    for (const clause of ['do not edit code', 'commit or push', 'merge any remote branch or pull request', 'manually rerun or trigger CI jobs']) {
      const changed = removeAll(synthesisPolicy, clause)
      assert.notEqual(changed, synthesisPolicy, `synthesis negative fixture for ${clause} did not alter the marker`)
      assert.ok(promptEffectProblems('swarm-synthesize', changed).some((problem) => problem.includes(synthesisPolicy)), `synthesis policy accepted missing ${clause}`)
    }
    const tierOneReview = await capture('review-changes', { repo: 'F:/a', range: reviewRange, tier: 1 }, (_prompt, opts) => reviewResponse(opts))
    assert.ok(tierOneReview.some(({ opts }) => opts.label === 'find:all'), 'tier 1 did not capture its all-dimension critic')
    assert.ok(tierOneReview.some(({ opts }) => opts.label === 'verify'), 'tier 1 did not capture its verifier')
    const reviewArgs = { repo: 'F:/a', range: reviewRange, tier: 2, dimensions: ['tests'] }
    const reviewCalls = await capture('review-changes', reviewArgs, (_prompt, opts) => reviewResponse(opts, true))
    assert.ok(reviewCalls.some(({ opts }) => opts.label === 'scope'), 'review did not capture an evidence-backed scope')
    assert.ok(reviewCalls.some(({ opts }) => opts.label === 'find:tests'), 'review did not capture its single test dimension')
    assert.ok(reviewCalls.some(({ opts }) => opts.label === 'verify-correctness'), 'conflict path missed the first verifier')
    assert.ok(reviewCalls.some(({ opts }) => opts.label === 'verify-impact'), 'conflict path missed the disagreeing verifier')
    assert.ok(reviewCalls.some(({ opts }) => opts.label === 'arbiter'), 'same-id verifier conflict did not capture the arbiter prompt')
    const diffstatCalls = await capture('review-changes', {
      ...reviewArgs, smallDiff: true, boundaryTouched: false, checksGreen: true,
    }, (_prompt, opts) => reviewResponse(opts))
    assert.ok(diffstatCalls.some(({ opts }) => opts.label === 'diffstat'), 'non-self-check smallDiff path did not capture the stat reader prompt')
    assert.ok(diffstatCalls.some(({ opts }) => opts.label === 'scope'), 'diffstat review did not proceed through evidence-backed scope')
    assert.ok(diffstatCalls.some(({ opts }) => opts.label === 'find:tests'), 'diffstat review did not reach its test dimension')
    await capture('research', cases.research[0])
    await capture('innovate', cases.innovate[0])
    await capture('triage-ci', cases['triage-ci'][0])
    const planCalls = await capture('swarm-roadmap', cases['swarm-roadmap'][0])
    assert.ok(planCalls.some(({ opts }) => opts.label === 'plan'), 'plan-without-nodes did not capture its reader prompt')

    const normal = await capture('implement-node', {
      ...cases['implement-node'][0], repo: 'F:/a', repoKey: 'owner/repo', base: 'origin/main',
      baseSha: 'a'.repeat(40), branch: 'feature/N', worktree: 'F:/work/N',
    })
    assert.ok(normal.some(({ opts }) => opts.agentType === 'doctrine:implementer'), 'ordinary authorized implementer path was not captured')
    assert.ok(normal.some(({ opts }) => opts.agentType === 'doctrine:critic'), 'ordinary critic path was not captured')
    const commitOnly = await capture('implement-node', { ...cases['implement-node'][0], commitOnly: true })
    assert.ok(commitOnly.some(({ opts }) => opts.agentType === 'doctrine:implementer'), 'commit-only implementer path was not captured')
    const buildOnly = await capture('implement-node', { ...cases['implement-node'][0], buildOnly: true })
    assert.ok(buildOnly.some(({ opts }) => opts.agentType === 'doctrine:implementer'), 'build-only implementer path was not captured')
    const commitNoBuilds = await capture('implement-node', { ...cases['implement-node'][0], commitOnly: true, noBuilds: true })
    assert.ok(commitNoBuilds.some(({ opts, prompt }) => opts.agentType === 'doctrine:implementer' && prompt.includes('Commit-only: do not push any branch')), 'commit-only/no-builds PROMPTS.commit path was not captured')

    const trainCalls = await capture('swarm-roadmap', { nodes, writers: { default: 5 }, tier: 2, builds: { maxWorktrees: 5 } },
      undefined, true)
    assert.ok(trainCalls.some(({ opts }) => /^merge:/.test(opts.label || '')), 'train scenario did not capture a populated local-join prompt')
    const nestedImplementers = trainCalls.filter(({ opts }) => opts.label?.startsWith('implement:') && opts.phase === 'Implement')
    assert.ok(nestedImplementers.length, 'train scenario did not capture nested build-only implementer prompts')
    const handCalls = await capture('swarm-roadmap', { nodes, writers: { default: 5 }, tier: 2, builds: { maxWorktrees: 5 } },
      (_prompt, opts) => opts.label?.startsWith('hand:') ? { ran: false, refusal: 'intentional hand prompt capture' } : undefined)
    const localCommands = handCalls.filter(({ opts }) => /^(?:hand|security):/.test(opts.label || ''))
    assert.ok(localCommands.some(({ opts }) => /^hand:/.test(opts.label || '')), 'explicit hand-out scenario did not capture the state-writer prompt')
    assert.equal(policyMode('swarm-roadmap', { opts: { label: 'security:N1', phase: 'Review', agentType: 'doctrine:implementer' } }, {}), 'swarm-command', 'security state commands use the local-command policy')
    for (const call of localCommands) {
      assert.equal(call.opts.agentType, 'doctrine:implementer', `${call.opts.label} must use the state-writer role`)
      for (const field of ['noPush', 'noRemoteMerge', 'noManualCi', 'commandNoCommit']) {
        const marker = workflowEffectPolicy[field]
        const changed = removeAll(call.prompt, marker)
        assert.notEqual(changed, call.prompt, `${call.opts.label}: negative fixture for ${field} did not alter its prompt`)
        assert.ok(promptEffectProblems('swarm-command', changed).some((problem) => problem.includes(marker)), `${call.opts.label}: command policy accepted missing ${field}`)
      }
    }
    assert.ok(promptEffectProblems('unclassified', 'Do not push any branch.').length, 'unknown prompt modes must fail closed')
  });
}
