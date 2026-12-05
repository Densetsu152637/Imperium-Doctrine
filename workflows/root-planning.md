# Root implementation planning

Root only: load for substantial vague implementation prompts or explicit multi-component planning, including planning-only work, and at intake for implementation work when the project has a plan document covering the request ([pickup](#pickup)). Workers receive their node excerpt and the plan document path; they do not load this file.

## Implementation planning

Root performs only minimal routing discovery, then delegates substantive analysis and design (discovery may be delegated first), and integrates the results into a dependency-graph plan document proportional to the task, detailed enough that implementation agents need not repeat design work.

- Define the [goals](AGENTS.root.md#goals) first and record them in the plan, with intended outcome, scope, assumptions, and relevant paths. Delegate resolution of substantive implementation decisions and interfaces.
- The plan of record is a [plan document](#plan-document) in the consuming project, not commentary or the host task list. Built-in planning/progress APIs track progress only. Do not enter a mode requiring a separate approval turn merely to record the plan.
- Plan as a dependency graph (DAG) of work nodes, not a numbered sequence: assign each node ownership, deliverables, and acceptance checks drawn from the goals, and add an edge only for a hard dependency. Pass each agent its node excerpt, the plan document path and revision, and assumptions through the [assignment contract](../guides/subagent-coordination.md#assignment-and-result-contracts).
- Hard dependencies only: a node depends on another when it consumes that node's output, interface or decision, or when both would write the same owned paths (add an edge or merge them). No edges for convenience or presentation order. The graph must be acyclic; a cycle means the split is wrong, so merge the nodes or extract the shared contract into its own upstream node.
- Ready is derived, not stored: a `pending` node whose dependencies are all `done`. Root dispatches the whole ready set in parallel within the [agent pool](root-dispatch.md#agent-pool) cap and, whenever a node finishes, recomputes the ready set and starts newly ready nodes immediately, with no wave barriers. When slots are scarce, prefer nodes on the critical path (longest dependency chain to the goals), then nodes that unblock the most dependents.
- Make integration points explicit join nodes that depend on the streams they combine; acceptance checks spanning streams belong to the join node.
- Split a node too large for one leaf into sub-nodes in the same graph; its dependents then depend on the relevant sub-nodes or a join node. Roadmap-scale items may stay coarse nodes and be refined into sub-nodes when they become near-ready.
- An ordinary plan is ready to execute under the user's existing authorization: implement or delegate authorized nodes in the same turn, updating the document as each completes; nodes left incomplete stay documented for future agents. Planning-only work ends with the committed plan document. This is not actual user approval and does not bypass higher-priority instructions, mandatory host approvals, or unanswered material clarification.
- When the [plan gate](root-review.md#gates) triggers, the plan passes it before implementation nodes are dispatched.
- Infer routine reversible choices; ask only for blocking missing scope, information, or authority, and continue independent authorized work. Revise the plan, goals (stating the revision), and affected briefs when material evidence changes decisions, dependencies, or acceptance.

## Plan document

- Location: the project's established plans location if any, else `docs/plans/<topic-slug>.md`. One document per workstream or topic, not per session. Use the [dependency-graph plan template](../templates/staged-plan.md).
- Nodes are the work items, each executable and resumable by a fresh agent with no conversation history: a stable short ID (`N1` or a slug) that is never renumbered or reused, objective, `Depends on:` (node IDs or `none`, each edge optionally noting the interface, artifact or decision consumed), owned paths, acceptance checks (boolean goals with a verifying command), status (`pending` | `in progress` | `done` | `blocked`), outcome (commit SHA or evidence), and handoff notes (decisions, gotchas, open questions).
- A `## Dependency graph` section holds a Mermaid `graph TD` (or a plain edge list), the current ready set and the critical path. Node fields are authoritative: update the diagram with them and never let them disagree.
- Header: goals, scope and non-goals, assumptions, relevant paths, related docs, last-updated revision.
- Root (or the assigned plan owner) is the single writer. Workers report outcomes; root updates status and outcome at each node transition and commits the plan document with the task's commits under [git usage](../guides/git-usage.md#branches-and-commits).

## Consolidation

Before writing, search existing plan documents and related project docs (architecture or decision records, roadmap/TODO, `docs/`).

- If a plan already covers the scope, update it instead of creating another. Merge overlapping plans into one and replace or remove the redundant ones.
- Roadmap/TODO items become nodes with edges under the same hard-dependency rule; carry their order only as edges, not numbering.
- Link existing docs rather than duplicating their content.
- Resolve conflicts with existing docs explicitly: state which wins and update the stale one.

## Pickup

At intake for implementation work in a project, check the plan location for a plan covering the request. If found, resume instead of re-planning: re-verify the recorded state against the repo, compute the ready set, mark the nodes root starts `in progress` (all ready nodes up to the agent pool cap, not only the first), and consolidate any new scope as new nodes and edges in the same document.

## Completion

When every node is `done`, fold durable decisions and behavior into the project's lasting docs under [documentation alignment](../guides/coding-standards.md#documentation-alignment), then delete the plan document (git history keeps it) unless the project's convention keeps completed plans.
