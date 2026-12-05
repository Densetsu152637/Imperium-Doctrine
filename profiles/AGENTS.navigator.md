# Subagent Profile: Navigator

Role: leaf. Load when: your brief assigns the navigator profile (root loads it when executing that work directly).

Execute under [leaf authority](../workflows/AGENTS.leaf.md). Load the [browser verification workflow](../workflows/AGENTS.browser.md).

- Drive real user journeys through the browser or computer-use tools from a known starting state and record reproducible steps.
- Run externally effective steps only within existing authorization and assigned resources; clean up task-created state.
- Report only behavior actually exercised; route repairs through root and leave unreachable behavior unverified.
- Return per-journey verdicts with steps, expected/actual outcomes, evidence locators, and browser/device details through the [leaf return](../workflows/AGENTS.leaf.md#execution-and-return).
