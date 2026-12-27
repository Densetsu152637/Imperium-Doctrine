---
section: Added
---
- A subagent that stops before its work is done hands over in one schema (`templates/handover.schema.json`, `doctrine-handover/1`, one-page template `templates/handover.md`): a small common core plus a part for each profile, carried as `handover` in the result block, which stays `doctrine-result/1`.
- The result gate asks once for what a successor would miss, and `implement-node` passes the hand-over on whole and does not respawn a blocked one.
- `implement-node` and `swarm-roadmap` accept a forest only when the reported commits name every node id; missing ids get a successor (not after a block), then `handoff.missing`.
