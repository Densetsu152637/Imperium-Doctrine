const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-z][a-z0-9-]*))?$/
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const NODE_ID = /^[A-Z0-9][A-Z0-9._/-]*$/

const invalid = (reason) => ({ ok: false, reason })

/** Validate train evidence and derive its numeric target and channelled tag. */
export function deriveTrainVersion(record) {
  if (!record || record.schemaVersion !== 1 || !Array.isArray(record.nodes)) return invalid('invalid-schema')
  const base = typeof record.baseTag === 'string' ? TAG.exec(record.baseTag) : null
  if (!base) return invalid('invalid-base-tag')
  if (typeof record.baseCommit !== 'string' || !SHA.test(record.baseCommit)) return invalid('invalid-base-commit')

  const nodes = new Map()
  for (const node of record.nodes) {
    if (!node || typeof node.id !== 'string' || !NODE_ID.test(node.id) || !SHA.test(node.commit ?? '')) return invalid('invalid-node')
    const prior = nodes.get(node.id)
    if (prior && prior !== node.commit) return invalid(`conflicting-node:${node.id}`)
    nodes.set(node.id, node.commit)
  }

  const parts = base.slice(1, 4).map(Number)
  if (!parts.every(Number.isSafeInteger)) return invalid('unsafe-base-version')
  const nextPatch = parts[2] + nodes.size
  if (!Number.isSafeInteger(nextPatch)) return invalid('patch-overflow')
  const version = `${parts[0]}.${parts[1]}.${nextPatch}`
  return { ok: true, version, tag: `v${version}${base[4] ? `-${base[4]}` : ''}`, nodeCount: nodes.size,
    nodeIds: [...nodes.keys()].sort() }
}
