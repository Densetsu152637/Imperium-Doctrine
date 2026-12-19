# Subagent stalls and recovery

Role: shared. Lane: core. Load when: a dispatched agent's inputs, authority or progress are insufficient (missing inputs, limits, repeated failure), and when root handles a stalled or failed leaf (replacement, ownership transfer).

## Stalls and recovery

- A child reports missing inputs, authority/ownership conflicts, inaccessible tools, or repeated failure without new evidence, with cause, decisive evidence and next action. At a process or iteration limit, stop at the checkpoint and report; only root continues or redirects (budgets in skill `doctrine:dispatch`).
- Retry transient failures; change approach for deterministic ones. Allow at most two recovery retries after a failed milestone unless the brief sets another number; rescoping or iteration allowances do not reset the count.
- At the limit or on missing authority, root repairs scope/context/tools, then replaces the child (never a feature's implementer for context size or compaction alone, except the small-fix case in root's fix routing) with a fresh brief carrying the failed attempt's findings and other known facts, or escalates (capability in skill `doctrine:dispatch`); ask the user only for what root cannot supply.
- Transfer ownership only after preserving results, stopping the old writer and verifying writes ceased; block only affected dependencies and route reusable lessons.
