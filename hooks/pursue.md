# Pursue mechanics

Role: shared. Lane: claude. Mechanics of pursued goals (the root-only `skills/pursue/` contracts) in Claude Code: the `scripts/pursue.mjs` CLI, its data paths and the `pursue-ci.mjs` hook, listed in [the hooks README](README.md).

## CLI

`node ${CLAUDE_PLUGIN_ROOT}/scripts/pursue.mjs <command>`. Exit 0 means done or success, 1 not done, refused or partly unknown, 2 a usage or input error (printed as `error: ...`).

| Command | Effect |
| --- | --- |
| `goal init --id <id> --text "<text>" [--file <path>]` | Writes a goal file with no checks (refuses to overwrite) |
| `goal check <id>` or `goal check --file <path>` `[--cwd <dir>]` | Runs every check in order, prints `true` or `false` per check with its reason and time, then `done` or `not done: <ids>`; records the run |
| `goal status <id>` or `--file <path>` | Prints the last recorded run and whether the goal file changed since |
| `goal close <id>` or `--file <path>` | Closes only when the last run said `done` and the file hash is unchanged; else prints `refused: <reason>` |
| `sig add --id <id> --repo <owner/name> --pr <n> [--label "<text>"]` with `--test <name> --file-line <path:line>` or `--log-pattern "<line>"` | Appends a live signature; the label defaults to `waits on #<n>` |
| `sig match [--file <log>]` | Prints the log (stdin without `--file`) as the hook would show it |
| `sig expire [--states <json>]` | Expires live entries whose PR is merged or closed. PR states come from `gh pr view <n> -R <repo> --json state` (the user's existing `gh` login, 30 s timeout), or from a file mapping `"<repo>#<pr>"` to a state |
| `sig list` | One line per signature |

Check commands run through the system shell (`cmd.exe` on Windows, `/bin/sh` elsewhere) in `--cwd` or the current folder. At its timeout the whole process tree is killed (`taskkill /T /F` on Windows, the process group elsewhere). The first 64 KiB of stdout are judged.

## Data

Under `${CLAUDE_PLUGIN_DATA}/pursue/` (never committed):

- `goals/<id>/goal.md`: the goal file, unless `--file` names one in a repository. `goals/<id>/last-check.json` holds the last run (time, file, hash, verdict, per-check results); `goals/<id>/closed.json` marks a closed goal.
- `signatures.jsonl`: the register, one entry per line, rewritten atomically by `sig add` and `sig expire`.
- `ci-output/<session_id>/<timestamp>-<tool_use_id>.txt`: unfiltered command output for each response the hook changed.

## CI classification hook

`pursue-ci.mjs` runs on PostToolUse for `Bash` and `PowerShell`, in the main session and in subagents. It reads the register and applies the signature rules to stdout and stderr. When a block matches, it returns `hookSpecificOutput.updatedToolOutput`: the original response with each matched block replaced by its `classified:` line (or prefixed by a `re-check:` line for an expired entry). stdout then ends with `[pursue: <n> failure(s) classified (<ids>); unfiltered output: <path>]`. The result is then trimmed under the `trimChars` option, as `output-trim.mjs` would trim it.

- `output-trim.mjs` skips a response that this hook classifies, so the two never both rewrite one response. Both hooks read the same register; if it changes between their reads, the worst case is raw or trimmed raw output, never a hidden failure.
- No register, an empty one or no match: no output. A malformed or unreadable register, an invalid entry, an unexpected `tool_response` shape, a save error or any exception: no output, so the model sees the raw failure (fail open toward the model). Under `DOCTRINE_HOOK_TRACE=1` the reason goes to the trace file.
- The hook only changes what the model sees. It never denies, blocks, asks or emits a permission decision.

## Tests

`node tests/pursue/index.js` runs the scripted replays; `node tests/pursue/index.js <case>...` runs the named ones (`goal-partial`, `goal-done`, `goal-timeout`, `goal-invalid`, `sig-classify`, `sig-classify-long`, `sig-expire`, `sig-error`, `sig-near-miss`). Fixtures are under `tests/pursue/replay/`.
