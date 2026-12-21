---
section: Added
---
- DCT-ORIGWF/22, contracts and golden traces for the last two backfilled workflows. [fix-round](orchestrations/fix-round/contract.json) and [debug-failure](orchestrations/debug-failure/contract.json) now have a contract, a fixture with failure cases and a golden trace per tier, so the Node trace harness checks their shape like the other built-in workflows. The pending-contract list in the orchestration tests shrinks to the five workflows still waiting for one.
