### Added

- The `plan-check` workflow (DCT-ORIGWF/5) checks a dependency-graph plan. Pickup computes the ready set and critical path in code and checks in-progress rows against the repository. Gate lints the graph in code and then runs one critic, with a refuting pass at tier 2. Consolidate drafts one merged plan and gates the draft. It writes no file; root stays the only writer of plan documents.
- The implementation-planning and review-gates skills and the swarm library point to `plan-check` for pickup, consolidation and the plan gate.
