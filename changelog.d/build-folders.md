---
section: Added
---
- Retiring a merged worktree now also deletes the build folder an agent made for it outside the worktree. `scripts/build-folders.mjs` deletes only the very folder that a command of that worktree is recorded to have made, once the branch is merged, when nothing else is seen to use it and it holds build output only; it lists every other folder with the reason, and without `--delete` it only lists.
