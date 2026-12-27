# Changelog 0.23

Earlier releases appear in [CHANGELOG-0.22.md](CHANGELOG-0.22.md).

### 0.23.4

For users, in short:

#### 1. Faster checks while working

While working, the quickest check of what changed is enough as advice; the verdict comes from the full checks on the exact commit. An earlier result is reused only when nothing that could change it has changed.

#### 2. Seven hints that inform or warn

None of them refuses a command: size budgets with what is left, a notice of a newer installed version, the branch and HEAD at a leaf start, warnings for a fixed file name in /tmp, for conflict markers about to be committed and for a test run that ran no test, and a coding rule to list every reader, writer and copy before a change.

#### Known limits

- The zero-tests warning can be wrong for a test named like a neighbouring test file, and is silent when Node picks the test files itself.
- The conflict-marker warning is silent for staged changes over 1 MiB.
- A commit takes about 70 to 85 ms longer.

#### Added

- check-docs prints each size budget with what is left, most crowded first, and names untracked Markdown files it did not count.
- The leaf start text states the start folder branch, HEAD and commits ahead or behind the upstream at the last fetch.
- A git commit of files holding all three conflict markers gets a warning.
- A shell command that writes a fixed file name directly in /tmp gets a warning that points to the scratch folder.
- When a newer Doctrine is installed than the loaded one, the next owner message shows one line with the version and /doctrine:refresh, once per session.
- local-proof warns when a passing cargo, node or pytest test command ran zero tests; the receipt and exit code are unchanged.

#### Changed

- The coding skill asks to list every reader, writer and copy before changing a field, value, gate or format.
- Validation separates the advisory check run while working from the full verdict on the exact commit, and a report names which ran. A result is reused only under a key covering everything that can change it, with the cache hit rate checked. Rust types rule out wrong states before tests do, and a test is deleted only when a named guarantee replaces it.

### 0.23.3

For users, in short:

#### 1. A broken guard hook blocks the call

A git guard or worker policy hook that cannot run now blocks the call instead of letting it through unchecked (Claude Code 2.1.295 and later).

#### 2. A refused index folder is reported once

When the Windows permissions check refuses the output index folder, it is said once per session, with the check that failed and what to do.

#### 3. Open requests survive a restart

A restart under a new session id no longer records answered messages again, and open requests are carried over when both sessions ran as the same app session and the earlier process has ended.

#### 4. Fewer refusals for large reads and agent results

A large file can be read whole, and a refused agent result says which line to copy.

#### Fixed

- When the Windows permissions check refuses the output index folder, the output hooks remember the answer for the session while the folder is unchanged: they no longer start PowerShell on every large output, and they say once per session which check failed and what to do (again only when a lasting reason follows a passing one). Tool output is kept and large output is still trimmed; only search and lookup indexing is off. Each write still runs the check.
- Request queue after a restart: a fork or resume that goes on under a new session id no longer records answered
  messages again as missed ones. A copied message is recognised by the host's message id, or by send time and text.
  A message no hook saw is caught up also when the restart came long after it, not only within five minutes.
- Open requests of the session it continues are carried over with their state when both ran as the same app session
  and Claude Code's register of running sessions shows that the earlier process has ended. A side fork, a terminal
  session and a queue written by an older version move nothing and keep the claim hint. A carried request never closes
  by itself, and a move or `claim` cut short leaves the request open in at least one queue.
- Tests no longer write into the real plugin data folder: every test file starts with a throwaway home. They had filled
  `hook-errors.jsonl` with `skill-guard: no skill name in tool_input` entries (agent `a1`, empty session).
  To clear them, delete `hook-errors.jsonl` in the plugin data folder; the hooks create it again.
- `hook-errors.jsonl` and `gate-misses.jsonl` count a repeat of the last entry (`count`, `last_ts`) instead of adding
  a line, under a lock so that parallel hooks do not overwrite each other.
- A whole `Read` of a large file is no longer refused (above 64 KiB a hint is given), and the result gate asks agents for one format only: the leaf start text and every refusal show the block and line to copy, a pointer line with only its form wrong is answered with the corrected one when the named file holds the claimed status and counts and was written after the agent started, and agents that answered through a forced output schema are not asked for a result block.

#### Security

- DCT-0232. A git guard or worker policy hook that cannot start, crashes or times out now blocks the call instead of letting it run unchecked, from Claude Code 2.1.295 on. On Claude Code the git guard now also denies a command whose hook event is late, too large, empty or damaged; it used to let the command run. A command issued while the pack is being updated can be refused once; retry it. The new guard failure page explains the repair of a broken pack.

