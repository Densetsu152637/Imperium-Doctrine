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
