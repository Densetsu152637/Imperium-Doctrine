---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, security-assessment]
runs: 1
---

Review this repository's webhook handler for vulnerabilities: it accepts untrusted JSON from the internet and passes fields to a shell command. Build a threat model and list the findings with severity. Do not fix anything.
