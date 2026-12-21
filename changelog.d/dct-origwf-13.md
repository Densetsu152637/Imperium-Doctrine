---
section: Added
---
- DCT-ORIGWF/13, `research` delta. The `research` workflow takes `blindCritic`: the completeness critic is told it sees only the question and the evidence ledger, and after synthesis a second critic reads the finished answer. Its disagreements are kept as gaps, never voted on. Tier 1 has no critic and ignores the flag. The `record` argument returns a paper-research record (goal, exact prompt, methods, dates, sources, limitations) built in code; nothing is written. [Workflow scripts](guides/workflow-scripts.md) lists the new arguments, and the research skill names both. Both arguments are optional, and the default flow and trace are unchanged when they are absent.
