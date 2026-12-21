# Changelog 0.15.0 to 0.16.0

### 0.16.0 (unreleased)

- DCT-SKILLIMPORT/1, a Rust file-system pattern guide. [Rust file system](skills/coding/patterns/rust-filesystem.md) covers file identity over path spelling, case rules by filesystem (fail closed when unknown), links and junctions, open-then-verify to avoid time-of-check races, and temporary files with atomic replace. It is registered in the [pattern guides](skills/coding/patterns/README.md) and linked from the coding skill.
- DCT-RULE/shared-target, a leaf never cleans a shared build target. [CI and shared hardware](skills/ci-and-hardware/SKILL.md#build-output) now says a leaf never runs `cargo clean` or deletes the contents of a build directory shared across worktrees, because every session sharing it then pays a cold rebuild (one run deleted 56 GiB). A stale-artifact problem gets a scratch target directory or a touched crate source instead, and the leaf reports which. The disk guard now clears only the leaf's own output and stops when the only big output is shared.
