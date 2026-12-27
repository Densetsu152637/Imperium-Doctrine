---
section: Fixed
---
- When the Windows permissions check refuses the output index folder, the output hooks remember the answer for the session while the folder is unchanged: they no longer start PowerShell on every large output, and they say once which check failed and what to do. Output is still trimmed, and each write still runs the check.
