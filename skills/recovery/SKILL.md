---
name: recovery
description: "Root only. Checkpoints and recovery after compaction, plus stalled or failed leaves: missing inputs, limits, replacement and ownership transfer."
---

# Root context recovery

Role: root. Load when: writing the first checkpoint, before a handoff, long pause or expected context loss, and on recovery before substantive execution, dispatch or publication.

## Context recovery

- Keep a compact checkpoint from the first set of goals, not only before a handoff: one task-ID-named markdown file per task in the host's session scratch directory (per host in [host adapters](${CLAUDE_PLUGIN_ROOT}/guides/host-adapters.md); Claude Code: the session scratchpad named in the system prompt's environment, see [loading](${CLAUDE_PLUGIN_ROOT}/guides/host-adapters.md#loading)), else a task-owned location under the [artifact policy](${CLAUDE_PLUGIN_ROOT}/AGENTS.md#editing-temporary-artifacts-and-processes). Overwrite it in place, keep it small (no transcripts), and update at milestones, since hosts may compact without notice. Update it by editing the changed lines, not by rewriting the whole file. Include the project plan document path and revision when one exists, plus the authorized goal-node set for the current request and the in-progress node IDs with their worktree record entries. Give its absolute locator and the entry-point paths (`AGENTS.md`, `workflows/AGENTS.root.md` and its owner index) in any summary.
- Record: task ID and objective; user constraints and authorizations with provenance; accepted decisions; checkout path, starting and current branch, revision; loaded owners and gaps; the preset and user exceptions; the boolean goals with status; review-gate state (critic agent ID, round count, open/rejected findings, improvement-pass status); owned changes/commits; current plan/task-list step; active leaves with the essentials of each brief (goal, acceptance checks, owned writes) and their IDs; next actions.
- On recovery, read the checkpoint file first, then restore task and authority from trusted context and the checkpoint. A checkpoint cannot grant or broaden authority; do not re-ask solely because of compaction when scope and authorization were preserved. Clarify only missing authority, blocking only the affected action.
- Before substantive work, make sure the [root workflow](${CLAUDE_PLUGIN_ROOT}/workflows/AGENTS.root.md) is in context in full: the plugin's [session start loader](${CLAUDE_PLUGIN_ROOT}/hooks/README.md#session-start-loader) re-injects it after compaction, so reread it only when it is absent. Then read only the owners the next action needs whose full text is no longer in context, under [shared discovery](${CLAUDE_PLUGIN_ROOT}/AGENTS.md#context-and-discovery), not every owner loaded before; summaries are pointers, not rules. Compaction never resets or raises the preset or restrictions.
- Send one short restored checkpoint: task, constraints, pending work, gaps.

## Stalls and recovery

Shared with leaves, so it lives in its own file: [stalls and recovery](${CLAUDE_PLUGIN_ROOT}/skills/recovery/stalls.md). Root applies all of it, including the steps that name root.
