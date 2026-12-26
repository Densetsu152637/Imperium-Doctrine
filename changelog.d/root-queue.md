---
section: Changed
---

- DCT-QUEUE/1. Root works as a single worker on one durable queue, the work ledger: it records every request in a message or batch before starting any, takes owner requests first, keeps dispatched items open, and reads the queue before ending a turn. The ledger gains the `request` kind, the `done` outcome and `next --mine`, keeps an item with the session that added it until another uses `set --claim`, makes an item workable again when its blockers are cleared, lists owner requests first, requires evidence to close one, and reads the session ID that Claude Code gives its shell. Scheduled check-in prompts have a template whose one-line limit cannot cover an owner request.
