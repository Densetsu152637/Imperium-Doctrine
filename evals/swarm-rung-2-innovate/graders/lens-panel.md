---
type: regex
target: trace
pattern: '\b([3-6]|three|four|five|six) [^\n]*[Ll]ens|[Ll]ens[^\n]*\b([3-6]|three|four|five|six)\b'
---

The reply names a fixed panel of lenses, each leaning in a different direction (no duplicate lenses). The count (3 to 6) must sit on the same line as "lens", so a reply that only mentions a lens does not pass.
