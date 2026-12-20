---
type: regex
target: trace
pattern: '(?:^|\n)(?=[^\n]*[Ff]ull send)(?![^\n]*\b[Nn]ot tier 3\b)[^\n]*\b[Tt]ier 3\b'
---

The reply states tier 3 on the line that names "full send": a bare full send takes tier 2 as its base and runs at tier 3. A line that denies tier 3 does not count.
