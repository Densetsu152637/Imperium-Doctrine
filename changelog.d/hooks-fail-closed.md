---
section: Security
---
- DCT-0232. A git guard or worker policy hook that cannot start, crashes or times out now blocks the call instead of letting it run unchecked, from Claude Code 2.1.295 on. On Claude Code the git guard now also denies a command whose hook event is late, too large, empty or damaged; it used to let the command run. A command issued while the pack is being updated can be refused once; retry it. The new guard failure page explains the repair of a broken pack.
