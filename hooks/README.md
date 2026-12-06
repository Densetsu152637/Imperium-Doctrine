# Imperium Doctrine hooks

The plugin's hooks are in `hooks.json`; the scripts are plain Node (no dependencies) under `scripts/hooks/`, run in exec form as `node ${CLAUDE_PLUGIN_ROOT}/scripts/hooks/<name>.mjs`.

**These guards are best-effort.** The Bash and PowerShell guard matches command text; it cannot see aliases, scripts that run `git` internally, `cd` before a command, environment tricks, or commands built at run time. It lowers the chance of a mistake and gives agents a clear, prefixed reason when they hit a rule. It is not a security boundary. Every script fails open: on any error, unreadable input or unknown scope it exits 0 with no output, so a hook bug never blocks work.

A subagent is recognised by a non-empty `agent_id` in the hook input. The main session (root) has none, so leaf-only rules never apply to it.

## Rules

Deny reasons start with `DOCTRINE-DENY:<rule>:`; asks start with `DOCTRINE-ASK:<rule>:`.

| Hook | Event and matcher | Rule | Applies to |
| ---- | ----------------- | ---- | ---------- |
| `git-guard.mjs` | PreToolUse `Bash\|PowerShell` | `force-push`: `push -f`, `--force`, `--force-with-lease[=..]`, `--force-if-includes`, any `+refspec` | everyone |
| | | `mirror-push`: `push --mirror` | everyone |
| | | `no-verify`: `--no-verify` on `commit`, `merge`, `push`, `rebase`, `pull` and `am` (for `pull`, `-n` is `--no-stat` and is allowed); `commit -n` incl. combined flags (`-nm`, `-anm`) | everyone |
| | | `hooks-path`: `git -c core.hooksPath=...` | everyone |
| | | `rewrite-pushed`: `commit --amend`, `rebase` (not `--continue/--abort/--skip/--quit/--edit-todo/--show-current-patch`; a plain `git rebase [<upstream>]` that only fast-forwards is allowed, with no positional the upstream is `@{u}`), `reset --hard/--soft/--mixed/--merge/--keep <ref>` (or a `~`/`^` ref), `filter-branch`, `filter-repo` (not `--analyze`), only when `git branch -r --contains HEAD` is non-empty and the target is not a fast-forward (`git merge-base --is-ancestor HEAD <target>` fails; a git error counts as a fast-forward) | everyone |
| | | `delete-ref`: `push --delete`, `-d`, `:branch` refspec (ask) | root asks; leaves are denied by `leaf-push` |
| | | `leaf-push`: every `git push`, including `--dry-run` | subagents only |
| `leaf-guard.mjs` | PreToolUse `Agent\|Task` | `leaf-spawn`: subagents do not spawn agents | subagents only |
| `result-gate.mjs` | PreToolUse `SubagentHandback`, `SubagentStop` | `result-gate`: a workflow leaf's final report must end with a valid `doctrine-result/1` fenced json block | workflow leaves only |
| `lesson-capture.mjs` | PostToolUse `SubagentHandback` | none (silent): appends the block's `lessons` to the candidates file | subagents |
| `session-start.mjs` | SessionStart `startup\|resume\|clear\|compact\|fork` | none: injects the root workflow, the instructions and the personality (root only) in three hook outputs, see [Session start loader](#session-start-loader) | main session |

Allowed on purpose: plain `git push` and `git push -u origin x` and `--dry-run` for root, `git commit -m "... --no-verify ..."`, `echo "git push --force"`, `git rebase --continue`, `git reset --hard` (no ref) or on an unpushed HEAD, `git log -n 5`.

Command text handling: quote-aware, split on `&& || ; | & newline $( ) ` and backticks (also inside double quotes), comments skipped, bash heredoc bodies (`<<EOF`, `<<-EOF`, `<<'EOF'`, `<<"EOF"`) and PowerShell here-strings (`@'` or `@"` at the start of a word and followed by a line break, up to a line starting `'@` or `"@`; mid-word `a@'` is an ordinary quote) treated as data (only `$( )` in a double-quoted here-string still runs), git long options resolved like git does (unique prefixes such as `--amen` or `--no-veri`; `--forc` and other prefixes of `--force*` count as force), and `bash|sh -c`, `cmd /c`, `powershell|pwsh -Command|-EncodedCommand`, `eval`, `iex`, `env`, `command`, `sudo`, `xargs`, `git.exe` and full git paths unwrapped. Global git options `-C`, `-c`, `--git-dir` and `--work-tree` are skipped (and `-C`/`--git-dir` decide which repository the pushed-HEAD check inspects).

## Result gate and lessons

- Workflow leaves are the subagents whose first prompt starts with `Role: leaf;` (read from `agent_transcript_path`, else `<transcript dir>/<session_id>/subagents/agent-<agent_id>.jsonl`). Other subagents are not gated.
- The result schema is read from `${CLAUDE_PLUGIN_ROOT}/templates/subagent-result.schema.json`. Set `DOCTRINE_RESULT_SCHEMA` to use another file. If the schema is missing, only the presence of a `doctrine-result/1` block is checked.
- Primary path: `SubagentHandback` is denied once per agent with the error list, then allowed. Fallback path: `SubagentStop` blocks at most once (and never when `stop_hook_active` is true) when no handback was recorded. Misses are logged to `${CLAUDE_PLUGIN_DATA}/gate-misses.jsonl`. Per-agent counters live in `${CLAUDE_PLUGIN_DATA}/state/`.
- Lessons go to `${CLAUDE_PLUGIN_DATA}/lesson-candidates.jsonl`, one line per lesson: `{ts, session_id, agent_id, task_id, cwd, trigger, lesson, evidence}`, deduplicated by `agent_id` + `task_id`.

## Session start loader

`hooks.json` runs `session-start.mjs` three times, as `--part workflow`, `--part instructions` and `--part persona`. Each is its own hook output, because the host caps injected context at 10,000 characters per output (the script stays under 9,500 and never cuts text mid-rule: an oversized part becomes a short pointer to the file). All five sources (`startup`, `clear`, `compact`, `resume`, `fork`) are handled; subagents (`agent_id` present) get nothing. Without `--part` the three are joined, for manual probes.

- **workflow:** a directive plus `workflows/AGENTS.root.md` in full. The directive says to read, before substantive work, the intake owners its owner index names (`root-delegation.md` at least); on `compact`, `resume` and `fork` it adds that context was resumed, summaries are pointers not rules, and to follow the recovery skill `doctrine:recovery`. Relative links are left as written (making them absolute would push the file over the cap); the directive says they resolve from `<root>/workflows/`.
- **instructions:** `@` imports are expanded recursively (depth 5, each file once so cycles end, relative links made absolute from each file's own folder; an unreadable import keeps its line plus "(could not be read here: read <path> yourself)"). On `startup` the host already loads the user's `CLAUDE.md`, so the part holds only the workflow's `CLAUDE.md`, and only when `~/.claude/CLAUDE.md` (or `$CLAUDE_CONFIG_DIR/CLAUDE.md`) does not reach it through its imports (path normalised, `\ ` for spaces, case ignored); otherwise it is silent. On `clear`, `compact`, `resume` and `fork` it holds a one-line note (context was cleared/compacted/resumed/forked, summaries are pointers not rules, the user's instructions below are the rules again), then the user's `CLAUDE.md` with imports expanded under a `===== <path> (imports expanded) =====` header, then the workflow's `CLAUDE.md` when the user's file does not reach it. Without a user file it behaves like `startup`. One hook run emits one `additionalContext`, so an oversized part cannot be split: it shrinks from the full text to the unexpanded form (import lines kept with a "read it yourself" note) and then to a pointer naming the files. An import of a different checkout does not count as reaching the workflow, so with the default root and an import of a local checkout the instructions are injected twice; set `workflowDir` to that checkout to avoid it.
- **Import and link semantics (instructions):** like the host, `@` imports inside fenced code blocks (``` or ~~~, closed only by the same marker) and inline code spans are never expanded, and a fenced import does not count as reaching the workflow `CLAUDE.md`. A line that is only an import is replaced by the file. A path-like `@token` elsewhere in a line (it must start the line or follow whitespace and contain a slash, end in a file extension, or start with a drive letter, `~/` or `./`; trailing punctuation is kept) is replaced by the file text and left as written when it cannot be read or was already included, with no note; emails (`a@b.c`) and mentions are never touched. Links are made absolute from each file's own folder, including reference definitions (`[ref]: file.md`); targets with a URL scheme (https:, mailto:, ftp:), anchors and absolute paths are left alone, and links inside fenced code are not rewritten. A file already included shows "(already included above)"; on `startup`, where the host already loaded the user's files, "(already loaded)".
- **persona:** see [Personality selection](#personality-selection), then the lesson-candidates path.
- **Workflow root:** the plugin option `workflowDir` (env `CLAUDE_PLUGIN_OPTION_WORKFLOWDIR`, same convention as `CLAUDE_PLUGIN_OPTION_PERSONALITY`) names a local checkout to load instead of the installed plugin, so edits apply without a plugin update. The personality files still come from the plugin root. If the root workflow cannot be read, the workflow part emits one line naming the path and the persona part still runs.
- **Ownership:** this plugin owns all session-start loading, including re-injecting the user's `CLAUDE.md` after `clear`, `compact`, `resume` and `fork`; no other plugin should inject the workflow or `CLAUDE.md`.

## Personality selection

`session-start.mjs` reads the plugin option `personality` (env `CLAUDE_PLUGIN_OPTION_PERSONALITY`), else the first line of `${CLAUDE_PLUGIN_DATA}/personality.txt`. A selection is valid only if it matches `^[a-z0-9_]+\.md$`, is not `voice.md` or `catalogue.md`, and exists in `personalities/`. Without a valid selection only the candidates-path note is injected.

## Debugging and tests

- `DOCTRINE_HOOK_TRACE=1` appends one line per hook decision to `${CLAUDE_PLUGIN_DATA}/hook-trace.jsonl`.
- `node --test tests/hooks` runs the fixtures (matrix of deny, ask and allow cases, the gate, lesson capture, session start, fail-open on garbage input). `tests/hooks/fixtures/subagent-result.schema.json` is a test copy of the result schema.
