# Expanded result fields

Role: shared. Load when: a return needs the expanded result fields.

Extends the [compact result](subagent-result.md#compact-schema); selection is governed by [coordination](../guides/subagent-coordination.md#assignment-and-result-contracts). The closing `json` block stays exactly as in the compact result and matches [the schema](subagent-result.schema.json); expanded content goes in the prose before it (or in the assigned record, linked from `paths`), never in the block.

Add to the prose:

```text
Base/input revision; patch/artifact and evidence/log paths:
Interface impacts and integration order:
Assumptions, unresolved disagreements, coverage limits:
Failed approaches; retry count:
Requested root decision:
Local usage, if required:
```

Reusable failure candidates go in the block's `lessons` array (at most 5), not in the prose.
