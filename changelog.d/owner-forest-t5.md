---
section: Changed
---
- A plan is a graph of forests: one forest is one pull request with one implementer and one critic, and a node is one part of it. `implement-node` takes `forest`, `swarm-roadmap` runs nodes that name one `forest` as one unit and lets forests share a file up to `shareLimit` (default 3). Forests need Imperium-Tools 0.5.0; otherwise a node is a forest of one.
- An agent stops at 64 tool calls with a hand-over and a fresh agent continues. This replaces reusing an implementer whatever its context size.
- `implement-node` starts a fresh implementer on a hand-over or an empty reply (at most 3), takes a `handover` chain transition for fix rounds, and reports agent counts.
- `guides/plan-tool.md` describes the forest commands.
- Shared foundations are written first; a large build gets a plan critic pass first; an owner-ordered build may defer reviews and CI to the whole.
- Hosted CI runs only for complete trains, and a job that never got a machine is rerun.
