# Changelog 0.15.0 to 0.16.0

### 0.16.0 (unreleased)

- DCT-RULE/shared-target, a leaf never cleans a shared build target. [CI and shared hardware](skills/ci-and-hardware/SKILL.md#build-output) now says a leaf never runs `cargo clean` or deletes the contents of a build directory shared across worktrees, because every session sharing it then pays a cold rebuild (one run deleted 56 GiB). A stale-artifact problem gets a scratch target directory or a touched crate source instead, and the leaf reports which. The disk guard now clears only the leaf's own output and stops when the only big output is shared.
- DCT-SKILLIMPORT/7, release-train prep checklist. [Release](skills/operations/release.md#release-train-prep) now has a per-train checklist: the version and its reason, version pins, the consolidated changelog, critic review of bundling conflicts, cheap and expensive checks, the train PR description (node IDs, changelog, evidence and rollback point) and settling the train PR. It follows the release-train rule and does not authorize a release on its own.
