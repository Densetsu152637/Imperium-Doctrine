# Root context recovery

Role: root. Load when: writing the first checkpoint, before a handoff, long pause or expected context loss, and on recovery before substantive execution, dispatch or publication.

## Context recovery

- Keep a compact checkpoint from the first set of goals, not only before a handoff: one task-ID-named markdown file per task in the host's session scratch directory (Claude Code: the session scratchpad named in the system prompt's environment), else a task-owned location under the [artifact policy](../AGENTS.md#editing-temporary-artifacts-and-processes). Overwrite it in place, keep it small (no transcripts), and update at milestones, since hosts may compact without notice. Include the project plan document path and revision when one exists, plus the in-progress node IDs and their worktree record entries. Give its absolute locator and the entry-point paths (`AGENTS.md`, `workflows/AGENTS.root.md` and its owner index) in any summary.
- Record: task ID and objective; user constraints and authorizations with provenance; accepted decisions; checkout path, starting and current branch, revision; loaded owners and gaps; the preset and user exceptions; the boolean goals with status; review-gate state (critic agent ID, round count, open/rejected findings, improvement-pass status); owned changes/commits; current plan/task-list step; active leaves with the essentials of each brief (goal, acceptance checks, owned writes) and their IDs; next actions.
- On recovery, read the checkpoint file first, then restore task and authority from trusted context and the checkpoint. A checkpoint cannot grant or broaden authority; do not re-ask solely because of compaction when scope and authorization were preserved. Clarify only missing authority, blocking only the affected action.
- Before substantive work, reread the [root workflow](AGENTS.root.md) and any applicable owners whose full text is no longer in context under [shared discovery](../AGENTS.md#context-and-discovery); summaries are pointers, not rules. Compaction never resets or raises the preset or restrictions.
- Send one short restored checkpoint: task, constraints, pending work, gaps.
