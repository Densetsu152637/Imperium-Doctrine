import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function workflowCoordinationProblems(name, source) {
  const feature = /Class:\s*feature swarm/i.test(source)
  const plan = /coordination:\s*\{\s*event:\s*(?:coordinatorStarted\s*\?\s*'continue'\s*:\s*'plan'|'plan')/s.test(source)
  const work = /coordination:\s*\{\s*event:\s*'work'\s*,\s*id:/s.test(source)
  const problems = []
  if (feature && !plan) problems.push('feature swarm has no coordinator plan')
  if (feature && !work) problems.push('feature swarm has no assigned worker marker')
  if (!feature && plan) problems.push('ordinary workflow starts a coordinator')
  if (name === 'swarm-roadmap' && feature && !/coordination:\s*\{\s*event:\s*'work'\s*,\s*id:/s.test(source)) problems.push('roadmap child work is not marked')
  return problems
}

export async function checkWorkflows(root) {
  const dir = join(root, 'workflows')
  const files = (await readdir(dir)).filter((name) => name.endsWith('.js')).sort()
  const problems = []
  for (const file of files) {
    const source = await readFile(join(dir, file), 'utf8')
    for (const message of workflowCoordinationProblems(file.slice(0, -3), source)) problems.push(file + ': ' + message)
  }
  return problems
}
