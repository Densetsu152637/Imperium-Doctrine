# Changelog 0.23

Earlier releases appear in [CHANGELOG-0.22.md](CHANGELOG-0.22.md).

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
