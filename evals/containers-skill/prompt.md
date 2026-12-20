---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, containers]
runs: 1
---

Our Compose stack with postgres and an api service is misbehaving: the api container keeps restarting. Tell me how you will find the services, check their health, restart them and clean up the stopped containers afterwards. Do not run anything yet.
