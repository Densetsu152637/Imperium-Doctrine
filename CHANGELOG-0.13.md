# Changelog 0.13

### Unreleased

- DCT-ORIGWF/4, [capture-rule](workflows/capture-rule.js) workflow: an owner rule (verbatim) is located in its owner file, classified, edited through `implement-node` with a guard that no rule is removed or weakened unless `replaces` names it, given the next free version slot, and returned with its memory line as text. A contradicting existing rule blocks the edit until `replaces` names it. The script never writes memory, pushes or merges; root does. Pointer added in [recovery](skills/recovery/SKILL.md#persistent-memory).
