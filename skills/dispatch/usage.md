# Usage accounting

Role: root. Lane: core. Load when: metrics, aggregation, usage exports or numeric budgets are requested, for the timing and token report on substantial tasks, at the close of a substantial task (cost review), or when a usage reading shows a binding weekly window at 95% or more (end-of-week cleanup).

- Use actual exposed telemetry; state scope (prompt, goal, session or leaf), source and checkpoint. Never label goal usage as session usage.
- Include tool/wait time without summing concurrent durations. Aggregate each leaf's record once; do not add cumulative snapshots or recount cached/reasoning tokens.
- Quotas, context capacity, word counts and estimates are not token usage. If telemetry is absent, say so once. Only the root reports overall totals; children give local metrics only when requested.

## Root timing and token report

For substantial tasks or an explicit accounting request, report readily available measured elapsed time/token/subagent usage with scope. Routine responses need no metrics footer. Apply the rules above when collecting/aggregating metrics or enforcing a numeric budget. Use [private usage export](#private-usage-export) for a requested artifact and [budget reconciliation](#reconcile-application-budget-events) for supplied application records.

### Private usage export

On an explicit export request, use only observations already authorized for this task. State the reporting scope, cutoff, source and units before selecting rows. Apply date, session or observed-model filters only when the source provides those dimensions with the requested granularity. A session total with several models cannot answer a model-specific filter unless the source provides the breakdown. If a filter cannot be applied, report the unsupported dimension. Keep unknown fields explicit in an unfiltered report.

For cumulative records, keep the latest snapshot at or before the cutoff for each source and scope. Treat repeated copies at the same checkpoint as one record. If sources overlap or observations at the same checkpoint disagree, resolve the overlap or report it separately before aggregating. A snapshot's date is its checkpoint. Use comparable boundary snapshots or recorded deltas to report usage during a period.

Preview a local table with session, scope, source, checkpoint, observed model, quantities and units. Include measured spend only if supplied for the same scope. If the user requests CSV, use those columns and encode untrusted text as data, including quoting delimiters and newlines and neutralizing spreadsheet formulas. For a rendered summary, label sources and units and include the reporting cutoff. Check the rendered copy for session and project identifiers, paths and details that reveal private work. Remove or replace identifiers as needed, keep the artifact private and stop before any external handoff without separate authorization.

#### Export example

These cumulative records are supplied by the same authorized source. The requested cutoff is 10:45 UTC.

| Receipt | Session | Observed model | Checkpoint (UTC) | Cumulative tokens |
| --- | --- | --- | --- | --- |
| Earlier | A | sample-a | 10:00 | 600 |
| Later | A | sample-a | 10:30 | 900 |
| Replayed | A | sample-a | 10:30 | 900 |
| Unlabeled | B | unknown | 10:35 | 200 |

A session A export has one row for A at 10:30 with 900 tokens. For session B the model filter is unavailable. For both rows, measured spend is unknown. Replace session labels with aliases before handing off a copy that does not need the originals.

#### Derived snapshots

When an existing authorized usage reader already uses a local derived snapshot, record the source identity and processed boundary at a complete record, with enough integrity evidence to verify the processed prefix. Resume only with the same source identity, sufficient length and unchanged processed prefix. An append beyond the verified boundary can be read from that boundary. Treat replacement, truncation or unverifiable prefix as a reason to invalidate the snapshot. Rebuild from the authorized source without blending prior totals, then record the new boundary. If rebuilding exceeds the authorized scope, mark the derived result unavailable. A pathname or timestamp alone cannot establish continuity.

For example, a snapshot through byte 240 may resume at byte 240 when an authorized 310-byte source retains its identity and the first 240 bytes. A 180-byte source is truncated. A different source at the same path with 310 bytes is a replacement. In either case, discard the snapshot and rebuild only within the authorized scope.

### Reconcile application budget events

Use this procedure for an application that already has an approved paid request path under [budgets and scheduling](budgets.md). Work from supplied records. Trace the original trigger and requested route to queue admission, reservation and each dispatched attempt. Check the actual model against the approved route or fallback. For each event retain the request ID, attempt ID, authoritative billing identity when supplied, checkpoint, observed units and any reservation disposition. Reservations reduce available headroom according to the existing budget rules. Reconcile release or settlement separately from consumption.

Count each confirmed usage or charge once by source and stable billing identity. A retry with a distinct confirmed charge consumes budget again. A duplicate delivery of the same billing record counts once. For ambiguous identities, conflicting values or usage without a trustworthy attribution, show the observations as unresolved without inserting them into the attributed subtotal. Keep pending reservations and unsettled attempts visible so the subtotal cannot imply extra headroom.

For an unexpected charge, check for repeated triggers, missing admissions, mismatched or orphaned reservations, duplicate dispatches and separately recorded side effects. Map every billed record back to an approved attempt before closing the discrepancy. Document the unresolved evidence and refer it to the owner of the relevant record. Do not replay requests or change billing or reservations during reconciliation.

Report measured token counts by model and unit. Preserve the source's cache semantics and count inclusive cached input once. With a matching supplied rate for the model, unit, checkpoint and currency, compute the estimate from disjoint chargeable quantities. Report the estimate separately from billed spend. If a required rate or quantity is missing, keep known token counts visible and mark the corresponding amount unknown. Keep unattributed quantities in a separate subtotal when their units are comparable.

#### Budget incident example

An approved request A and one approved retry used sample-a. The supplied rate is USD 2 per million ordinary input tokens, USD 0.50 per million cached input tokens and USD 4 per million output tokens. Cached input is included in total input. The same authorized source supplied these four records without billed amounts.

| Receipt | Request | Attempt | Billing ID | Observed model | Total input | Cached input | Output |
| --- | --- | --- | --- | --- | --- | --- | --- |
| First | A | 1 | bill-1 | sample-a | 1,000 | 200 | 200 |
| Retry | A | 2 | bill-2 | sample-a | 500 | 100 | 100 |
| Replayed | A | 2 | bill-2 | sample-a | 500 | 100 | 100 |
| Unmatched | unknown | unknown | bill-3 | unknown | 400 | unknown | unknown |

Request A used 1,500 input tokens including 300 cached, and 300 output tokens, with USD 0.00375 estimated. The 400 input tokens remain unattributed, with price and other dimensions unknown. Across the records, measured spend is unknown. With evidence of admission or reservation missing for the retry, leave the discrepancy open even when the arithmetic balances.

## Close-time cost review

At the close of a substantial task, review cost only from what host telemetry exposes: window percentage deltas between readings, leaf counts by tier, and tokens where a leaf result returns them. Per-leaf cost is not exposed; do not estimate it.

- Flag leaves dispatched at a tier above their work shape ([tier selection](model-and-effort.md#tier-selection)) and critic rounds that returned no findings.
- A pattern seen across tasks becomes a lesson candidate under [learning](../../learning/README.md#capturing-candidates); a single occurrence goes in the timing and token report only.

## End-of-week cleanup

Run `node scripts/week-survey.mjs --repo <checkout> --memory-index <MEMORY.md> --process-record <file>` first (options in `scripts/week-survey/README.md`): it reports steps 3, 4 and 5's inputs read-only, and deletes, pushes and stops nothing. A section given no flag reads `not-given`, so pass all three. Do the steps by hand only when it cannot run.

Root reads usage telemetry using the host entry’s controls when it checks [parallel work admission](pool.md) and at each checkpoint update. When a reading shows a binding weekly window at 95% or more but below 100%, do this once per weekly period. A binding weekly window is the all-models weekly window, or the per-model weekly window of root's own model; a per-model window of a model only leaves use just removes that model from dispatch (choose another tier under [model and effort selection](model-and-effort.md#model-and-effort-selection)) (record the window's `resetsAt` in the checkpoint so a later reading in the same period does not repeat it); never for the 5-hour window, and not at 100% (the session then runs on usage credits or is stopped):

1. Tell the user once: weekly usage is at N%, resetting at <time>, so the session is pruning itself before the limit stops it.
2. Finish or checkpoint the current step instead of starting new work. Spawn no new leaves except the review-gate critic (`doctrine:review-gates`) for work about to be published; let running leaves finish and accept or record their results.
3. Commit finished work. Push only work whose review gates have passed, under `doctrine:git-publication`; keep the rest committed locally and list it as unreviewed in the handoff. Then reconcile worktrees under `doctrine:worktrees` (Safe cleanup).
4. Stop the processes root and its leaves started ([process cleanup](../../AGENTS.md#process-cleanup)); close out finished tasks and remove scratch files that are not handoff evidence.
5. Prune the persistent memory under [persistent memory](../recovery/SKILL.md#persistent-memory) (skill `doctrine:recovery`), so the next period starts from current entries. Run `workflow memory-prune` for the per-entry check at period start or at 50 entries, not at the 95% point; when it has not run, do this step by hand.
6. Update the checkpoint as a handoff: state, open items and the exact next step, so the work resumes after the weekly reset.
7. Then stop, unless the user asks to continue; their instruction overrides this section.
