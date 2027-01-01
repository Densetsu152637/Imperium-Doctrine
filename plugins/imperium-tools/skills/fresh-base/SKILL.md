---
name: fresh-base
description: Admit a worktree from a selected remote base and check its recorded ancestry.
disable-model-invocation: true
---

# Fresh base

Use when creating an assigned worktree from a remote base or checking whether a branch still descends from the recorded base. Needs Node 24 and Git.

Run the packaged CLI with `node "<plugin-root>/tools/fresh-base.mjs" ...`. `<plugin-root>` is the installed `imperium-tools` plugin directory. Claude may supply `CLAUDE_PLUGIN_ROOT`; otherwise resolve the plugin root as the directory two levels above this skill's `SKILL.md`. Do not assume the current directory is the plugin root.

```text
node "<plugin-root>/tools/fresh-base.mjs" admit --repo <checkout> --branch <name> --path <worktree> --base main --dry-run
node "<plugin-root>/tools/fresh-base.mjs" admit --repo <checkout> --branch <name> --path <worktree> --base main
node "<plugin-root>/tools/fresh-base.mjs" check --path <worktree> --base-sha <recorded-sha>
```

`admit` prints `base_sha`, `base_ref`, `fetched`, `fallback_reason`, and whether it created the worktree. Save `base_sha` for `check`. A dry run neither fetches nor creates a worktree. `--no-fetch` skips fetching but still creates the worktree; both skipped and failed fetches choose the existing remote-tracking base first, then the local base. A failed fetch is recorded in `fallback_reason`, so inspect the selected `base_ref` and record before relying on it.

`check` is read-only. A missing base commit, non-ancestor, or comparison problem is a warning with exit 0; report it and do not rebase to erase the evidence. Exit 2 means invalid arguments, Git failure, or worktree creation failure. See [`tools/fresh-base/README.md`](../../tools/fresh-base/README.md).
