# Subagent result record

Role: shared. Load when: returning a result or choosing a result form.

Owns result fields; leaves return them under the [leaf return](../workflows/AGENTS.leaf.md#execution-and-return), and root chooses compact or expanded under [coordination](../guides/subagent-coordination.md#assignment-and-result-contracts).

Lifecycle values: `in progress | ready for review | accepted | blocked | cancelled`

## Compact schema

```text
Task ID; status; result/artifact paths and stable revision:
Acceptance verdicts (each assigned goal/check true or false) with check/procedure, exit status and decisive evidence:
Loading checkpoint reference; later reads/gaps and material limitations:
Required next action/owner; writes stopped, outstanding processes/cleanup, if applicable:
Candidate reusable lessons, if any:
```

State changes and the tested revision. For an owned worktree, include the [handoff gate](../guides/git-worktrees.md#handoff-gate-and-recovery) evidence and, if retained, its path, cleanup owner and condition. Keep handoff metadata short (about 200 words) without truncating acceptance coverage; link artifacts rather than copying, and return the deliverable once.

## Expanded schema

For expanded handoffs, also load [additional fields](subagent-result-expanded.md).
