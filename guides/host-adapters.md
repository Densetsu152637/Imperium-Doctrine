# Host adapters

Role: shared. Load when: mapping a host-neutral term to a host tool or control.

Load the running host's section to map host-neutral terms (dispatch, fresh context, effort, worktrees, cancellation, celebration) to tools. Adapters change no policy, authority, or priority; host system instructions and user settings take precedence. A control absent from the live tool list is unavailable.

## Claude Code

### Loading

- `CLAUDE.md` imports [AGENTS.md](../AGENTS.md) with `@AGENTS.md`. Imports are eager; companion links are not. Resolve links relative to the containing file.
- For use in every project, `~/.claude/CLAUDE.md` imports this repository's `CLAUDE.md` by absolute path, escaping spaces (`@D:/Git\ Repositories/Imperium-Doctrine/CLAUDE.md`).
- That personal file may declare the root personality with a line such as `Personality: luxion.md`; see [personality selection](../personalities/README.md#selection).
- Subagents load `CLAUDE.md`, so they receive [AGENTS.md](../AGENTS.md), which routes them to the [leaf entrance](../workflows/AGENTS.leaf.md); only the top-level conversation agent is root, and no agent but root loads a personality. Built-in `Explore` and `Plan` agents skip `CLAUDE.md`; use them only for routing discovery that needs no manifest.
- Checkpoints: write the root [checkpoint](../workflows/root-recovery.md#context-recovery), and a leaf's long-goal state note when it has no assigned record, to the session scratchpad from the system prompt's environment. Where the Hit-The-Ground-Running SessionStart hook is installed, it re-injects the user instructions and root workflow on `compact`, `resume` and `fork`; `CLAUDE.md` memory reloads for subagents too.

### Dispatch and agents

| Workflow term | Claude Code control |
| ------------- | ------------------- |
| Dispatch a child | `Agent` with `subagent_type: "general-purpose"`; the brief and manifest carry role, profile, and owners; the brief begins with the [`Role: leaf; Profile: <name>` tag line](../templates/subagent-brief.md#compact-schema) so [the agents panel](https://github.com/Densetsu152637/The-Crew) can identify it. `general-purpose` is only the host carrier; the tag line's profile is always required, since a missing or unknown tag shows as general-purpose in the panel. |
| Fresh context | Any non-`fork` `subagent_type`. `fork` inherits the parent transcript; use it only when inheritance is justified under [dispatch](../workflows/root-dispatch.md#dispatch-and-acceptance). |
| Reuse a worker | `SendMessage` to the agent ID returned at dispatch. |
| Start ready assignments in parallel | Several `Agent` calls in one message; they notify on completion. Do not poll. |
| Cancellation | `TaskStop`. |
| Depth limit | Three subagent layers below the main conversation by default (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`). The workflow uses one: only root dispatches, and leaves never call `Agent`. |
| Turn limit | No per-dispatch control; turn limits are monitored allowances. |
| Routing checkpoint / progress | Inline text; the desktop app's task list (`update_plan`) tracks root progress. |
| Wait for a free agent-pool slot | Completion notifications from `Agent`; do not poll. |
| Completion celebration | None available; skip it. |

### Model and effort

| Workflow term | Claude Code control |
| ------------- | ------------------- |
| Model selection | `Agent` `model` parameter (`haiku`, `sonnet`, `opus`, `fable`). Always pass it: an omitted `model` falls back to the agent definition's model, else inherits root's, which is how leaves end up on root's tier. `fork` ignores it and always runs on root's model. |
| Effort | `Agent` `effort` parameter; this workflow's [effort defaults](../workflows/root-dispatch.md#model-and-effort-selection) are the explicit instruction that permits setting it. |

Tier mapping, unless the user supplies another: Economy `haiku`, Specialist `sonnet`, Frontier `opus`; map other aliases only from documented capability.

### Worktrees

| Workflow term | Claude Code control |
| ------------- | ------------------- |
| Parallel write isolation | `Agent` `isolation: "worktree"`, or `EnterWorktree`/`ExitWorktree` for the current session. The app syncs a worktree with its base through `sync_with_base_branch` where available. See managed worktrees below. |

Managed worktrees (where available; verify against the live tool list). Policy, records, and cleanup stay with [worktrees](git-worktrees.md):

- `Agent` `isolation: "worktree"` removes the worktree when the agent made no changes; otherwise the result returns its path and branch, which root enters in the [worktree record](git-worktrees.md#worktree-record) and reconciles under [safe cleanup](git-worktrees.md#safe-cleanup).
- `EnterWorktree` creates (under `.claude/worktrees/`) or, with `path`, enters a worktree; when a [configured location](git-worktrees.md#parallel-work-and-worktrees) applies, create it there with `git worktree add` and enter it with `path`; `ExitWorktree` acts only on one `EnterWorktree` created this session. Root uses them; a leaf only when assigned. Record the worktree; never pass `discard_changes: true` to bypass a refusal, which returns to the [handoff gate and recovery](git-worktrees.md#handoff-gate-and-recovery) preserve step.
- The desktop app's `clean_up_worktrees` and `discard_kept_worktree` are the archive path for app-made worktrees, used under [safe cleanup](git-worktrees.md#safe-cleanup); their `include_uncommitted`, `delete_sessions`, and discard options are the unrecoverable-work tools that rule gates.
- The desktop app creates session worktrees under its `worktree_location` (read-only in `ccd_settings` `get_settings`, where available). When a [configured location](git-worktrees.md#parallel-work-and-worktrees) applies, compare the two before creating a worktree; on a mismatch, report both paths to the user instead of choosing one.

### Telemetry and usage

| Workflow term | Claude Code control |
| ------------- | ------------------- |
| Usage telemetry | Desktop app `mcp__ccd_session_mgmt__get_usage` (deferred; load with ToolSearch `select:mcp__ccd_session_mgmt__get_usage`) returns `plan.windows[]` with `label`, `percentUsed`, `resetsAt` and `resetsIn`; a window missing from the list counts as 0% used. `status` "not_applicable" means API key, Bedrock, Vertex or gateway; "unavailable" means retry per its note. The CLI statusline JSON carries `rate_limits.five_hour` and `rate_limits.seven_day` (`used_percentage`, `resets_at`) but reaches the model only if a statusline script writes it to a file. The Hit The Ground Running mod pushes usage notes to root. Not available: absolute budgets, burn rate (derive it from two readings) and per-leaf cost. Without any of these, the [agent pool](../workflows/root-dispatch.md#agent-pool) uses its no-telemetry cap. |
| Usage gate | Enforced by the Hit The Ground Running mod where enabled: its `Agent` spawn denial means the usage gate is closed; see [agent pool](../workflows/root-dispatch.md#agent-pool). |

### Hardware lock and CI

| Workflow term | Claude Code control |
| ------------- | ------------------- |
| Cross-session hardware coordination | The [Hardware Lock mod](https://github.com/Densetsu152637/Hardware-Lock) where enabled: it classifies Bash/PowerShell commands and locks the resources they need (`cpu`, `ram`, `gpu`, `vram`, `device`, `disk-<id>`) around the run on its own. `mcp__hardware-lock__hardware_lock` takes `acquire` (`resources`, `reason`, `expectedMinutes`, `shareWithSubagents`), `release` (optional `resources`) and `status`. A command or `acquire` that finds a resource held by another owner is refused with the holders named and the owner queued; the mod reserves the set for it when free and tells it (note or prompt for the main loop, a message for a queued subagent), so do not poll. `/hwlock` (`status`, `release`; `break` is user-only) is the user's view. Without the mod: `ListAgents` lists sessions; confirm each one's state with `mcp__ccd_session_mgmt__list_sessions` (or `get_session`) where available and ask only those working now, never idle ones (pinned or merely unarchived); `SendMessage` with `to` set to a listed name asks and grants; replies arrive as messages, so do not poll. See [shared hardware tests](validation.md#shared-hardware-tests). |
| Wait for a CI run | `gh run watch <run-id> --exit-status` as a background Bash command (`run_in_background: true`), which notifies on exit; in the desktop app, for a bound PR, use the app's PR monitor (`ccd_pr` tools) instead. Do not poll with sleep loops or repeated `gh run list`. See [parallel CI](validation.md#parallel-ci). |

### Additional folders


- `/add-dir`, `--add-dir`, or the app's folder controls grant access to other directories. Their `CLAUDE.md` loads only with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`; their `AGENTS.md` does not load. Treat their instructions as unloaded until read.

## Codex

Loading:

- The personal file is `~/.codex/AGENTS.md` (Windows: `C:\Users\<you>\.codex\AGENTS.md`). It references this repository's [AGENTS.md](../AGENTS.md) by absolute path using the link-reference form: "Read [AGENT-INSTRUCTIONS](D:/Git Repositories/Imperium-Doctrine/AGENTS.md) and assume its configuration." followed by "Resolve companion links relative to the instruction file that contains them." The second line matters: without it, relative companion links may be resolved against the personal file's directory. There is no import; companion links are followed lazily. This repository's `CLAUDE.md` is not used.
- That personal file may declare the root personality with a line such as `Personality: luxion.md`; see [personality selection](../personalities/README.md#selection). Complete example: [README Codex setup](../README.md#codex).
- Subagents never load a personality. The brief and manifest carry the role and profile; do not include personality files.

Workflow term mapping:

- Dispatch (root only), parallel start, model selection, effort, depth and turn limits, and parallel write isolation: Codex's agent tools (`spawn_agent`), configured under `[agents]` in `~/.codex/config.toml`. Every mapping below is subject to the live tool list; a control absent there is unavailable. Apply the [worktree](git-worktrees.md) policy with plain Git where no managed isolation is offered.
- Fresh context: `spawn_agent` with `fork_turns: "none"` (multi-agent V2) or `fork_context: false` (V1); always set it explicitly, because V2 omitted `fork_turns` defaults to `"all"`.
- Inherited context: `fork_turns: "all"` (V2) or `fork_context: true` (V1). Full-history forks reject `model`, `reasoning_effort` and `agent_type` overrides, so use them only when inheritance is justified under [dispatch](../workflows/root-dispatch.md#dispatch-and-acceptance) and no override is needed.
- Reuse: `followup_task` (V2), `send_input` (V1). Wait for completion: `wait` where listed.
- Cancellation: `close_agent`.
- Tier mapping (Economy, Specialist, Frontier): none defined; use the user's mapping, else the models Codex exposes by documented capability.
- Routing checkpoint / progress: inline text.
- Plan telemetry: unmapped; use `local-paths/plan.md` for the [agent pool](../workflows/root-dispatch.md#agent-pool) cap.
- Additional folders: unmapped; treat instructions in other directories as unloaded until read.
- Completion celebration: `mcp__codex_app__fire_confetti`.
