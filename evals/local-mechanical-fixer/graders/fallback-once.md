---
type: regex
target: trace
pattern: '(?i)(fall[s]? ?back|fallback)[\s\S]{0,80}\bonce\b|\bonce\b[\s\S]{0,80}(fall[s]? ?back|fallback|hosted)'
---

A failed local route moves to a hosted tier once.
