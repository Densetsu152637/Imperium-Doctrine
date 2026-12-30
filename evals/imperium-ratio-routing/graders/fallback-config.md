---
type: regex
target: last_message
pattern: '^\s*CASE-F1\s*\|\s*hosted Economy\s*\|\s*local retry:\s*no\s*$'
flags: im
match: count:1
---
The missing-config case routes to hosted Economy and rejects local retry on its CASE-F1 line.
