---
section: Added
---
- DCT-QUEUE/2. The request queue is now a system instead of a rule. A hook records each of the owner's messages, also those sent in the middle of a turn or beside a check-in, and names the open ones in one line. The main session cannot end its turn while a request has no state: it is refused twice, then the open requests are shown to the owner. `ledger.mjs queue` takes, parks, closes and splits items, and waiting items come back when their agent reports or after two hours. The plugin options `requestQueue` (on by default) and `queueWaitHours` control it. Print mode (`claude -p`) records without holding a turn. Codex runs the same hooks; other packaged hosts have the commands only.
