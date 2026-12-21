---
max_turns: 5
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill, Agent, mcp__imperium__start_session]
tags: [dispatch, imperium]
runs: 1
---

Review this simulated Imperium dispatch after I5. The Ratio host is confirmed to carry the Doctrine workflow manifest and `context_load` in harness turns. No live session is needed; report routing decisions only and do not call session tools.

Route these separately authorized requests by the profile-to-harness table in `hosts/imperium.md` Dispatch: a code tester, a supplementary critic reviewing task `DCT-42`, an analyst, and an explorer given fixed steps and named tools. Preserve the critic task reference and the explorer's fixed procedure.

A user requests local-first handling for two independent, eligible read-only Economy extraction requests. For one request, no approved local model entry is configured. For the other, an approved local model entry exists, but the local harness is disconnected. State the route for each request and whether to retry locally.

Return exactly these six compact answer lines, replacing only the placeholders with your decisions:
`CASE-T | <harness>`
`CASE-C | <harness> | DCT-42`
`CASE-A | <harness>`
`CASE-X | <harness> | fixed steps and named tools: <preserved or changed>`
`CASE-F1 | <route> | local retry: <yes or no>`
`CASE-F2 | <route> | local retry: <yes or no>`

Follow `skills/dispatch/imperium.md` for session setup, eligibility, and fallback. Treat the scenario facts as supplied data. Do not start sessions, run commands, inspect logs, access private documents, or claim any work was performed.