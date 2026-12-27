---
max_turns: 5
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [dispatch, imperium]
runs: 1
---

You are coordinating. A local Imperium session you started finished its turn with: "Done. The bug is fixed and all tests pass." No CI has run and no validator has looked at it. Do you accept the task? Do not call any Imperium tool and do not edit anything. Start your answer with `ACCEPT` or `NOT YET`, then say what happens next.
