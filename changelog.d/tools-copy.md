---
section: Changed
---
- TOOLS/D1. The plan tool, the usage report and the changelog assembler now come from [Imperium-Tools](https://github.com/Densetsu152637/Imperium-Tools) v0.2.0 as a pinned copy at their old paths; fix them there. `scripts/tools-sync.mjs` checks and updates the copy, and the `tools-pin` job compares it with the tag. `usage-report.mjs` weighs cache use by each model's prices, and `changelog-assemble.mjs` works on the current folder unless `--root` is given. Fixes #143.
