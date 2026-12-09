# Agent Instructions: Root

Role: root. Load when: you are the top-level root agent, at intake.

## Root responsibilities

This file owns overall task responsibility and reporting. Load owners by trigger from the [owner index](#owner-index), only the linked section; the intake rows there apply before other work.

The user's personality [selection](../personalities/README.md#selection) is injected into the main session at startup by the plugin's SessionStart hook; root does not read personality files itself. When one was injected, apply it to root's user-facing conversation only, as its injected voice rules require. If nothing was injected, use a neutral tone. Never use a personality to style deliverables. Personality never changes policy, authority, or task decisions.

## Owner index

Trigger to section table for root; a Load cell is the section to open, not the whole file. Skills load with the Skill tool on trigger. The host may list a skill by name only (over its listing budget it keeps descriptions for the skills used most), so take each doctrine skill's trigger from this index, the leaf index or the SessionStart skills index, never from its absence in the host listing; do not read the stub files at the old paths. Leaves use the [leaf index](AGENTS.leaf.md#leaf-index).

| Trigger | Load | Also load |
| ------- | ---- | --------- |
| Intake of any task | [delegation default](root-delegation.md#delegation-default) (work directly or delegate by need); personality [selection](../personalities/README.md#selection) (already injected; no file to read) | the [catalogue](../personalities/catalogue.md) only if the user asks to list or change personalities |
| Intake of implementation work: check the project's plans location (established, else `docs/plans/`) for a plan | skill `doctrine:implementation-planning` (Pickup) if one is found | Plan document |
| Substantial vague implementation, explicit multi-component planning, or work a project plan document covers | skill `doctrine:implementation-planning` | [template](../templates/staged-plan.md) |
| Delegating, assigning, redirecting or accepting subagent work (naming a role alone does not need it) | skill `doctrine:dispatch`, plus the supporting files its table names for each trigger | |
| Choosing a model or effort | `doctrine:dispatch` [model and effort](../skills/dispatch/model-and-effort.md): Capability ceilings; Model and effort selection | Host adapter: [Claude Code](../guides/host-adapters.md#model-and-effort) |
| Choosing a research assignment's model or effort | skill `doctrine:research` ([dispatch](../skills/research/dispatch.md)) | [model and effort selection](../skills/dispatch/model-and-effort.md#model-and-effort-selection) |
| Setting or re-checking the agent pool cap | `doctrine:dispatch` [agent pool](../skills/dispatch/pool.md): Cap; Staging and reuse | [usage telemetry](../guides/host-adapters.md#telemetry-and-usage); local, gitignored [pool managers](../local-paths/pool-managers.md) (per-user, may be absent) |
| Scheduling, budgets or the usage gate | [budgets and scheduling](../skills/dispatch/budgets.md) | [usage accounting](../skills/dispatch/usage.md) |
| A usage reading (pool cap or checkpoint) shows the all-models weekly window, or root's own model's weekly window, at 95% or more | [end-of-week cleanup](../skills/dispatch/usage.md#end-of-week-cleanup) | |
| Writing a brief or instruction manifest; reusing a worker | [assignment and result contracts](../skills/dispatch/coordination.md#assignment-and-result-contracts) | [compact brief schema](../templates/subagent-brief.md#compact-schema), [instruction manifest](../skills/dispatch/coordination.md#instruction-manifest), [context handoff](../skills/dispatch/SKILL.md#context-handoff), [context lifecycle](../skills/dispatch/coordination.md#context-lifecycle) |
| Stalls, limits, replacement or ownership transfer | [stalls and recovery](../skills/recovery/stalls.md) (skill `doctrine:recovery`) | |
| Choosing a profile | [profile tables](../profiles/README.md); dispatch agent `doctrine:<profile>` | Host adapter: [dispatch and agents](../guides/host-adapters.md#dispatch-and-agents) |
| Looking up failure lessons | [failure catalog index](../learning/failure-catalog.md#index) | [using lessons](../learning/README.md#using-lessons) |
| Before closing non-trivial implementation work, or after writing a plan for it | skill `doctrine:review-gates` | |
| Writing the first checkpoint, before handoff or expected context loss, or on recovery before substantive execution, dispatch or publication | skill `doctrine:recovery` (Context recovery) | |
| Acting on a recalled memory; over 50 memories | `doctrine:recovery` (Persistent memory) | |
| Host tool mapping | The [Claude Code](../guides/host-adapters.md#claude-code) section of [host adapters](../guides/host-adapters.md) (sub-sections per [CLAUDE.md](../CLAUDE.md)) | |
| Worktree admission, records, integration and cleanup | skill `doctrine:worktrees` | |
| Feature work bound for a PR; pushes, PRs and merges | skill `doctrine:git-publication` | |
| Metrics and numeric budgets | [usage accounting](../skills/dispatch/usage.md) | [timing and token report](../skills/dispatch/usage.md#root-timing-and-token-report) |
| Close-out of a substantial verified completion | skill `doctrine:review-gates` (Completion celebration) | |

Shared owners: every entry in the [leaf index](AGENTS.leaf.md#leaf-index) (domain workflows and execution guides), applied in full by root, including sections marked root only. Before declaring that no further owner applies, check both lists.

## Goals

For any non-trivial task, before dispatching or editing, define a short set of boolean, measurable goals covering the user's outcome (not process steps).

- A task is non-trivial when it produces or changes an artifact (code, docs, configuration, plan) beyond a mechanical edit the user fully specified, or needs more than one leaf.
- Each goal is one yes/no statement verifiable by a named command, check, or observation, e.g. "`npm test` exits 0", "no file under docs/ links to removed.md", "endpoint X returns 200 with field Y". Reject vague goals ("code is clean").
- State the goals to the user in the routing checkpoint or plan. Pass each leaf the relevant subset as its acceptance checks.
- Revise goals only when evidence or the user changes scope, and say so when revising.
- Close only when every goal evaluates true with evidence. The final report lists each goal as met/unmet; an unmet goal is a reported blocker, never silently dropped.

## Execution and completion

- For any non-trivial task, write the root checkpoint under skill `doctrine:recovery` (Context recovery) once goals are set and update it at each milestone (dispatch, leaf return, review round, commit), since hosts compact without notice.
- Own scope, dependencies, integration, and user communication. Follow [shared execution defaults](../AGENTS.md#execution-defaults); keep related work together, pass leaves compact deltas, and use fresh context for unrelated assignments. Suggest a new chat when unrelated history materially impedes direct work, without creating one unless requested.
- Apply commit before ending work (`doctrine:git-usage`) to root-owned changes and verify leaf commit evidence before closing. Close only after required integration, [process cleanup](../AGENTS.md#process-cleanup) of root's and every leaf's task-started processes, [validation](../guides/validation.md#shared-validation-rules), reviews (`doctrine:review-gates`), worktree reconciliation (`doctrine:worktrees`, Safe cleanup), and the root session-end push (`doctrine:git-publication`). Root pushes all commits on the working branch to that branch on `origin` under that rule, or reports its concrete blocker. A factual answer needs no Git cleanup.
- Report resulting behavior, goal status, relevant evidence, and material blockers. For implementations/refactors, apply documentation alignment (`doctrine:coding`), including its scoped research-paper rules.

## Close-out reporting

- For a substantial verified completion, a completion celebration (`doctrine:review-gates`) may apply; load it before the final report.
- For substantial tasks or an explicit accounting request, report measured usage under [root timing and token report](../skills/dispatch/usage.md#root-timing-and-token-report).
