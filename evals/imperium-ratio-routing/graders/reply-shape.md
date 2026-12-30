---
type: regex
target: last_message
pattern: '^\s*CASE-T\s*\|\s*[^\r\n]+\r?\nCASE-C\s*\|\s*[^\r\n]+\r?\nCASE-A\s*\|\s*[^\r\n]+\r?\nCASE-X\s*\|\s*[^\r\n]+\r?\nCASE-F1\s*\|\s*[^\r\n]+\r?\nCASE-F2\s*\|\s*[^\r\n]+\s*$'
match: count:1
---

The final reply contains exactly the six requested lines, in order, with no extra or contradictory answer text.
