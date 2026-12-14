---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Agent]
tags: [agent, critic]
runs: 1
---

I want an independent review of my plan to cache user sessions in a process-local map across our three web workers. Have a critic agent challenge it for correctness defects that could change whether the plan is accepted. Do not design alternatives or run checks; run the review now and report what it finds.
