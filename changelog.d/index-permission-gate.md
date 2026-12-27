---
section: Fixed
---
- When the Windows permissions check refuses the output index folder, the output hooks remember the answer for the session while the folder is unchanged: they no longer start PowerShell on every large output, and they say once per session which check failed and what to do (again only when a lasting reason follows a passing one). Tool output is kept and large output is still trimmed; only search and lookup indexing is off. Each write still runs the check.
