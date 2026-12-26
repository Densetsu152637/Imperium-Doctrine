---
name: operations
description: "Use when upgrading dependencies, migrating at scale, releasing, changing infrastructure, tuning performance, running long loops, supervising services, checking rollout readiness or rehearsing a backup restore."
---

# Operations

Role: shared. Lane: core. Load when: the task upgrades dependencies, migrates code at scale, releases, applies infrastructure, tunes performance, runs a long loop, or involves service supervision, rollout readiness, observability or a backup restore rehearsal.

Load only the file that matches the work; a task spanning two loads both.

For service work, use the matching section below.

- [Dependency upgrades](dependency-upgrades.md): version bumps of libraries, toolchains or base images, and their lockfiles.
- [Migrations](migrations.md): codemods and mechanical changes across many files or packages, executed in batches.
- [Release](release.md): versioning, tagging and publishing packages or artifacts.
- [Infrastructure](infrastructure.md): infrastructure as code and cluster manifests (Terraform, Pulumi, Kubernetes and the like).
- [Performance](performance.md): speed, memory or throughput work judged by measurement.
- [Loops](loops.md): repeated fix-and-check or polling runs with many iterations.

- [Service supervision](#service-supervision): supervisor declarations and scoped lifecycle verification.
- [Staged service rollout](#staged-service-rollout): placement, readiness, traffic handover and rollback.
- [Backup restore rehearsal](#backup-restore-rehearsal): native restore to a disposable target and recovery evidence.
- [Readiness and service evidence](#readiness-and-service-evidence): operator signals for automation and running services.

## Shared rules

- Irreversible steps (publish, tag push, infrastructure apply or destroy, data migration, deletion) need user authority through root; a 0.x.y release under [release autonomy](release.md#release-autonomy) carries it. A leaf prepares the step and its evidence and reports it; root asks the user. Where a host guard denies publish and infrastructure commands to leaves, root still checks the authorization itself.
- Record evidence per step: command, revision, output locator and verdict, under [shared validation](../../guides/validation.md#shared-validation-rules).
- Set a rollback point before each step that changes shared state (a commit, tag, state backup or saved plan) and state how to return to it.
- Heavy runs (full suites, benchmarks, large builds) follow [shared hardware tests](../ci-and-hardware/SKILL.md#shared-hardware-tests).

## Service supervision

When a project has selected a supervisor and has no declaration, identify separately runnable components from its entry points. Check working directories, runtime versions, ports, readiness signals, shutdown behavior, log ownership and retention. Resolve a port or runtime conflict before starting. Prepare the checked-in declaration and a short runbook with the project's scoped start, status, log, stop and restart operations for each component.

For a Node service already using PM2, this candidate ecosystem JSON assumes the web and worker entry points each send the PM2 ready message and handle graceful shutdown. Set the timeouts from observed startup and drain times. Record where the approved log rotation policy applies to each process.

```json
{
  "apps": [
    {
      "name": "orders-web",
      "script": "./src/web.mjs",
      "wait_ready": true,
      "listen_timeout": 10000,
      "kill_timeout": 10000,
      "autorestart": true
    },
    {
      "name": "orders-worker",
      "script": "./src/worker.mjs",
      "wait_ready": true,
      "listen_timeout": 10000,
      "kill_timeout": 30000,
      "autorestart": true
    }
  ]
}
```

When the task authorizes execution, check the web application response and the worker's ability to consume a disposable test job. Stop each named process and record exit and drain results. Restart it and check readiness again. Check the unrelated process still has the same identity and remains ready. Report a supervisor status alone as insufficient for readiness. For local development without a supervisor, prefer the foreground. If the task needs background execution, record the named session, process identity, bounded log locator and readiness result. Apply [process cleanup](../../AGENTS.md#process-cleanup) and record the stop result or the approved continuation owner.

## Staged service rollout

Choose a rolling replacement when versions may coexist, a small canary when a representative traffic slice can be measured separately, or a parallel deployment when handover needs an independent target. Keep the staged plan and any preview under the [infrastructure rules](infrastructure.md#infrastructure-as-code). Pin the artifact in the plan. For an existing OCI pipeline that supplies a software bill of materials (SBOM) and provenance, check both against that image digest and confirm the build used the recorded dependency inputs.

1. Keep the old route serving during staging. For a two-host stateful example, the placement declaration keeps `orders-v1` on `host-a` with `orders-a` and stages `orders-v2` on `host-b` with recovered volume `orders-b`. The ingress declaration keeps `orders.example.invalid` on `orders-v1` and names `orders-v2` as the candidate. Verify the supplied placement, mount, listener and DNS evidence for those exact identities.
2. Run the candidate readiness and representative application checks against the staged target. Compare the candidate recovery point with the required point. If the service accepts writes, plan write fencing and final synchronization before transferring write authority. A working listener alone leaves the handover on hold.
3. Switch ingress only after the probes pass and an authorized transition can preserve state. Observe the live route and application response after the switch. Keep the old deployment available for the agreed rollback window. Record how to return traffic and account for writes made after promotion. Hold completion for a wrong volume host, failed readiness or missing rollback evidence. Record the first failed check and retain the last verified route when safe.

For Kubernetes manifests, check that the workload kind fits its state and lifecycle. Use a startup probe for initialization, a readiness probe for accepting traffic and a liveness probe for failures that require restart. Review measured resource requests and limits, replica count and any disruption budget together against the allowed loss of capacity. Check that services without API duties disable service-account token mounting. For API consumers, review the service account and the narrow namespace permissions it needs.

## Backup restore rehearsal

Before touching data, record the full backup and the ordered increments or log ranges needed to reach the chosen point. Record the project recovery-point and recovery-time objectives and how they will be measured. Verify the destination against the authorized disposable target and verify isolation from production clients and primary data. Stop on a target mismatch, a broken backup chain or insufficient space. Stage the restore using the project's native recovery tooling.

After replay, check the recovered point and elapsed time against the objectives. Run storage integrity checks and an application-level probe against the restored data. Record the backup and destination identities, timings, observed invariants and disposal in the recovery receipt. Hand the receipt and unresolved impediments to the recovery owner. A valid checksum or a backup job exit does not establish recoverability.

This Node.js 24 example uses a closed SQLite full backup with open order 101 and a trusted synthetic SQL increment adding open order 102 and cancelled order 103. The caller records the canonical path of a dedicated empty directory before rehearsal and measures through the application read. Dispose of the directory after collecting the receipt, including on failure. Use the native project backup format and application probe for actual system evidence.

```javascript
import assert from 'node:assert/strict';
import { constants, copyFileSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function restoreFixture({ full, increment, target, approvedTarget }) {
  assert.equal(realpathSync(target), approvedTarget, 'unexpected restore target');
  const changes = readFileSync(increment, 'utf8');
  const restored = join(approvedTarget, 'restored.sqlite');
  copyFileSync(full, restored, constants.COPYFILE_EXCL);

  using db = new DatabaseSync(restored);
  db.exec(changes);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  const { recoveredThrough } = db.prepare('SELECT max(id) AS recoveredThrough FROM orders').get();
  assert.equal(recoveredThrough, 103, 'unexpected recovery point');
  const openOrders = db.prepare('SELECT id FROM orders WHERE status = ? ORDER BY id')
    .all('open').map(({ id }) => id);
  assert.deepEqual(openOrders, [101, 102], 'unexpected open orders');
  return { recoveredThrough, openOrders };
}
```

## Readiness and service evidence

For proposed automation, list the status, risk, session and work queue signals the operator needs. Identify each local source, its observation time and the operator readout. Mark missing, stale and unobserved signals explicitly and hold progression when a required signal cannot be verified. Pass the observations to the automation owner for assessment.

For an authorized long-running service, record the permission scope, stop or pause owner, and queue and spend observations. The pause evidence should show that work stops being dequeued and that in-flight work is drained or checkpointed. Before resuming, reconcile the checkpoint, backlog and spend against the operator's limits. Follow [loop controls](loops.md#long-running-loops) when the task runs a recurring agent loop.

For freshness-sensitive services, correlate the source timestamp, queue delay, cache age and delivery timestamp for requests within the same measurement window. Compare the stated freshness and latency objectives using representative percentiles during ordinary and degraded conditions. Mark stale telemetry and missing stages as evidence gaps under the [performance guide](performance.md).

When a local notification path is already enabled, normalize incoming records to a stable event identity, then deduplicate before applying severity, ownership, quiet hours and digest policy. Check in the available readout that repeated events collapse and distinct affected services remain visible. Follow the existing [private evidence retention](../../guides/context-output.md#what-gets-retained) rules.
