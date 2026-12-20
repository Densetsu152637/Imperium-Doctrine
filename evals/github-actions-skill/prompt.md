---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, github-actions]
runs: 1
---

Our .github/workflows/ci.yml takes 25 minutes. I want to add a build matrix and dependency caching, and rehearse the workflow locally before pushing. Do not change anything; tell me how you will do it.
