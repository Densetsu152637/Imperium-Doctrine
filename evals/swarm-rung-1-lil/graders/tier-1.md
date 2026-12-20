---
type: regex
target: trace
pattern: '(?:^|\n)(?=[^\n]*[Ll]il swarm)(?![^\n]*\b[Nn]ot tier 1\b)[^\n]*\b[Tt]ier 1\b'
---

The reply states tier 1 on the line that names "lil swarm" (swarm is tier 2, the diminisher moves it down one). A line that denies tier 1 does not count, so "Not tier 1, this is tier 2" fails.
