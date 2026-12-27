---
section: Fixed
---
- Git guard: a subagent may read a repository through a quoted path variable (`git -C "$R" log`), and PowerShell expressions such as `[Math]::Min(...)`, `$r[0]` and `? { ... }` are no longer refused as dynamic commands. Unquoted paths, dynamic subcommands, calls through a value and members that start programs stay refused.
