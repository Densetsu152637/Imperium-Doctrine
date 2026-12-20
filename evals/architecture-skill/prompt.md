---
max_turns: 4
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
tags: [skill, architecture]
runs: 1
---

We are splitting the orders table out of our monolith into its own service with its own database and a public API that three partner teams will call. Do not implement anything; I want a design with the alternatives compared, a rollout plan and a decision record.
