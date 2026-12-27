---
section: Changed
---
- The context index, merge train, worktree retirement, fresh-base and publish check now come from the pinned Imperium-Tools 0.5.0 copy. A merging train needs `--require <check>` or `--any-check` and stops on cancelled or timed-out checks; `retire --merged-head` alone keeps the branch; a retire sweep removes only worktrees shown as merged and lists pushed-only ones (the worktree retirement rule now says the same); run the publish check through `scripts/publish-check-doctrine.mjs`; the context index is in `imperium-tools` under the host folder, and scopes in use are copied there from `imperium-doctrine`.
