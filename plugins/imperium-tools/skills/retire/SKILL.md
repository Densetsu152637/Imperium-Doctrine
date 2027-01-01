---
name: retire
description: Remove named or proven-merged Git worktrees after reviewing a dry-run record.
disable-model-invocation: true
---

# Retire worktrees

Use when the user has authorized retiring named worktrees or a sweep of proven-merged worktrees. This removes worktrees and ignored build output; it may delete a local branch only when Git can prove its commits are elsewhere. Needs Node 24 and Git; `gh` is optional. Run from outside every worktree being removed.

Run `node "<plugin-root>/tools/retire.mjs" ...`. `<plugin-root>` is the installed `imperium-tools` plugin directory. Claude may supply `CLAUDE_PLUGIN_ROOT`; otherwise resolve the plugin root as the directory two levels above this skill's `SKILL.md`. Do not assume the current directory is the plugin root.

```text
node "<plugin-root>/tools/retire.mjs" --path <worktree> --dry-run
node "<plugin-root>/tools/retire.mjs" --path <worktree> --merged-head <sha> --dry-run
node "<plugin-root>/tools/retire.mjs" --sweep --checkout <repository-checkout> --dry-run
```

Read every dry-run JSON record, especially `buildOutput`, `branchDeleted`, and any retention reason, before repeating an authorized command without `--dry-run`. `--merged-head <sha>` is evidence to remove that worktree but intentionally retains its branch. A sweep removes only heads shown merged by a merged PR or by the integration ref; pushed-only or ambiguous heads are retained unless `--include-unmerged` is explicitly supplied. `--no-fetch` and `--no-gh` limit evidence collection; they do not weaken the proof needed to remove a worktree. A retained worktree is not an error to force past. Exit 0 means the sweep ran or all named worktrees were retired; exit 1 means a named worktree was retained; exit 2 means usage or Git error. If `leftBehind` is present, report it and do not recursively delete that folder. See [`tools/retire/README.md`](../../tools/retire/README.md).
