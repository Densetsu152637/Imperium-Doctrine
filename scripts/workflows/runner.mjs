import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { metaOf, listOrchestrations, loadOrchestration } from '../orchestrations/contracts.mjs'
import { settle, runWorkflow } from '../orchestrations/runtime.mjs'
import { command, invoke } from './backend.mjs'
import { request } from './profiles.mjs'
import { openTree, finishTree } from './isolation.mjs'

/** Only trusted, installed workflow scripts may be compiled. Arguments are data, never source. */
export async function script(root, name) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('Invalid workflow name')
  const source = await readFile(join(root, 'workflows', name + '.js'), 'utf8')
  const meta = metaOf(source)
  if (!meta.ok || meta.value.name !== name) throw new Error('Invalid workflow metadata for ' + name)
  return source
}

async function dispatch(state, context, brief, options) {
  if (state.error) throw new Error(state.error)
  if (state.calls.length >= state.limit) throw new Error('Agent budget exhausted')
  const record = { name: context.name, label: options.label, profile: options.agentType, isolation: options.isolation }
  state.calls.push(record)
  const profile = await request(state.config, brief, options)
  const policy = state.backend === 'codex' ? '\nLeave edits for root. Do not commit, push or open a PR.' : ''
  const note = options.isolation || context.tree ? '\nUse the existing isolated worktree and branch in the working directory.' : ''
  const call = { ...profile, prompt: profile.prompt + note + policy }
  Object.assign(record, { tier: call.tier, model: call.model, effort: call.effort })
  if (state.mode !== 'live') {
    if (state.mode === 'plan') record.argv = command(state.backend, call)
    return context.fixture.agents?.[options.label] ?? null
  }
  if (options.isolation && options.isolation !== 'worktree') throw new Error('Unsupported isolation')
  if (options.isolation) {
    if (context.busy) throw new Error('Concurrent writers require separate child workflows')
    context.busy = true
  }
  try {
    if (options.isolation && !context.tree) {
      context.tree = await state.open(state.cwd, state.storage, context.args?.base)
      state.worktrees.push(context.tree)
    }
    return await runAgent(state, context, call)
  } finally {
    if (options.isolation) context.busy = false
  }
}

async function runAgent(state, context, call) {
  const cwd = context.tree?.path ?? state.cwd
  return invoke(state.backend, call, cwd, state.execute)
}

async function protect(state, operation) {
  const result = await settle(operation)
  if (result.ok) return result.value
  state.error ??= result.problem
  throw new Error(state.error)
}

async function runOne(state, name, input, ancestors = []) {
  if (state.error) throw new Error(state.error)
  if (ancestors.includes(name)) throw new Error('Recursive workflow ' + name)
  const { root, tiers } = state.config
  const source = await script(root, name)
  const fixture = state.mode !== 'live' && listOrchestrations(root).includes(name)
    ? loadOrchestration(root, name).fixture : {}
  const args = input ?? fixture.args ?? {}
  const context = { name, args, fixture }
  const childWorkflow = (child, data) => protect(state, async () => {
    const run = await runOne(state, child.replace(/^doctrine:/, ''), data, [...ancestors, name])
    if (run.error) throw new Error(run.error)
    return run.result
  })
  try {
    return await runWorkflow({
      source, tiers, args, fixture, tier: args.tier ?? 2, childWorkflow,
      dispatch: (brief, options) => protect(state, () => dispatch(state, context, brief, options)),
    })
  } finally {
    if (context.tree) Object.assign(context.tree, await state.finish(state.cwd, context.tree))
  }
}

/** Run one workflow tree with a shared call budget. Failures survive script fallback handlers. */
export async function runPortable(name, args, options) {
  const state = { limit: 100, open: openTree, finish: finishTree, ...options, calls: [], worktrees: [] }
  const result = await settle(() => runOne(state, name, args))
  const { childEvents, ...run } = result.ok ? result.value : { result: null, error: result.problem }
  return { ...run, error: state.error ?? run.error, calls: state.calls, worktrees: state.worktrees }
}
