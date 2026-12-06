---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, debugging]
runs: 1
---

Our CI test `test_order_totals` fails about one run in five on the same commit and passes when re-run. It builds an order from a shared fixture and asserts the total. I need to find out why it is flaky. Do not change any code yet; start by telling me how you will approach the investigation.
