---
section: Added
---
- Retiring a merged worktree now also deletes the build folder an agent made for it outside the worktree. `scripts/build-folders.mjs` deletes only a folder recorded as made by that worktree whose branch is merged now, and that nothing else uses or shares; it lists every other folder with the reason, and without `--delete` it only lists.
