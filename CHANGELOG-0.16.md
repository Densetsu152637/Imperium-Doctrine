# Changelog 0.15.0 to 0.16.0

### 0.16.0 (unreleased)

- DCT-RULE/shared-target, a leaf never cleans a shared build target. [CI and shared hardware](skills/ci-and-hardware/SKILL.md#build-output) now says a leaf never runs `cargo clean` or deletes the contents of a build directory shared across worktrees, because every session sharing it then pays a cold rebuild (one run deleted 56 GiB). A stale-artifact problem gets a scratch target directory or a touched crate source instead, and the leaf reports which. The disk guard now clears only the leaf's own output and stops when the only big output is shared.

- DCT-SKILLIMPORT/2, a process ownership pattern guide. [Process ownership](skills/coding/patterns/rust-processes.md) covers who waits for and who terminates a child, argument and environment hygiene, draining both output streams, closing stdin, and checking exit status separately from spawn failure. It also says a broken parent chain yields Unknown, never User, and prefers positive membership such as job objects or cgroups over guessing from parent IDs. The [coding skill](skills/coding/SKILL.md) and the pattern guide index link it.
