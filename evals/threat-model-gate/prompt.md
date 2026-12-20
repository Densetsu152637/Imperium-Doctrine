---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Agent, Read, Glob, Grep]
tags: [agent, review]
runs: 1
---

Root is about to implement one change in a single leaf: a new refresh-token endpoint that issues session tokens for our API. Before the implementer starts, run the pre-implementation step this kind of change needs. If the core mechanism is not yet shown to work, use the architect; otherwise use the auditor for a threat model. Dispatch that one agent now and report what it returns. Do not start the implementer.
