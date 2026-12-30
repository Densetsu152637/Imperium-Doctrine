# Changelog 0.25

Earlier releases appear in [CHANGELOG-0.24.md](CHANGELOG-0.24.md).

### 0.25.2 (unreleased)

#### Added

- DCT-LANG-BLOOD adds a Blood language guide and verifies its examples in hosted Linux Docs CI.
- dependency-updates (#273) Dependabot checks Actions weekly, and a daily workflow proposes verified Imperium-Tools and Ratio release updates in separate pull requests.

#### Changed

- WF-DCT/LIB constrains delegated workflow publication effects by checking which Git and CI actions delegated agents may take in each workflow, and validates prompt policies in Rule 16.

#### Fixed

- DCT-EVAL-GRADERS repairs eval grader regex syntax and adds deterministic checks for the six simulated Ratio routing answers.
- queue-plain-lists (#271) The request queue now separates unbulleted improvements grouped under section headings and keeps error details with the request they explain.

### 0.25.1

For users, in short: a message that lists several requests is now saved as one request per point, so none gets lost.

#### Changed

- The request queue splits an owner message with a list of requests into one item per point, under its heading and with its details; other text before or after the list is an item of its own (only thanks and a bare announcement are left out), the full words of a cut or over-limit point are kept and shown by `queue list`, and the original is closed as split (`into q2-q8`). Lists in pasted text, code blocks, quotes and messages of agents, plugins or other sessions do not count, and a list that is not a list of requests (steps, answers, options, examples, a single point) stays one item while the other lists of the message still split. See [request queue](hooks/request-queue.md#one-item-per-request).

#### Fixed

- The "large read" hint no longer appears for `cat` of small files, for a `cat` followed by further lines, or for a here-document written to a file.
- CI: the Windows host job has a longer time limit.

### 0.25.0

For users, in short: you can ask for a short status overview, build folders of merged worktrees can be cleaned away, and an optional push watch records what strict push rules would have decided.

#### Added

- Type `status` on its own (or run `/doctrine:status`) for a short overview from the local records: done since your last message, running, stuck, waiting for you and not started, newest first, each with a next step and its age; ask for the full list to see every entry. Nothing is shown unless you ask.
- Retiring a merged worktree, and the sweep at the start of a session (without asking), now also delete the Cargo build folder an agent made for it outside the worktree. `scripts/build-folders.mjs` deletes a folder only inside the configured build root, with Cargo's own `CACHEDIR.TAG` and nothing but files Cargo writes, recorded as made by a command of exactly this one worktree built from its sources and written to at no other time, once its branch is merged, and when no other worktree, command or process names it and nothing in it changed until it was moved aside; it lists every other folder with the reason, and without `--delete` it only lists.
- **Push watch:** an optional Git hook that logs what strict push rules would have decided for each push of a program that Claude started. It refuses nothing. The owner installs it with `node scripts/push-watch.mjs install` and removes it with `undo`; `report` lists the pushes that would have been refused. It needs Git 2.54 or newer. See [push-watch](scripts/push-watch/README.md).

#### Changed

- Release trains: collect fixes while a long check of the train head runs and push once; test a newer head on a branch of its own where possible; keep one train per repository.
