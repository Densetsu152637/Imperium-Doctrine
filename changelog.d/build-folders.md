---
section: Added
---
- Retiring a merged worktree now also deletes the Cargo build folder an agent made for it outside the worktree. `scripts/build-folders.mjs` deletes a folder only inside the configured build root, with Cargo's own `CACHEDIR.TAG` and nothing but files Cargo writes, recorded as made by a command of exactly this one worktree built from its sources and written to at no other time, once its branch is merged, and when no other worktree, command or process names it and nothing in it changed until it was moved aside; it lists every other folder with the reason, and without `--delete` it only lists.
