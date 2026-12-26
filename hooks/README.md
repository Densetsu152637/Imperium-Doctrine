# Imperium Doctrine hooks

The plugin's hooks are in `hooks.json`; the scripts are plain Node (no dependencies) under `scripts/hooks/`, run in exec form as `node ${CLAUDE_PLUGIN_ROOT}/scripts/hooks/<name>.mjs`.

**These guards are best-effort.** The Bash and PowerShell guard matches command text; it cannot see aliases, scripts that run `git` internally, `cd` before a command, environment tricks, or commands built at run time. It lowers the chance of a mistake and gives a clear, prefixed reason when a rule is hit. It is not a security boundary. Every script except the git guard ([it fails closed](git-guard-limits.md)) and the [enabled worker policy](../skills/pursue/policy.md) (it denies what it cannot check) fails open: on any error, unreadable input or unknown scope it exits 0 with no output, so a hook bug never blocks work.

A subagent is recognised by a non-empty `agent_id` in the hook input. The main session (root) has none, so leaf-only rules never apply to it.

## Inspect hook declarations

On request, inspect the named host, scope and installed pack revision. Root reviews the result and routes changes to the owner. A leaf returns read-only evidence within its brief.

1. Use the [host registry and adapter](../hosts/README.md#adapter-documents) to find the manifest. Claude Code and Codex packages use `hooks/hooks.json`. Antigravity's `hooks.example.json` is a workspace template. An absent adapter or event mapping is `unsupported`.
2. Record declared ID, event, exact matcher, handler, arguments, purpose, data effects and opt-in. Without an ID, use the event, matcher, handler and arguments as the locator. If supplemental metadata is present, compare those fields with the installed declaration. Discard a stale description and name the changed fields. Use the handler documentation for its effects and mark undocumented effects unknown.
3. Record `observed enabled` or `observed disabled` only when authorized read-only host state identifies that entry in the named scope. For example, a trusted entry shown by the Codex hook panel for this workspace is host evidence. If the entry is missing or the evidence is only a package or template, record `unknown`. Evidence of invocation must identify the hook, event and scope.

### Launcher and event matching

Check interpreter and script separately against the host's declared arguments and available resolution evidence. A wrapper path alone leaves the interpreter unknown. Claude Code passes the script as a Node argument. Codex uses `node -e` and resolves it under `PLUGIN_ROOT`. Antigravity's template needs an absolute pack path. Report a conflicting launcher path or unresolved target as unverified. Use read-only evidence and leave launch to the host. In the Codex git guard declaration, `Bash` matches `PreToolUse` and `PowerShell` misses. Antigravity declares `run_command` instead. Trace apparent duplicates to the exact group and arguments before attributing repeated invocations. Two Claude Code startup entries for the same script but different part arguments are distinct. If a retained trace shows a timeout or unfinished observer, record the event and last outcome and return it to the hook owner for lifecycle diagnosis.

### Rule proposals and timing

Route a requested policy proposal through [capture-rule](../workflows/capture-rule.js) and consult the [owner override procedure](../guides/owner-overrides.md) for existing controls. Show the host, scope, event, matcher, outcomes for a match and a near miss, and the effects. Keep the draft disabled until explicit owner approval covers content and activation. One authorization can cover both. Read back any authorized change against that same declaration.

For [profiling](../skills/operations/performance.md#profiling), repeat a fixed synthetic corpus of matching, nonmatching and applicable lifecycle events on both revisions. Record OS, Node version, repeats, median and tail percentile with spread. Alternate revisions under the same conditions and separate startup and handler time if measurable. Changed outcomes, missing trials or incomparable environments leave the timing claim unverified.

## Rules

Deny reasons start with `DOCTRINE-DENY:<rule>:`. Ask-level rules deny leaves and never prompt root.

| Hook | Event and matcher | Rule | Applies to |
| ---- | ----------------- | ---- | ---------- |
| `git-guard.mjs` | PreToolUse `Bash\|PowerShell` | `force-push`: `push -f`, `--force`, `--force-with-lease[=..]`, `--force-if-includes`, any `+refspec` | everyone |
| | | `mirror-push`: `push --mirror` | everyone |
| | | `no-verify`: `--no-verify` on `commit`, `merge`, `push`, `rebase`, `pull` and `am` (for `pull`, `-n` is `--no-stat` and is allowed); `commit -n` incl. combined flags (`-nm`, `-anm`) | everyone |
| | | `hooks-path`: `git -c core.hooksPath=...` | everyone |
| | | `rewrite-pushed`: `commit --amend`, `rebase` (not `--continue/--abort/--skip/--quit/--edit-todo/--show-current-patch`; a plain `git rebase [<upstream>]` that only fast-forwards is allowed, with no positional the upstream is `@{u}`), `reset --hard/--soft/--mixed/--merge/--keep <ref>` (or a `~`/`^` ref), `filter-branch`, `filter-repo` (not `--analyze`), only when `git branch -r --contains HEAD` is non-empty and the target is not a fast-forward (`git merge-base --is-ancestor HEAD <target>` fails; a git error counts as a fast-forward) | everyone |
| | | `delete-ref`: `push --delete`, `-d`, `:branch` refspec (ask-level) | leaves denied by `leaf-push` |
| | | `publish`: `npm`/`pnpm`/`yarn publish`, `cargo publish`, `twine upload`, `gh release create`, `gh release edit --draft=false`, `git push` of tags (`--tags`, `--follow-tags`, `tag <name>`, a `refs/tags/`, version-like or local-tag source) (ask-level) | leaves denied |
| | | `infra-apply`: `terraform`/`tofu` `apply`/`destroy`, `pulumi` `up`/`update`/`destroy`, `kubectl` `apply`/`delete`/`replace`/`create`/`patch`, `helm` `install`/`upgrade`/`uninstall`/`rollback`, any target (ask-level). For both rules a `--dry-run` passes, not `=none`/`false`/`0` | leaves denied |
| | | `leaf-push`: `git push` except one feature-branch push, see [limits](git-guard-limits.md#leaf-pushes-and-pull-requests); always denied for a subagent: `git subtree push`, `git send-pack` and `git http-push` (`--force` or a `+refspec` on the last two is also `force-push`, `--mirror` is `mirror-push`), a git subcommand that is not builtin (an alias, `lfs`, `subtree`), `--exec-path=`, `git config` or `git -c` setting an alias, remote, url, include, credential or command key, and a git subcommand, global option, config write or subtree word the guard cannot read (an expansion, glob, brace list or splat) | subagents only |
| | | `leaf-pr`: `gh pr merge`, `gh pr ready`, non-draft `gh pr create` | subagents only |
| | | `intake`: `git commit` and `git push` before root intake, see [Intake gate](intake-gate.md) | root only |
| `intake-gate.mjs` | PreToolUse `Edit\|Write\|NotebookEdit` (`--mode pre`), PostToolUse `Read\|Grep` (`--mode post`) | `intake`: root edits and writes denied until it reads `workflows/root-delegation.md`, see [Intake gate](intake-gate.md) | root only |
| `leaf-guard.mjs` | PreToolUse `Agent\|Task` | `leaf-spawn`: subagents do not spawn agents | subagents only |
| `answer-guard.mjs` | PreToolUse `mcp__imperium__respond_permission\|mcp__imperium__answer_questions` | `root-answers`, see [Answer guard](answer-guard.md) | subagents only |
| `result-gate.mjs` | PreToolUse `SubagentHandback`, `SubagentStop` | `result-gate`: a workflow leaf hands back a pointer line to a valid result file in the [report inbox](report-inbox.md), or an inline report ending with a valid `doctrine-result/1` block after at most 1,200 characters of prose | workflow leaves only |
| `plan-guard.mjs` | Inside `git-guard.mjs` (also matched on `Monitor`) and `intake-gate.mjs --mode pre` (also matched on MCP file writers), Claude Code only; no process of its own | `plan-root`: the plan tool with `--as root` or `--branch-copy`; `plan-files`: a write inside a live plan; `plan-unreadable`: nothing readable to check, or the check failed. Inactive until a live plan exists ([plan tool](../guides/plan-tool.md#live-plan)) | subagents only |
| `skill-guard.mjs` | PreToolUse `Skill` | `root-only-skill`: a doctrine skill whose `SKILL.md` role-gate line says `Role: root` (today `implementation-planning`, `review-gates`, `recovery`, `git-publication`, `dispatch`, `pursue`, `swarm`), see [Skill guard](#skill-guard) | subagents only, critic included |
| `subagent-start.mjs` | SubagentStart `^doctrine:` | none: injects the leaf entrance, see [Leaf start](#leaf-start) | Doctrine plugin agents |
| `lesson-capture.mjs` | PostToolUse `SubagentHandback` | none (silent): appends the block's `lessons` (read through a pointer's file) to the candidates file | subagents |
| `prompt-reminder.mjs` | UserPromptSubmit | none: restates the intake rule per prompt, see [Intake gate](intake-gate.md) | main session |
| `session-start.mjs` | SessionStart `startup\|resume\|clear\|compact\|fork` | none: injects the personality (root only), the [work ledger](../scripts/README.md#ledger) summary, the root workflow, an instructions note and a skills index, see [Session start loader](#session-start-loader) | main session |
| `pre-compact.mjs` | PreCompact `manual\|auto` | none: prints compaction instructions, see [Context flush and output trim](#context-flush-and-output-trim) | main session and subagents |
| `output-trim.mjs` | PostToolUse `Bash\|PowerShell` | none: trims oversized command output, see [Context flush and output trim](#context-flush-and-output-trim) | main session and subagents |
| `pursue-policy.mjs` | PreToolUse `Agent\|Task\|SendMessage` and Imperium start and send | optional [Pursue rules](../skills/pursue/policy.md), followed by the [writer cap](owner-overrides.md) | covered worker calls |
| `context-hint.mjs` | PreToolUse reads | none: large-read hint; may deny a blind `Read` ([context output](../guides/context-output.md)) | all |
| `context-output.mjs` | PostToolUse filesystem MCP reads | none: excerpts large results | all |
| `writer-cap.mjs` | SubagentStart, PermissionDenied, PostToolUse | [writer cap](owner-overrides.md) slots | worker dispatches |
| `pursue-ci.mjs` | PostToolUse `Bash\|PowerShell` | none: classifies fetched CI logs by [signature](pursue.md) | root |

Allowed on purpose: see [limits](git-guard-limits.md#allowed-on-purpose).

Command text handling (quoting, separators, PowerShell script blocks and assignments, heredocs and shells fed a script on stdin, unwrapped wrappers): see [git guard command text handling](git-guard-limits.md#command-text-handling).

## Result gate and lessons

The [report inbox](report-inbox.md#gate-behaviour) owns the pointer, inline and stop fallback behavior. The hooks cover `doctrine:<profile>` agents and subagents whose first prompt starts with `Role: leaf;`. See [the block validator](../scripts/hooks/lib/result-block.mjs) for the prose limits and [lesson capture](../scripts/hooks/lesson-capture.mjs) for the local record format and deduplication.

## Session start loader

To compare the installed startup declaration with host evidence, see [Inspect hook declarations](#inspect-hook-declarations).

For the main session, `hooks.json` invokes the [loader](../scripts/hooks/session-start.mjs) in order for `persona`, `ledger`, `workflow`, `instructions` and `skills`. Each part fits within 9,500 characters and the precautionary combined budget is 21,100. Oversized parts use pointers. The workflow part loads the root workflow from `workflowDir` or the installed plugin. The instructions part uses pointers and follows the existing import checks. The workflow part clears the intake marker on compact, clear and resume. The persona part links the [personality selection](#personality-selection), [report inbox](report-inbox.md) and [merge evidence](../skills/git-publication/SKILL.md#merge-evidence). The loader and its linked helpers define the import traversal, budget and truncation details.

[Owner override hooks](owner-overrides.md) enforce opted-in root edit and writer limits.

## Leaf start

`subagent-start.mjs` runs on SubagentStart for agent types matching `^doctrine:` (the plugin agents, `doctrine:<profile>`; the script checks the same pattern again). It returns `hookSpecificOutput.additionalContext`: the inbox path, leaf workflow and available [Leaf controls](../hosts/claude-code.md#leaf) from `workflowDir` or the installed plugin. Older checkouts supply the entrance alone. The agent's own body is its profile, so no bootstrap reads are needed. The part stays under 9,500 characters (`MAX_CHARS`); an oversized entrance becomes a pointer to the file, an unreadable one an instruction to read it. Other subagents get nothing. The host injects the context again only when the subagent's context no longer holds the earlier copy (after auto-compaction).

## Skill guard

`skill-guard.mjs` enforces DG6 for the Skill tool: a doctrine skill whose `SKILL.md` role-gate line (the first `Role:` line after the frontmatter) says `Role: root` is root-only, whole, for every subagent, the critic included. It reads the skill name from `tool_input.skill` (the field the host sends; `command` and `name` are read as fallbacks), matches `doctrine:<name>` and a bare `<name>` against the plugin's `skills/*/SKILL.md` (by directory and frontmatter name), and never matches another plugin's `<plugin>:<name>`. Shared text leaves and critics need lives in `Role: shared` files (`skills/recovery/stalls.md`, `skills/review-gates/critic-rounds.md`), which they read as files. It fails open, never closed: on a missing skill name or an unreadable or empty skills index it allows the call and appends `{ts, hook, session_id, agent_id, reason}` to `${CLAUDE_PLUGIN_DATA}/hook-errors.jsonl`. Not guarded: typing `/skillname` (the host bypasses PreToolUse for it, root only in practice) and `Read` of root-role files (allowed as review data).

## Context flush and output trim

`/doctrine:flush` writes a per-session context ledger; `pre-compact.mjs` feeds it to `/compact` as focus instructions; `output-trim.mjs` trims oversized Bash and PowerShell output. Details, the option `trimChars` and the failure behavior are in [context flush and output trim](context-flush.md).

Eligible large text results can also be indexed in the local session scope. The Codex and Claude Code host coverage, limits, lookup commands, opt-out settings, and evidence caveats are documented in [Large tool output and evidence lookup](../guides/context-output.md).

## Personality selection

`session-start.mjs` reads the plugin option `personality` (env `CLAUDE_PLUGIN_OPTION_PERSONALITY`), else the first line of `${CLAUDE_PLUGIN_DATA}/personality.txt`. A selection is valid only if it matches `^[a-z0-9_]+\.md$`, is not `voice.md` or `catalogue.md`, and exists in `personalities/`. Without one only the candidates and inbox notes are injected.

## Debugging and tests

- `DOCTRINE_HOOK_TRACE=1` appends one line per hook decision to `${CLAUDE_PLUGIN_DATA}/hook-trace.jsonl`; the skill guard logs its fail-open cases to `hook-errors.jsonl` there regardless.
- `node --test tests/hooks` runs the fixtures; `node tests/pursue/index.js` runs the [pursue](pursue.md) replays. `tests/hooks/fixtures/subagent-result.schema.json` is a test copy of the result schema.
