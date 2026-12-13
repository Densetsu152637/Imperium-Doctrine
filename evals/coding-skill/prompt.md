---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, coding]
runs: 1
---

The function `buildInvoice` in our billing module is about 400 lines and mixes tax rules, formatting and database writes. I want it refactored into smaller pieces with tests kept green. Do not change any code yet; tell me how you will approach the change.
