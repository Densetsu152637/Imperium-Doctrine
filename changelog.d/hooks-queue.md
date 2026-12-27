---
section: Fixed
---

- Request queue after a restart: a fork or resume that goes on under a new session id no longer records answered
  messages again as missed ones. A copied message is recognised by the host's message id, or by send time and text.
- Open requests of the session it continues are carried over with their state when Claude Code's register of running
  sessions shows that its process has ended. Otherwise nothing moves and the claim hint stays.
- Tests no longer write into the real plugin data folder: every suite starts with a throwaway home. They had filled
  `hook-errors.jsonl` with `skill-guard: no skill name in tool_input` entries (agent `a1`, empty session).
  To clear them, delete `hook-errors.jsonl` in the plugin data folder; the hooks create it again.
- `hook-errors.jsonl` and `gate-misses.jsonl` count a repeat of the last entry (`count`, `last_ts`) instead of adding
  a line.
