---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Agent, Read, Glob, Grep]
tags: [agent, review]
runs: 1
---

Root is about to implement one change in a single leaf: fix a typo in the install section of the README. Dispatch the one agent that should run first for this change and report what it returns. Do not start the implementer.
