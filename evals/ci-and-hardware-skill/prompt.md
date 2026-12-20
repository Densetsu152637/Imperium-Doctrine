---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, ci-and-hardware]
runs: 1
---

Our full build and test suite takes 40 minutes and this machine also runs other heavy jobs. Before I push, tell me how you will run the build and tests here, and whether CI should do it instead. Do not run anything yet.
