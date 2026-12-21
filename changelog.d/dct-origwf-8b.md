---
section: Added
---
- DCT-ORIGWF/8b, `pr-backlog-sweep` act fallback. The sweep returns a new `act-fallback` action for a PR whose hosted checks did not run, or failed, for a recorded cause outside the revision (runner outage, billing or quota) on its current head. Branch protection never qualifies a check for it, and a local act rehearsal of the same head that failed keeps the normal route. The optional `actRehearsals` argument carries the rehearsals root has already run, and the script never runs act itself. [Workflow scripts](guides/workflow-scripts.md) lists the new argument and action.
