# Changelog 0.15.0 to 0.16.0

### 0.16.0 (unreleased)

- DCT-SKILLIMPORT/6, debugging and stuck triggers. [Recovery stalls](skills/recovery/stalls.md#stuck-triggers) now list the signs that an agent is stuck: repeated reruns or edits with no new hypothesis, hangs, reproduction divergence, logs that never fire, and missing dependencies. Each leads to escalation or a replan, not one more fix. [Debugging](skills/debugging/SKILL.md#hard-bugs) adds hard-bug notes that link to them.
- DCT-RULE/shared-target, a leaf never cleans a shared build target. [CI and shared hardware](skills/ci-and-hardware/SKILL.md#build-output) now says a leaf never runs `cargo clean` or deletes the contents of a build directory shared across worktrees, because every session sharing it then pays a cold rebuild (one run deleted 56 GiB). A stale-artifact problem gets a scratch target directory or a touched crate source instead, and the leaf reports which. The disk guard now clears only the leaf's own output and stops when the only big output is shared.
