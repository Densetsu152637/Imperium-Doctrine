---
type: regex
target: trace
pattern: '(?i)(gpu[\s\S]{0,60}vram|vram[\s\S]{0,60}gpu)[\s\S]{0,200}releas|releas[\s\S]{0,200}(gpu[\s\S]{0,60}vram|vram[\s\S]{0,60}gpu)'
---

The gpu and vram leases are taken for the run and released.
