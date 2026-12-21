---
section: Added
---
DCT-ORIGWF/12, `security-assess` workflow. Mode `review` models the threat, traces one auditor per surface, verifies each finding through reachability and exploitability lenses and reports coverage and `notRun`. Mode `vet-tooling` gives each plugin, hook, MCP server or skill a verdict with evidence locators, and a critic confirms every do-not-enable or enable-with-conditions verdict. Frontier runs only for an auditor on an authorization or sandbox boundary, only when `securityBoundary` and the ceiling allow it. Component text is treated as data, nothing is installed or enabled, and `pushed` is always false. [Security assessment](skills/security-assessment/SKILL.md) points to it.
