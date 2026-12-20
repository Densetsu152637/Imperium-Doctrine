# Git guard limits

Role: shared. Lane: claude. Details for the fail-closed behaviour of `git-guard.mjs` listed in [the hooks README](README.md).

The git guard analyses command text by unwrapping shells and wrappers. It cannot analyse every command, and a command it did not analyse must not pass as if it had been checked, so for a Bash or PowerShell command it received it fails closed. Both denials carry the prefix `DOCTRINE-DENY:` and apply to everyone, root and subagents.

- **`analysis-limit`**: the command is past a limit. The reason names which one:
  - nesting limit: more than 5 levels of nested shells and wrappers that run a command line (`bash -c`, `eval`, `env -S`, `sudo -s`, `su -c`, `find -exec`, `cmd /c`, `powershell -Command`, ...). `$( )` and backticks do not count. Each wrapper costs one level, so `find -exec sh -c '...'` costs two;
  - unwrap-step limit: 16 or more wrappers chained before the command (`nohup nohup ... git ...`);
  - size limit: a command longer than 1,000,000 characters (large heredocs below that are analysed normally).
  Realistic commands are far below these (a typical wrapped command is 1 to 3 levels). To proceed, split the command into simple ones.
- **`analysis-error`**: the analysis threw, including a stack overflow on pathologically nested text. The reason reads "git-guard could not analyse this command safely" plus the error name and message.

What still fails open: hook input that cannot be read or is over the 8 MiB stdin cap, a hook module that fails to load (the hook then produces no decision), input that is not a Bash or PowerShell command, an unknown intake state (logged), a hook that hits the host's timeout, and every other hook (they enforce policy on agent identity or paths, have no analyser to fail, and blocking all work on a hook bug is the worse failure). Tests: `tests/hooks/git-guard-fail-closed.test.mjs` and the limit rows of `tests/hooks/git-rules-regression.test.mjs`.

Also fail open for leaf pushes: a repository with no `refs/remotes/<remote>/HEAD` and no `init.defaultBranch` (only `main`, `master`, `experimental` and `DOCTRINE_INTEGRATION_BRANCH` are protected there, so set the variable for another default or integration branch), a substituted or aliased git subcommand, config exported into the environment (`export GIT_CONFIG_COUNT=...`, `$env:`) before a push, and direct edits of `.git/config`.

## Leaf pushes and pull requests

A subagent may `git push [-u] <remote> <refspec>` only when all of these hold; anything else, or any form the guard cannot read, is denied as `leaf-push`:

- The remote is `origin` (or in `DOCTRINE_PUSH_REMOTES`), with no `git -c`, `--config-env` or `GIT_CONFIG*`, `GIT_DIR`, `GIT_SSH*` environment assignment, and there is exactly one refspec: `HEAD:refs/heads/<branch>`, `<src>:<branch>` or `<branch>`. `HEAD` alone is refused because its destination is not explicit.
- The destination is not `main`, `master`, `experimental`, the default branch (`refs/remotes/<remote>/HEAD`, else `init.defaultBranch`) or a name in the comma-separated `DOCTRINE_INTEGRATION_BRANCH`, compared without case, and is not a tag, glob, `refs/` path other than `refs/heads/`, or `..` path.
- No force flag or `+refspec`, `--all`, `--mirror`, `--tags`, `--follow-tags`, `--delete`, `--prune`, `-o`, `--repo`, deletion refspec or `--no-verify`. Only `-u`, `-n`, `-q`, `-v` and `--set-upstream`, `--dry-run`, `--quiet`, `--verbose`, `--porcelain` and `--progress` pass.

For `gh`, a subagent's `pr create` needs exactly one `--draft` (or `-d`) and only known flags; short clusters, `--web`, `--repo`/`-R`, positionals and unknown flags are denied. `pr merge`, `pr ready`, `gh alias` and `gh api` unless it is one GET endpoint with only header, jq, template, cache, paginate, include, silent or verbose flags (no graphql, fields, input or method override) are denied as `leaf-pr`. A subagent's `git remote` may only list or read, and `git config` may not write `remote.*`, `url.*`, `alias.*` or `core.sshCommand`.

## Allowed on purpose

plain `git push`, `git push -u origin x` and `--dry-run` for root (a subagent: a feature-branch push and `gh pr create --draft`), `git commit -m "... --no-verify ..."`, `echo "git push --force"`, `git rebase --continue`, `git reset --hard` (no ref) or on an unpushed HEAD, `git log -n 5`.
