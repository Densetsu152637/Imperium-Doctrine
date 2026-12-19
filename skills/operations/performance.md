# Performance work

Role: shared. Lane: core. Load when: improving speed, memory or throughput, or claiming a performance gain.

Apply the [operations shared rules](${CLAUDE_PLUGIN_ROOT}/skills/operations/SKILL.md#shared-rules).

1. Fix the metric (latency percentile, throughput, peak memory, startup time) and a representative workload before changing code.
2. Measure a repeated baseline (at least five runs, or the tool's statistical runner) and report the spread as the noise level.
3. Profile before forming a hypothesis; name the hot path from the profile, not from intuition.
4. Change one thing per measurement and re-run the same workload under [shared hardware tests](${CLAUDE_PLUGIN_ROOT}/skills/ci-and-hardware/SKILL.md#shared-hardware-tests), so other load does not skew the numbers.
5. Accept a change only when its delta exceeds the noise level and the tests are unchanged and green. Revert changes that do not.
6. Report the metric, workload, environment, baseline, result and noise for each accepted change.
