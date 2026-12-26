# Performance work

Role: shared. Lane: core. Load when: improving speed, memory or throughput, or claiming a performance gain.

Apply the [operations shared rules](SKILL.md#shared-rules). This guide owns the measurement procedure; [coding performance](../coding/performance.md) owns what to look for in code (general wins, per-workload patterns, review findings).

1. Fix the metric (latency percentile, throughput, peak memory, startup time) and a representative workload before changing code.
2. Measure a repeated baseline (at least five runs, or the tool's statistical runner) and report the spread as the noise level.
3. Profile before forming a hypothesis; name the hot path from the profile, not from intuition.
4. Change one thing per measurement and re-run the same workload under [shared hardware tests](../ci-and-hardware/SKILL.md#shared-hardware-tests), so other load does not skew the numbers.
5. Accept a change only when its delta exceeds the noise level and the tests are unchanged and green. Revert changes that do not.
6. Report the metric, workload, environment, baseline, result and noise for each accepted change.

## Compare recorded runs

Save a machine-readable record beside the experiment results. Record the exact source revision and date, input fixture revision or digest, entry point and flags, build mode, tool versions, environment and relevant load limits. Define the metric, unit, direction and observation boundaries. Describe which phases and inputs the run covers. Keep the raw observations and record unsuccessful attempts with their reason so a failed run cannot silently become a fast sample.

1. Define each group by its reset and warmup protocol. For a cold build, reset the specified build outputs and cache before every sample. State which other layers, such as the operating-system page cache, stay in their normal state. For a warm build, establish the same warm state before every sample. Keep warmup timings outside the samples. Restart the same setup for the candidate.
2. Pair cold with cold and warm with warm. Compare workload identity, input, command, flags, metric and boundaries, environment and load limits, reset, warmup and repeat protocol. The measured revision may differ. If another required field is missing or incompatible, mark the pair incomparable, name the field and collect the matching group. Preserve each record as evidence for its own conditions.
3. For each comparable group, report the median, min–max and sample count, with baseline and candidate revisions. For a simple repeated run, use the larger observed range as the noise level. Apply the acceptance rule above and keep any required correctness checks scoped to the measured revision.

This synthetic record covers a full build of one fixed static-site fixture. The command, revisions and observations are example data.

```json
{
  "evidence": "synthetic",
  "workload": {
    "input": "site-600-pages/v1",
    "command": "site-build fixture --offline --release",
    "coverage": "full build, local inputs only"
  },
  "metric": {
    "name": "elapsed time",
    "unit": "ms",
    "direction": "lower",
    "boundary": "process launch to successful exit"
  },
  "environment": {
    "runner": "Linux x64, 2 dedicated vCPUs, 4 GiB RAM",
    "toolchain": "builder 2.4, runtime 22",
    "load": "no concurrent builds, normal OS page cache"
  },
  "groups": {
    "cold": { "reset": "empty output and build cache per sample", "warmups": 0, "repeats": 5 },
    "warm": { "reset": "empty output and build cache, then retain warmup output and cache", "warmups": 1, "repeats": 5 }
  },
  "runs": [
    { "revision": "example-a", "date": "2030-02-01", "cold": [802, 810, 806, 808, 804], "warm": [118, 122, 120, 119, 121] },
    { "revision": "example-b", "date": "2030-02-08", "cold": [774, 778, 776, 772, 780], "warm": [117, 121, 119, 118, 120] }
  ]
}
```

A week later, the cold median drops from 806 to 776 ms, a 30 ms delta against 8 ms of noise. It clears the timing threshold. The warm median drops from 120 to 119 ms, within the 4 ms range. Comparing candidate warm (119 ms) with baseline cold (806 ms) is incomparable even though the apparent improvement is larger. Recover by collecting the matching cold or warm group.

## Profiling

- Choose the profiler for the question: a sampling profiler (low overhead, finds the hot path in an unmodified run) first; an instrumenting profiler or tracing only to attribute time inside a function the sample already named, because it distorts timing.
- Profile a release-like build with symbols, on the representative workload from step 1, not a toy input.
- Read a flame graph (or the profiler's top-down view) for the widest frames, and read the allocation profile for memory and garbage-collection cost; check wall time against CPU time to tell waiting (I/O, locks) from computing.
- Re-profile after each accepted change: the hot path moves, and a gain that vanishes in the profile was noise.
- Compare before and after under the same workload, build flags and hardware state; report the profile evidence with the delta.
