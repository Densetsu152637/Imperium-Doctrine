# Changelog 0.15.0 to 0.16.0

### 0.16.0 (unreleased)

- DCT-RULE/shared-target, a leaf never cleans a shared build target. [CI and shared hardware](skills/ci-and-hardware/SKILL.md#build-output) now says a leaf never runs `cargo clean` or deletes the contents of a build directory shared across worktrees, because every session sharing it then pays a cold rebuild (one run deleted 56 GiB). A stale-artifact problem gets a scratch target directory or a touched crate source instead, and the leaf reports which. The disk guard now clears only the leaf's own output and stops when the only big output is shared.
- DCT-SKILLIMPORT/4, a concurrency and I/O pattern guide. [Concurrency and I/O](skills/coding/patterns/rust-concurrency-io.md) covers bounded queues, cancellation that still runs cleanup, explicit ordering, fixed-size buffering and byte fidelity, and is listed in the [pattern guides](skills/coding/patterns/README.md).
