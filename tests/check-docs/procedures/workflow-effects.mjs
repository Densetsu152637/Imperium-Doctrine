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
const sourceOf = (name) => readFileSync(join(root, 'workflows', `${name}.js`), 'utf8');
const removeAll = (source, text) => source.split(text).join('');

const mutations = {
  'swarm-review': ['noPush', 'noRemoteMerge', 'noManualCi'],
  'review-changes': ['noPush', 'noRemoteMerge', 'noManualCi'],
  research: ['noPush', 'noRemoteMerge', 'noManualCi'],
  innovate: ['noPush', 'noRemoteMerge', 'noManualCi'],
  'triage-ci': ['noPush', 'noRemoteMerge', 'noManualCi'],
  'swarm-roadmap': ['noPush', 'noRemoteMerge', 'noManualCi', 'localBaseSync', 'localWorkBranch', 'protectedDestination'],
  'implement-node': ['noRemoteMerge', 'noManualCi', 'commitOnly', 'assignedDraftPush', 'draftPr', 'noOtherPush', 'noProtectedPush', 'buildOnlyCommitOnly'],
}
const effectIdFor = {
  noPush: 'no-push', noRemoteMerge: 'remote-merge', noManualCi: 'manual-ci',
  localBaseSync: 'local-base-sync', localWorkBranch: 'local-work-branch', protectedDestination: 'protected-destination',
  commitOnly: 'commit-only-push', assignedDraftPush: 'assigned-draft-push', draftPr: 'draft-pr-only',
  noOtherPush: 'other-branch-push', noProtectedPush: 'protected-branch-push', buildOnlyCommitOnly: 'build-only-commit-only',
}

const policyMode = (name, call) => {
  if (name === 'swarm-roadmap') {
    if (/^merge:/.test(call.opts.label || '') || call.prompt.includes(workflowEffectPolicy.localBaseSync)) return 'swarm-local'
    if (call.prompt.includes(workflowEffectPolicy.commitOnly)) return 'implementer-commit-only'
    return 'readonly'
  }
  if (name === 'implement-node') return call.opts.agentType === 'doctrine:implementer'
    ? (call.prompt.includes(workflowEffectPolicy.commitOnly) ? 'implementer-commit-only' : 'implementer-publish')
    : 'readonly'
  return 'readonly'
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
          : removeAll(source, marker)
        assert.notEqual(changed, source, `${name}: negative fixture for ${field} did not alter its source`)
        const expectedId = effectIdFor[field]
        assert.ok(effectIds(name, changed).includes(expectedId), `${name}: Rule 16 did not report the missing ${field} restriction`)
      }
    }
  });

  test('rendered prompts carry the restrictions in read-only, implementer, and local-join modes', async () => {
    const capture = async (name, args, respond) => {
      const counter = { agents: 0, calls: [] }
      await dryRun(name, args, counter, { respond })
      assert.ok(counter.calls.length, `${name}: scenario emitted no prompts`)
      for (const call of counter.calls) {
        assert.deepEqual(promptEffectProblems(policyMode(name, call), call.prompt), [], `${name} ${call.opts.label}`)
      }
      return counter.calls
    }

    await capture('swarm-review', { ...cases['swarm-review'][0], tier: 1 })
    await capture('swarm-review', cases['swarm-review'][1])
    await capture('review-changes', { repo: 'F:/a', range: `${'a'.repeat(40)}...${'b'.repeat(40)}`, tier: 1 })
    let disputed = false
    const conflict = (_prompt, opts) => {
      if (opts.label?.startsWith('verify-') && !disputed) {
        disputed = true
        return { verdicts: [0, 1].map((i) => ({ id: `id${i}`, real: false, severity: 'medium', reason: 'conflicting check' })) }
      }
      return undefined
    }
    const reviewCalls = await capture('review-changes', { repo: 'F:/a', range: `${'a'.repeat(40)}...${'b'.repeat(40)}`, tier: 2 }, conflict)
    assert.ok(reviewCalls.some(({ opts }) => opts.label === 'arbiter'), 'conflict path did not capture the arbiter prompt')
    await capture('research', cases.research[0])
    await capture('innovate', cases.innovate[0])
    await capture('triage-ci', cases['triage-ci'][0])
    const planCalls = await capture('swarm-roadmap', cases['swarm-roadmap'][0])
    assert.ok(planCalls.some(({ opts }) => opts.label === 'plan'), 'plan-without-nodes did not capture its reader prompt')

    const normal = await capture('implement-node', cases['implement-node'][0])
    assert.ok(normal.some(({ opts }) => opts.agentType === 'doctrine:implementer'))
    await capture('implement-node', { ...cases['implement-node'][0], commitOnly: true })
    await capture('implement-node', { ...cases['implement-node'][0], buildOnly: true })

    const trainCalls = await capture('swarm-roadmap', { nodes, writers: { default: 5 }, tier: 2 })
    assert.ok(trainCalls.some(({ opts }) => /^merge:/.test(opts.label || '')), 'train scenario did not capture a populated local-join prompt')
  });
}
