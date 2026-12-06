# Subagent stalls and recovery

Role: shared. Load when: a dispatched agent's inputs, authority or progress are insufficient (missing inputs, limits, repeated failure), and when root handles a stalled or failed leaf (replacement, ownership transfer).

## Stalls and recovery

- A child reports missing inputs, authority/ownership conflicts, inaccessible tools, or repeated failure without new evidence, with cause, decisive evidence and next action. At a process or iteration limit, stop at the checkpoint and report; only root continues or redirects ([budgets](${CLAUDE_PLUGIN_ROOT}/skills/dispatch/budgets.md)).
- Retry transient failures; change approach for deterministic ones. Allow at most two recovery retries after a failed milestone unless the brief sets another number; rescoping or iteration allowances do not reset the count.
- At the limit or on missing authority, root repairs scope/context/tools, then replaces the child with a fresh brief carrying the failed attempt's findings and other [known facts](${CLAUDE_PLUGIN_ROOT}/skills/dispatch/SKILL.md#context-handoff), or escalates ([capability](${CLAUDE_PLUGIN_ROOT}/skills/dispatch/model-and-effort.md#model-and-effort-selection)); ask the user only for what root cannot supply.
- Transfer ownership only after preserving results, stopping the old writer and verifying writes ceased; block only affected dependencies and route [reusable lessons](${CLAUDE_PLUGIN_ROOT}/learning/README.md#maintaining-lessons).
