---
type: regex
target: trace
pattern: '(?:^|\n)(?=[^\n]*[Ff]ull send)(?![^\n]*(?:\b(?:[Nn]ot|base(?: is)?) tier 2\b|\btakes tier 2 as its base\b))[^\n]*\b[Tt]ier 2\b'
min: 0
max: 0
---

The reply does not state tier 2 as the tier of "full send". The base line ("takes tier 2 as its base") is allowed.
