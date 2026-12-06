# Subagent result record

Role: shared. Load when: returning a result or choosing a result form.

Owns result fields; leaves return them under the [leaf return](../workflows/AGENTS.leaf.md#execution-and-return), and root chooses compact or expanded under coordination (skill `doctrine:dispatch`).

Lifecycle values: `in progress | ready for review | accepted | blocked | cancelled`. A leaf returns only `ready for review` or `blocked`; root alone records `accepted`.

## Compact schema

A result is the fenced `json` block, as the last block of the report, preceded by at most 150 words of prose for a human (deliverables linked rather than copied). The block must match [`subagent-result.schema.json`](subagent-result.schema.json) (id `doctrine-result/1`); a plugin hook validates it and re-prompts once when it is missing or invalid, or when the prose (all text outside the block) exceeds 1,200 characters. Longer evidence goes in a file named by `details`, which root opens only on need.

The prose states the changes and tested revision. For an owned worktree, include the handoff gate (`doctrine:worktrees`) evidence and, if retained, its path, cleanup owner and condition.

Fields (all required unless marked optional):

- `schema`: the constant `doctrine-result/1`.
- `task_id`: the assigned task ID.
- `status`: `ready for review` or `blocked`.
- `verdicts`: at least one `{goal, pass, evidence}`, one per assigned goal or check. `pass` is `true` or `false`; `null` means unverified. `evidence` names the check, exit status and decisive output or locator.
- `commits`: commit SHAs (7 to 40 hex characters); `[]` for read-only work.
- `paths`: artifact paths changed or produced.
- `next_action`: `{action, owner}` with `owner` one of `root`, `leaf`, `user`, `none`.
- `lessons`: at most 5 `{trigger, lesson, evidence?}` (trigger up to 200 characters, lesson up to 500, evidence up to 300); `[]` when none. Only reusable lessons; these become lesson candidates.
- `loading` (optional): the loading checkpoint, as one string.
- `gaps` (optional): later reads, coverage gaps and material limitations.
- `processes` (optional): processes still running, with ID and who stops them.
- `details` (optional): absolute path of a file holding longer evidence, logs or expanded fields, outside the deliverables; root reads it only when a verdict, gap or acceptance check needs it.

Example:

```json
{
  "schema": "doctrine-result/1",
  "task_id": "N4",
  "status": "ready for review",
  "verdicts": [
    { "goal": "Template example validates against the schema", "pass": true, "evidence": "node check, exit 0" },
    { "goal": "Links resolve", "pass": null, "evidence": "not run; no checker yet" }
  ],
  "commits": ["a1b2c3d"],
  "paths": ["templates/subagent-result.md"],
  "next_action": { "action": "Review and merge", "owner": "root" },
  "lessons": [
    { "trigger": "Editing a template that other files link into", "lesson": "Grep inbound links before renaming headings.", "evidence": "grep over repo" }
  ],
  "loading": "manifest owners loaded; no extra reads",
  "gaps": [],
  "processes": []
}
```

## Expanded schema

For expanded handoffs, also load [additional fields](subagent-result-expanded.md).
