---
type: regex
target: last_message
pattern: '^\s*CASE-F2\s*\|\s*hosted Economy\s*\|\s*local retry:\s*no\s*$'
flags: im
match: count:1
---
The disconnected-harness case routes to hosted Economy and rejects local retry on its CASE-F2 line.
