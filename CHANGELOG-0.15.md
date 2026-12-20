# Changelog 0.15.0

### 0.15.0 (unreleased)

- DCT-ORIGWF/21, `week-survey` script. [`scripts/week-survey.mjs`](scripts/README.md#week-survey) prints one read-only JSON document for the end-of-week cleanup: unpushed and ahead-of-integration branches per repository, the `retire.mjs` sweep report (dry run, offline), the worktrees with their sizes, the processes root recorded starting and whether each pid exists, the memory index entry count (pruning due above 50), and free space per volume. It deletes, pushes and stops nothing and spawns no agent. The [end-of-week cleanup](skills/dispatch/usage.md#end-of-week-cleanup) runs it first and keeps its prose as the fallback. Tests in `tests/week-survey`, also run by the docs workflow.
