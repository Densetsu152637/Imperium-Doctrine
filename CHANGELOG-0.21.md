# Changelog 0.21

Earlier releases appear in [CHANGELOG-0.20.md](CHANGELOG-0.20.md).

### 0.21.0

For users, in short:

#### 1. Forests: one pull request, one implementer, one critic

Related plan nodes can now be grouped into a forest. A forest is one pull request with one implementer and one critic, and each node is one part of it. Forests need Imperium-Tools 0.5.0. Older versions keep working: a node without a forest is a forest of one, so single nodes run as before.

#### 2. At most 128 tool calls per agent, then a hand-over

An agent stops at 128 tool calls. It commits its work and hands over what is done, what is open and what comes next. A fresh agent then continues in the same worktree. Until 0.20.0 the same implementer was reused whatever its context size. The reason, measured over 3,748 agents: the cost of a step rises slowly up to about 128 steps and steeply after that, and the 7 % of agents with 150 or more steps caused 48 % of the token cost.

#### 3. Foundations first, and a check of the whole plan before large builds

Shared foundations are written first, so that the work that depends on them starts from finished ground. Before a large build, an independent critic checks the whole plan: edges, sizes, and whether each forest can be merged on its own.

#### 4. Builds without reviews only on the owner's explicit order

A build normally gets its reviews for each forest, and CI on the complete train. Only when the owner explicitly orders it can reviews and CI be deferred to the whole build.

#### 5. Hosted CI for complete trains only

Hosted CI runs for complete release trains, not for each step. A job that never got a machine is rerun.

#### 6. Changes for existing users

- The plan tool gains forest commands; see `guides/plan-tool.md`.
- Nothing is needed to keep single-node workflows running.

#### Changed

- A plan is a graph of forests: one forest is one pull request with one implementer and one critic, and a node is one part of it. `implement-node` takes `forest`, `swarm-roadmap` runs nodes that name one `forest` as one unit and lets forests share a file up to `shareLimit` (default 3). Forests need Imperium-Tools 0.5.0; otherwise a node is a forest of one.
- An agent stops at 128 tool calls with a hand-over and a fresh agent continues. This replaces reusing an implementer whatever its context size. The reason, measured over 3,748 agents: the cost of a step rises slowly up to about 128 steps and steeply after that; the 7 % of agents with 150 or more steps caused 48 % of the token cost.
- `implement-node` starts a fresh implementer on a hand-over or an empty reply (at most 3), takes a `handover` chain transition for fix rounds, and reports agent counts.
- `guides/plan-tool.md` describes the forest commands.
- Shared foundations are written first; a large build gets a plan critic pass first; an owner-ordered build may defer reviews and CI to the whole.
- Hosted CI runs only for complete trains, and a job that never got a machine is rerun.
