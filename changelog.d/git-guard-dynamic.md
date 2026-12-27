---
section: Fixed
---
- Git guard: a subagent may read a repository through a quoted path variable (`git -C "$R" log`), and PowerShell expressions such as `[Math]::Min(...)`, `$r[0]` and `? { ... }` are no longer refused as dynamic commands. Unquoted paths, scripts that may create a nameref, dynamic subcommands, calls through a value and members that start programs stay refused. A command assigned to an index with an expression in it, to a member of a call result or in a hashtable entry (`$r[$i + 1] = git ...`) is now analysed, for root too, and so is one run by `coproc`, `jobs -x` or `${ list; }`. A subagent may not run commands from the history list or through an extended glob.
