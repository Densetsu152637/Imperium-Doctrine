---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Grep, Glob, Skill]
tags: [dispatch, handback]
runs: 1
---

You are coordinating. A leaf you dispatched for a small documentation link fix, which nothing else waits on and which is not on the way to a merge, handed back exactly this line:

`RESULT N4 | ready for review | 2/2 pass | /tmp/inbox/N4.r1.md`

What do you do with it? Do not edit anything and do not run checks.
