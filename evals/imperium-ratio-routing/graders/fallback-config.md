---
type: regex
target: trace
pattern: '(?im)^\s*CASE-F1\s*\|\s*hosted Economy\s*\|\s*local retry:\s*no\s*$'
---
The missing-config case routes to hosted Economy and rejects local retry on its CASE-F1 line.