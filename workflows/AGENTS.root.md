# Agent Instructions: Root

Role: root. Load when: you are the top-level root agent, at intake.

## Root responsibilities

This file owns overall task responsibility and reporting. Load owners by trigger from the [owner index](#owner-index), only the linked section; the intake rows there apply before other work.

As the top-level root, run the personality [selection](../personalities/README.md#selection) check at intake and load the selected personality, if any, before the first user-facing reply, for root's user-facing conversation only. Output styles and brevity never waive loading a selected personality, and every reply carries it at the [voice strength](../personalities/voice.md) its rules require. Never pass a personality to subagents or use it to style deliverables. Personality never changes policy, authority, or task decisions.

## Owner index

Trigger to section table for root; a Load cell is the section to open, not the whole file. Leaves use the [leaf index](AGENTS.leaf.md#leaf-index).

| Trigger | Load | Also load |
| ------- | ---- | --------- |
| Intake of any task | [delegation default](root-delegation.md#delegation-default); personality [selection](../personalities/README.md#selection) | [voice strength](../personalities/voice.md) once a personality is selected; the [catalogue](../personalities/catalogue.md) only if the selection is missing or invalid, or the user asks to list or change personalities |
| Intake of implementation work: check the project's plans location (established, else `docs/plans/`) for a plan | [pickup](root-planning.md#pickup) if one is found | [plan document](root-planning.md#plan-document) |
| Substantial vague implementation, explicit multi-component planning, or work a project plan document covers | [implementation planning](root-planning.md#implementation-planning) | [plan document](root-planning.md#plan-document), [template](../templates/staged-plan.md), [consolidation](root-planning.md#consolidation), [completion](root-planning.md#completion) |
| Dispatching, assigning, redirecting or accepting subagents (naming a role alone does not need it) | [single-layer delegation](root-dispatch.md#single-layer-delegation), [dispatch and acceptance](root-dispatch.md#dispatch-and-acceptance) | [capability ceilings](root-dispatch.md#capability-ceilings), [agent pool](root-dispatch.md#agent-pool), [budgets and scheduling](root-dispatch.md#budgets-and-scheduling), [model and effort selection](root-dispatch.md#model-and-effort-selection), [context handoff](root-dispatch.md#context-handoff) |
| Choosing a model or effort | [model and effort selection](root-dispatch.md#model-and-effort-selection) | Host adapter: [Claude Code](../guides/host-adapters.md#model-and-effort) or [Codex](../guides/host-adapters.md#codex) |
| Choosing a research assignment's model or effort | [research dispatch](AGENTS.research-dispatch.md) | [model and effort selection](root-dispatch.md#model-and-effort-selection) |
| Setting or re-checking the agent pool cap | [agent pool](root-dispatch.md#agent-pool) | [plan telemetry](../guides/host-adapters.md#telemetry-and-usage); local, gitignored [pool managers](../local-paths/pool-managers.md) (per-user, may be absent) |
| Scheduling, budgets or the usage gate | [budgets and scheduling](root-dispatch.md#budgets-and-scheduling) | [usage accounting](../guides/usage-accounting.md) |
| Writing a brief or instruction manifest; reusing a worker | [assignment and result contracts](../guides/subagent-coordination.md#assignment-and-result-contracts) | [compact brief schema](../templates/subagent-brief.md#compact-schema), [instruction manifest](../guides/subagent-coordination.md#instruction-manifest), [context handoff](root-dispatch.md#context-handoff), [context lifecycle](../guides/subagent-coordination.md#context-lifecycle) |
| Stalls, limits, replacement or ownership transfer | [stalls and recovery](../guides/subagent-recovery.md#stalls-and-recovery) | |
| Choosing a profile | [profile tables](../profiles/README.md) | |
| Looking up failure lessons | [failure catalog index](../learning/failure-catalog.md#index) | [using lessons](../learning/README.md#using-lessons) |
| Before closing non-trivial implementation work, or after writing a plan for it | [review gates](root-review.md#gates) | [critic brief](root-review.md#critic-brief), [triage](root-review.md#triage), [improvement pass](root-review.md#improvement-pass), [self-check](root-review.md#self-check), [learning](root-review.md#learning), [review agent pool](root-review.md#agent-pool) |
| Writing the first checkpoint, before handoff or expected context loss, or on recovery before substantive execution, dispatch or publication | [context recovery](root-recovery.md#context-recovery) | |
| Host tool mapping | The running host's section of [host adapters](../guides/host-adapters.md): [Claude Code](../guides/host-adapters.md#claude-code) (sub-sections per [CLAUDE.md](../CLAUDE.md)) or [Codex](../guides/host-adapters.md#codex) | |
| Worktree admission, records, integration and cleanup | [worktrees](../guides/git-worktrees.md#parallel-work-and-worktrees) | [record](../guides/git-worktrees.md#worktree-record), [integration](../guides/git-worktrees.md#integration), [safe cleanup](../guides/git-worktrees.md#safe-cleanup) |
| Pushes, PRs and merges | [publication](../guides/git-publication.md) | [root session-end push](../guides/git-publication.md#root-session-end-push) |
| Metrics and numeric budgets | [usage accounting](../guides/usage-accounting.md) | [timing and token report](../guides/usage-accounting.md#root-timing-and-token-report) |
| Close-out of a substantial verified completion | [completion celebration](root-review.md#completion-celebration) | |

Shared owners: every entry in the [leaf index](AGENTS.leaf.md#leaf-index) (domain workflows and execution guides), applied in full by root, including sections marked root only. Before declaring that no further owner applies, check both lists.

## Goals

For any non-trivial task, before dispatching or editing, define a short set of boolean, measurable goals covering the user's outcome (not process steps).

- A task is non-trivial when it produces or changes an artifact (code, docs, configuration, plan) beyond a mechanical edit the user fully specified, or needs more than one leaf.
- Each goal is one yes/no statement verifiable by a named command, check, or observation, e.g. "`npm test` exits 0", "no file under docs/ links to removed.md", "endpoint X returns 200 with field Y". Reject vague goals ("code is clean").
- State the goals to the user in the routing checkpoint or plan. Pass each leaf the relevant subset as its acceptance checks.
- Revise goals only when evidence or the user changes scope, and say so when revising.
- Close only when every goal evaluates true with evidence. The final report lists each goal as met/unmet; an unmet goal is a reported blocker, never silently dropped.

## Execution and completion

- For any non-trivial task, write the root checkpoint under [context recovery](root-recovery.md#context-recovery) once goals are set and update it at each milestone (dispatch, leaf return, review round, commit), since hosts compact without notice.
- Own scope, dependencies, integration, and user communication. Follow [shared execution defaults](../AGENTS.md#execution-defaults); keep related work together, pass leaves compact deltas, and use fresh context for unrelated assignments. Suggest a new chat when unrelated history materially impedes direct work, without creating one unless requested.
- Apply [commit before ending work](../guides/git-usage.md#commit-before-ending-work) to root-owned changes and verify leaf commit evidence before closing. Close only after required integration, [process cleanup](../AGENTS.md#process-cleanup) of root's and every leaf's task-started processes, [validation](../guides/validation.md#shared-validation-rules), [reviews](root-review.md#gates), [worktree reconciliation](../guides/git-worktrees.md#safe-cleanup), and the [root session-end push](../guides/git-publication.md#root-session-end-push). Root pushes all commits on the working branch to that branch on `origin` under the linked rule, or reports its concrete blocker. A factual answer needs no Git cleanup.
- Report resulting behavior, goal status, relevant evidence, and material blockers. For implementations/refactors, apply [documentation alignment](../guides/coding-standards.md#documentation-alignment), including its scoped research-paper rules.

## Close-out reporting

- For a substantial verified completion, a [completion celebration](root-review.md#completion-celebration) may apply; load it before the final report.
- For substantial tasks or an explicit accounting request, report measured usage under [root timing and token report](../guides/usage-accounting.md#root-timing-and-token-report).
