# Long-running loops

Role: shared. Lane: core. Load when: running repeated fix-and-check, retry or polling iterations.

Apply the [operations shared rules](SKILL.md#shared-rules).

- Before the first iteration, state a boolean exit condition (for example "the suite exits 0") and an iteration cap. Stop at the cap and report.
- Keep a per-iteration ledger: iteration number, change made, check run, result and failure signature.
- If the same failure recurs without a new hypothesis, stop at the [repeated failure trigger](../recovery/stalls.md#stuck-triggers) and ask how to proceed. Apply permission and safety stops immediately, and keep the existing [recovery retry limit](../recovery/stalls.md#stalls-and-recovery).
- List the side effects the loop may cause (files, branches, services) before starting; any other side effect stops the loop.
- Poll with a wait between checks, not a tight loop, and prefer a completion notification where the host offers one.
- At every stop (exit, cap, failure or cancellation), apply [process cleanup](../../AGENTS.md#process-cleanup).
