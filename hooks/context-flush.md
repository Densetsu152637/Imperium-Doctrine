# Context flush and output trim

Role: shared. Details for the hooks `pre-compact.mjs` and `output-trim.mjs` listed in [the hooks README](README.md).

## Context flush

The plugin cannot edit or delete earlier messages; it can only steer `/compact`. `/doctrine:flush` (`commands/flush.md`) has the agent write a context ledger to `${CLAUDE_PLUGIN_DATA}/context/<session_id>.md` (live tasks with locators, finished tasks as one line each, standing user instructions verbatim) and asks the user to run `/compact`. The command body uses `${CLAUDE_PLUGIN_DATA}` and `${CLAUDE_SESSION_ID}`, which the host substitutes in plugin command and skill content; if they stay literal the command says so and stops.

`pre-compact.mjs` runs on PreCompact (`manual` and `auto`). On exit 0 its stdout becomes extra instructions for the compaction summary (the host's 10,000-character hook-output cap does not apply to it). It prints short Doctrine instructions (keep live tasks, locators, user instructions and decisions in full; reduce finished tasks to one line; drop tool output, diffs and logs of finished work) and, when that session's ledger exists, appends the ledger, the whole output capped at about 2,000 characters (`MAX_CHARS`). Without a ledger only the generic instructions print. It never blocks compaction: any error is exit 0 with no output.

## Output trim

`output-trim.mjs` runs on PostToolUse for `Bash` and `PowerShell`, in the main session and in subagents. When stdout plus stderr exceed the plugin option `trimChars` (env `CLAUDE_PLUGIN_OPTION_TRIMCHARS`, default 12,000; `0` turns it off; an invalid value means the default), it saves the full output to `${CLAUDE_PLUGIN_DATA}/tool-output/<session_id>/<timestamp>-<tool_use_id>.txt` (stderr after a `--- stderr ---` line) and returns `hookSpecificOutput.updatedToolOutput`: the original `tool_response` object with each stream longer than 6,000 characters cut to its first and last 3,000, and stdout ending in `[trimmed N chars; full output: <path>; read it with tail/grep]`. The shape is the host's `{stdout, stderr, interrupted, isImage, ...}`; other fields are kept. Image results and other tools are untouched. Saved files older than 7 days are deleted on each write. The command has already run, so this only changes what the model sees. Any error leaves the output unchanged.

