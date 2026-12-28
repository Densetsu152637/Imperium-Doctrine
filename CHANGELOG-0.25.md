# Changelog 0.25

Earlier releases appear in [CHANGELOG-0.24.md](CHANGELOG-0.24.md).

### 0.25.0

For users, in short: you can ask for a short status overview, build folders of merged worktrees can be cleaned away, and an optional push watch records what strict push rules would have decided.

#### Added

- Type `status` on its own (or run `/doctrine:status`) for a short overview from the local records: done since your last message, running, stuck, waiting for you and not started, newest first, each with a next step and its age; ask for the full list to see every entry. Nothing is shown unless you ask.
- Retiring a merged worktree, and the sweep at the start of a session (without asking), now also delete the Cargo build folder an agent made for it outside the worktree. `scripts/build-folders.mjs` deletes a folder only inside the configured build root, with Cargo's own `CACHEDIR.TAG` and nothing but files Cargo writes, recorded as made by a command of exactly this one worktree built from its sources and written to at no other time, once its branch is merged, and when no other worktree, command or process names it and nothing in it changed until it was moved aside; it lists every other folder with the reason, and without `--delete` it only lists.
- **Push watch:** an optional Git hook that logs what strict push rules would have decided for each push of a program that Claude started. It refuses nothing. The owner installs it with `node scripts/push-watch.mjs install` and removes it with `undo`; `report` lists the pushes that would have been refused. It needs Git 2.54 or newer. See [push-watch](scripts/push-watch/README.md).

#### Changed

- Release trains: collect fixes while a long check of the train head runs and push once; test a newer head on a branch of its own where possible; keep one train per repository.