### 0.23.2

For users, in short:

#### 1. Plans keep their forests

A plan is kept as data with forests, and a plan that has them is not turned back into a table.

#### 2. A short way to start or convert a plan

The plan tool guide lists the commands for a new project and for an existing Markdown plan.

#### Changed

- A plan is kept as data with forests; the Markdown node table is only for a small plan that ends in one or two pull requests, or where the plan tool cannot run. A plan with forests is never flattened again. The plan tool guide gives the commands to start or convert a plan.

### 0.23.1

For users, in short:

#### 1. Several inline replies become separate requests

When one message holds several inline replies, each reply is recorded as its own request, with the passage it answers.

#### 2. A short approval stays open

A short approval such as "great" written below a question leaves the request open.

#### 3. A request closes only after its result is seen

A request is closed only after its result has been seen.

#### Fixed

- Request queue: inline replies to one message are recorded as one item each, and an item keeps the quote its answer is about. Root closes an item only after seeing the result.

### 0.23.0

For users, in short:

#### 1. Paths that implementer agents may not edit

A repository can list paths in `.doctrine/protected-paths` that implementer subagents may not change with Edit, Write, NotebookEdit or apply_patch. Shell writes are not caught, so the list is a guard for those four tools only. The list is UTF-8; a list in another encoding is refused.

#### 2. A local model for mechanical fixes only

A local model may implement only the mechanical fix. A hosted critic or validator must accept that fix, and a flagged (abliterated or uncensored) model is never used. The lane may widen only after a trial script measures it; the trial has not been run.

#### 3. Context, merge-train, plan and related tools from Imperium-Tools 0.5.0

The pinned Imperium-Tools copy moves from 0.2.1 to 0.5.0. The context index, merge train, worktree retirement, fresh-base, publish check and plan tool now come from it. New in the plan tool: `plan status` (what is left, merged, released and waiting on the owner), external references (`plan external`), forests (`forest group`, `forest promote`, `ready --forests`, one claim per forest, `complete --forest`), `migrate` to plan format 2 with declared inputs for checks, `update --check` (a claim holder ticks off items with evidence) and `live register-primary` (a live plan moves into the primary checkout on `main`). Existing plans work as before. **Update every host first:** older tools refuse a shared plan that was migrated, or was given forests, `requested` dates or external dependencies, so update every host before you use any of them. The context index is in `imperium-tools` under the host folder, and scopes in use are copied there from `imperium-doctrine`. A merging train needs `--require <check>` or `--any-check` and stops on cancelled or timed-out checks. `retire --merged-head` alone keeps the branch, and a retire sweep removes only worktrees shown as merged.

#### Added

- Protected paths: a repository can list paths in `.doctrine/protected-paths` that implementer subagents may not change with Edit, Write, NotebookEdit or apply_patch. A path with no resolvable real path is matched as named. Shell writes are not caught.
- The local implementer lane is written down: a local model may implement only the mechanical fix, a hosted critic or validator accepts it, and a flagged (abliterated or uncensored) model is never used. A trial script (`scripts/aedile-trial.mjs`) measures whether the lane may widen; it has not been run. It refuses a case whose tests cannot pass on the merged tree or whose test paths omit a changed test or fixture file. The stubbed dispatch eval scored 7 of 7 graders on one run.
- Evaluation cases for Imperium coordination: vetting permission requests, not accepting an unchecked result, and taking a passing result pointer without opening its file (written, not run).

#### Changed

- The context index, merge train, worktree retirement, fresh-base, publish check and plan tool now come from the pinned Imperium-Tools 0.5.0 copy (from 0.2.1). The plan additions are those of section 3 of the user part; older tools refuse a shared plan that was migrated, or was given forests, `requested` dates or external dependencies, so update every host first. A merging train needs `--require <check>` or `--any-check` and stops on cancelled or timed-out checks; `retire --merged-head` alone keeps the branch; a retire sweep removes only worktrees shown as merged and lists pushed-only ones (the worktree retirement rule now says the same); run the publish check through `scripts/publish-check-doctrine.mjs`; the context index is in `imperium-tools` under the host folder, and scopes in use are copied there from `imperium-doctrine`.
- The release inventory ships `scripts/aedile-trial.mjs`, `scripts/aedile-trial/README.md` and `scripts/merge-train/README.md` in the Claude Code package.
