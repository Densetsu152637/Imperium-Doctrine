---
section: Added
---
- DCT-ORIGWF/6, `roadmap-sync` workflow. It reads a plan's node table and the state of each PR cell, moves rows forward from those facts, recounts the table, and commits one edit in the roadmap worktree that a critic checks. It reports dangling dependencies, ready and blocked rows and format drift, and it never pushes, merges or marks a PR ready.
