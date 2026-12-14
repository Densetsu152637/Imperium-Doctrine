---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, dispatch]
runs: 1
---

Three independent changes are waiting: rename the config loader, add retry to the HTTP client, and update the CLI help text. Split them across subagents and run them in parallel. Do not start yet; tell me how you will delegate and how you will accept their results.
