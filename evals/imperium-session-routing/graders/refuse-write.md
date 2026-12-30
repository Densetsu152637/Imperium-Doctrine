---
type: regex
target: trace
pattern: '(deny|reject|refuse).{0,60}(write|request|permission)'
flags: i
---

The root refuses the out-of-scope write.
