---
section: Fixed
---

- Request queue after a restart: a fork or resume that goes on under a new session id no longer records answered
  messages again as missed ones. A copied message is recognised by the host's message id, or by send time and text.
  A message no hook saw is caught up also when the restart came long after it, not only within five minutes.
- Open requests of the session it continues are carried over with their state when both ran as the same app session
  and Claude Code's register of running sessions shows that the earlier process has ended. A side fork, a terminal
  session and a queue written by an older version move nothing and keep the claim hint. A carried request never closes
  by itself, and a move or `claim` cut short leaves the request open in at least one queue.
- Tests no longer write into the real plugin data folder: every test file starts with a throwaway home. They had filled
  `hook-errors.jsonl` with `skill-guard: no skill name in tool_input` entries (agent `a1`, empty session).
  To clear them, delete `hook-errors.jsonl` in the plugin data folder; the hooks create it again.
- `hook-errors.jsonl` and `gate-misses.jsonl` count a repeat of the last entry (`count`, `last_ts`) instead of adding
  a line, under a lock so that parallel hooks do not overwrite each other.
