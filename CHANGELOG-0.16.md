# Changelog 0.15.0 to 0.16.0

### 0.16.0 (unreleased)

- DCT-RULE/shared-target, a leaf never cleans a shared build target. [CI and shared hardware](skills/ci-and-hardware/SKILL.md#build-output) now says a leaf never runs `cargo clean` or deletes the contents of a build directory shared across worktrees, because every session sharing it then pays a cold rebuild (one run deleted 56 GiB). A stale-artifact problem gets a scratch target directory or a touched crate source instead, and the leaf reports which. The disk guard now clears only the leaf's own output and stops when the only big output is shared.
- DCT-SKILLIMPORT/5, local-model sizing. [Local models](skills/dispatch/local-models.md#sizing-before-a-load) has a new section on sizing a model before its first load: weights, KV cache for the chosen context and overhead, checked against the memory free at load time. The [model-scout profile](agents/model-scout.md) sizes every candidate the same way and marks a model that does not fit as ineligible. The method is Doctrine's own; no source text was copied.
