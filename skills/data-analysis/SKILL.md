---
name: data-analysis
description: "Use when a task involves datasets, statistical claims, numerical analysis or ML experiments: reproducibility, uncertainty, independent checks."
---

# Agent Instructions: Data Analysis Workflow

Role: shared. Lane: core. Load when: the task involves datasets, statistical claims or numerical analysis.

## Scope and inputs

Use this workflow for quantitative analysis, dataset transformations, statistical interpretation, or numerical conclusions, including plans to assess a statistical claim when its dataset is missing. It owns analytical methods; use relevant spreadsheet, database, plotting, or other artifact skills for implementation and presentation.

Load [research](../research/SKILL.md) when external source assessment or qualifying research interpretation is also required; its exception applies only to assignments meeting its eligibility. Assigned analysts use the [analyst profile](../../profiles/AGENTS.analyst.md).

- Define the question, intended decision, population, observation unit, metrics, and denominators before selecting methods; distinguish exploratory analysis from a prespecified test.
- Preserve source data; write transformations and outputs only to assigned paths/resources. Handle sensitive data under [environment configuration](../environment-configuration/SKILL.md#secret-handling).
- Record material data-quality issues (missingness, duplicates, coverage, selection bias, inconsistent units) before drawing conclusions.

## Analysis

1. Build a reproducible transformation path from inputs to results. Record filters, exclusions, imputations, join cardinality, aggregation level, and manual changes. Never silently treat missing values as zero or discard inconvenient observations.
2. Report effect sizes, denominators, units, and uncertainty. Label assumptions needed for causal interpretation.
3. For predictive work, choose evaluation splits appropriate to time, entities, and deployment; keep preprocessing and tuning from leaking evaluation information; compare against a meaningful baseline. For training or fine-tuning runs, also load [ML experiments](ml-experiments.md).
4. Check sensitivity to consequential choices and account for multiple comparisons. Label post-hoc findings exploratory; do not select only favorable analyses.


### Metric reconciliation

1. Freeze the subject, observation unit, time zone, window, inclusion rules, denominator and definition owner. Compare source revisions, coverage and missingness. If cohorts differ, recompute both from the same eligible population or keep the comparison open.
2. Bridge each raw total to the common definition. Give every adjustment a direction, count and evidence locator, such as the excluded keys in an audited join. Verify the bridge against a count independent of the original aggregation.
3. Set a residual tolerance in the metric's units before inspecting the gap. Report raw counts, explained adjustments, unexplained balance and uncertainty. Send residuals beyond tolerance to the definition owner with the next source check.

Synthetic example. The unit is an order eligible on June 1 UTC. Report A counts duplicate events, and the event-to-order join identifies four extra rows. Both full reports have two unresolved outcomes among 120 eligible orders.

| Report | Eligible orders | Completion rows | Duplicate rows | Unresolved outcomes |
| --- | ---: | ---: | ---: | ---: |
| A | 120 | 100 | 4 | 2 |
| B | 120 | 95 | 0 | 2 |
| Export only | 100 | 95 | 0 | 0 |

A has 96 confirmed completions (80%). If both missing outcomes are completions, the rate reaches 98/120 (81.7%). B has 95 confirmed completions. The remaining 1 completion exceeds the 0.5-completion tolerance. Ask the order-metric owner to check the unmatched completion key. The export-only rate stays unverified as a comparison because its 100-order cohort omits 20 eligible orders.

### Benchmark variants

For performance claims, use the existing [performance procedure](../operations/performance.md#performance-work) for page, API and build workloads. For another quantitative objective, choose its unit, representative workload and minimum useful change up front. Keep revision, flags, data, environment and behavioral checks comparable. Record every attempted variant, the single change it tests, its measurements and eligibility against the same criteria. Verify the leading eligible result in a repeat of the original workload before reporting a winner.

Synthetic API case. Five p95 measurements in milliseconds use the same request replay and environment. Eligibility requires passing output checks and a median gain greater than the baseline spread.

| Revision | p95 samples (ms) | Output checks | Decision |
| --- | --- | --- | --- |
| a0 baseline | 100, 102, 101, 99, 100 | pass | reference |
| a1 skip a join | 76, 75, 77, 76, 78 | fail | reject: changed output |
| a2 reuse a client | 98, 99, 97, 98, 99 | pass | reject: within noise |
| a3 add an index | 90, 91, 90, 89, 90 | pass | confirm |

The baseline median is 100 ms and its spread is 3 ms. A repeat of a3 at 89, 90, 91, 90 and 90 ms with matching output again gives 90 ms. A0 and a3 are the pair for this comparison. A report on fresh data, different hardware or different request mix needs its own baseline.

### Pipeline throughput

Use the [ETL guidance](../coding/performance.md#data-processing-and-etl) for tuning. Compare the same input snapshot and watermark. Record wall time and counts at extraction, load and transform separately. Reconcile counts at each handoff, identify rejected or deduplicated rows by key, and check the earliest and latest processed timestamps. Report freshness lag from the time the output is needed to the newest represented source timestamp.

Synthetic serial batch. Source window is 09:00 through 10:00 UTC inclusive. The cutoff is 10:05 UTC and the transform removes two verified duplicates.

| Run | Extract (s) | Load (s) | Transform (s) | Extracted | Loaded | Output | Last source time (UTC) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Before | 6 | 8 | 4 | 1000 | 1000 | 998 | 10:00 |
| Batched load | 6 | 4 | 4 | 1000 | 1000 | 998 | 10:00 |
| Dropped row | 6 | 3 | 4 | 1000 | 999 | 997 | 09:59 |

The valid batch takes 14 s versus 18 s with the checked 09:00 and 10:00 UTC timestamp bounds intact and 5 minutes of remaining lag. Reject the dropped-row result. Its count is short before deduplication and its lag grows to 6 minutes. Trace the missing key at the load handoff before comparing throughput.

### Billing reconciliation

Work from supplied, authorized records. Match each charge by timestamp to the effective product rule and code revision that computed it. Record rule inputs, currency, rounding, credits and rule output at the same scope as the ledger entry. Group unexplained differences by checked rule and revision. A repeat warrants investigation across that cohort. Reserve wider claims for records that establish the affected interval and coverage. Record unresolved entries and hand them to the billing owner for source verification.

Synthetic usage ledger in cents. Rule r7 prices each eligible unit at 200 cents with no credit or rounding in this example.

| Charge time (UTC) | Effective revision | Eligible units | Charged (cents) |
| --- | --- | ---: | ---: |
| 2026-06-01T10:00Z | r7 | 10 | 2300 |
| 2026-07-01T10:00Z | r7 | 10 | 2300 |
| 2026-08-01T10:00Z | missing | 10 | 2300 |

The two r7 rows are each 300 cents above the checked rule. The difference recurs in the supplied records. The first two rows justify checking r7 coverage, and the third charge remains unverified until its effective revision is available. Record findings without changing charges or accounts.

### Demand under stock constraints

Build a worksheet per item and period with observed sales, stock availability, a comparable in-stock baseline and a separately estimated event effect. Check missing dates, changes in assortment or event timing, and inventory coverage. Flag constrained periods before fitting the baseline. If availability is missing or no comparable in-stock days exist, report the gap and withhold a point estimate. Carry assumptions and uncertainty into the forecast and distinguish projected demand from stock available to serve it.

Synthetic worksheet for one item, matched day of week.

| Period | Event | Availability | Sales (units) |
| --- | --- | --- | ---: |
| Regular | none | in stock | 10 |
| Comparable event | promotion | in stock | 14 |
| Constrained event | promotion | stockout | 6 |

The worksheet gives a baseline of 10 and a provisional event increment of 4, or 14 units for a comparable event day. The stockout observation of 6 units is a lower bound on demand for that day. One example per condition cannot establish forecast accuracy. Ask the inventory owner for stock history and comparable dates before narrowing the estimate or making a stock commitment.

### Review supplied model evidence

1. Check the declared code, dataset, split and artifact revisions together. Verify that each feature uses values available at prediction time, including the join timestamp and any later label backfill. A post-prediction feature or evaluation rows used in tuning invalidates the comparison.
2. Compare the candidate and heuristic on the same held-out records. Compute error costs in a declared unit and review error by slice with denominators and outcome coverage. Give pending labels an explicit status and measure outcomes after their documented delay. Keep a gate open when coverage is too thin to judge it.
3. Record the input schema, deadline and fallback with the service owner. In a rollout proposal, specify the owner, feature flag, acceptance and rollback thresholds, the monitored slice and the delayed-outcome checkpoint. Withhold promotion if a gate fails or evidence is missing.
4. For a supplied PyTorch artifact, record framework version, checkpoint and preprocessing revisions, seed, device, dtype and input shape. Check batch and feature dimensions against the service input contract. A parity claim needs paired outputs from the evaluation and serving paths on the same examples under a declared tolerance, including device and runtime differences. Repeatability evidence stays scoped to the tested configuration.

Synthetic offline review of the same 100 labeled tickets. A missed priority costs five work units and a false escalation costs one. The maximum acceptable misses among the 10 priority tickets in the first-day slice is 20%.

| Policy | Missed priorities | False escalations | First-day slice misses |
| --- | ---: | ---: | --- |
| Candidate | 4 | 6 | 3/10 |
| Heuristic | 6 | 4 | 2/10 |

The candidate costs 26 units versus 34. Its 30% exceeds the 20% slice limit, so retain the heuristic. The service owner records a timeout or invalid input fallback to the heuristic. A future flagged review can use 20% as both the promotion ceiling and rollback trigger when exceeded on covered first-day outcomes. A recorded float32 CPU tensor of shape `[16, 8]` matches the stated batch and feature contract. CPU logs alone leave GPU repeatability and serving parity unverified. For a prediction at 10:00 UTC, a feature recorded at 09:59 UTC can pass the timing check, while using a label recorded at 10:01 UTC as an input feature invalidates that row's evaluation. Request matched logs and mature slice outcomes from the owner.

## Deliver and validate

- Check decisive computations independently where practical (join/count invariants, reconciliation to source totals, small known cases or an alternative calculation).
- Validate the delivered tables, formulas, charts, and conclusions under [shared validation](../../guides/validation.md#shared-validation-rules). Load [vision](../media-analysis/vision.md) for rendered visual acceptance; appearance alone cannot establish numerical correctness.
- Deliver the answer, reproducible calculation paths, dataset revisions, consequential transformations, uncertainty, and material quality/access limitations. Charts must expose labels, scales, and units; conclusions must trace to their calculations.
- Distinguish confirmed results from assumptions and analyses left unrun. Set a bounded checkpoint under [shared execution defaults](../../AGENTS.md#execution-defaults), or root scheduling (skill `doctrine:dispatch`) for delegated work; stop when more analysis cannot change the decision.
