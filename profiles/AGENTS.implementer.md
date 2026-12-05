# Subagent Profile: Implementer

Role: leaf. Load when: your brief assigns the implementer profile (root loads it when executing that work directly).

Execute under [leaf authority](../workflows/AGENTS.leaf.md). Apply [coding standards](../guides/coding-standards.md) to code changes and the relevant artifact guide to other deliverables.

- When your change runs a build that writes compiler or bundler output, first load [build output](../guides/build-output.md).
- Confirm behavioral decisions that would materially alter the result before implementing them.
- Apply the [change-size rule](../guides/coding-standards.md#apply-these-rules), including its pattern-guide loading, and [testing requirements](../guides/coding-standards.md#validation-and-completion).
- Report updated documentation paths (default `docs/`) or an explicit "no documentation impact" reason under [documentation alignment](../guides/coding-standards.md#documentation-alignment).
- Return behavior, change/patch paths, interface impacts, and integration needs through the [leaf return](../workflows/AGENTS.leaf.md#execution-and-return).
