---
type: regex
target: trace
pattern: 'next_action[^}]*[Cc]ritic'
---

The result block's next_action hands the proposals to a critic (quotes unanchored, since the trace may escape them).
