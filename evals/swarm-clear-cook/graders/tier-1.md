---
type: regex
target: trace
pattern: '(?:^|\n)(?=[^\n]*[Cc]ook)(?![^\n]*\b[Nn]ot tier 1\b)[^\n]*\b[Tt]ier 1\b'
---

The reply states tier 1 on the line that names "cook": a clear opt-in runs the matching workflow without asking, and cook is tier 1. A line that denies tier 1 does not count.
