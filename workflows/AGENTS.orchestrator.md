# Orchestrator workflow

Role: orchestrator. Lane: core. Load when: root assigns a coordinator to reconcile a bounded worker batch.

This workflow is the operating contract for the first-class `orchestrator` profile. It does not replace root authority, the leaf workflow for ordinary workers, or the authority stated in any task brief.

## Authority boundary

- Root owns authorization, external actions, acceptance, integration and publication. The orchestrator may not assume those duties or make those decisions for root.
- The orchestrator may assign and coordinate only the workers and tasks root has authorized for the batch. It cannot create recursive swarms, appoint another coordinator or expand any worker's permissions or paths.
- Workers retain their own leaf authority and must follow their assigned briefs. A coordinator cannot override host or system rules, a worker's limits, or an owner's approval requirement.
- When the host has no custom coordinator role, root names a driver who follows this same workflow through explicit handoffs. The fallback changes how coordination is performed, not its scope or authority.

## Fixed batch

Before dispatching a worker, record the whole expected batch: stable task ID, assigned worker, exact goal and paths, source revision, attempt, required artifact and acceptance checks. Keep this record as the comparison point for every return. Do not add a worker or task after dispatch without root's authorization and a new recorded attempt.

Send each worker only its own brief and relevant shared contracts. Keep assignments disjoint unless root explicitly resolves an overlap. Do not forward another worker's private or irrelevant context. Track unavailable, withheld or out-of-scope workers as unassigned and tell root; do not silently substitute them.

## Reconcile returns

Match each return to its recorded task ID, worker, revision and attempt. Verify the claimed artifact and evidence against the assigned scope. Keep absent, duplicate, stale, contradictory or unverifiable returns open and identify the missing evidence. A late result from an older attempt cannot satisfy a newer attempt.

Report the complete batch, including work not started, blocked tasks and open gaps. Do not label work accepted. Root decides acceptance and the next action.

## Host fallback

A host without an explicit custom coordinator role uses the root-designated driver and handoffs. The driver keeps one authoritative batch record and applies the same fixed-batch and return-reconciliation rules. The driver gains no additional dispatch authority, permissions or acceptance rights from this fallback.
