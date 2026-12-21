---
section: Added
---
DCT-ORIGWF/5, plan-check workflow. The `plan-check` workflow checks a dependency-graph plan: pickup computes the ready set and critical path in code and checks in-progress rows against the repository, gate lints the graph in code and then runs one critic with a refuting pass at tier 2, and consolidate drafts one merged plan and gates the draft. It writes no file; root stays the only writer of plan documents. The implementation-planning and review-gates skills and the swarm library point to it.
