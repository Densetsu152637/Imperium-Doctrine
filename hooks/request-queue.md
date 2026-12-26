# Owner request queue

Role: shared. Lane: claude. Details for `request-queue.mjs` and the queue parts of `prompt-reminder.mjs`, `session-start.mjs` and `pre-compact.mjs` listed in [the hooks README](README.md).

Incident 2026-12-27: owner requests that arrived beside automated check-ins were read, not recorded, and sat for a day and a half. A written rule did not prevent it. The queue records without the model's help and does not let a turn end silently over an open request. The core is `scripts/ledger/queue/`; the Request queue section of the root workflow says how root works it.

## What each hook does

| Event | Script | Effect |
| ----- | ------ | ------ |
| UserPromptSubmit | `prompt-reminder.mjs` | Records owner text as a `new` item, wakes waiting items, adds one line with the new id and the open items |
| Stop | `request-queue.mjs` | Refuses to end the turn while an item is `new`, or `active` without a next step |
| SessionStart | `session-start.mjs --part ledger` | Lists this session's open items first; counts those of other sessions in the same folder |
| PreCompact | `pre-compact.mjs` | Tells the summary to keep the open items |

Only Stop starts a process that did not run before, once per turn. All of it is silent for subagents, and the git guard rule `leaf-queue` lets a subagent use `queue list` only.

## Who wrote a message

UserPromptSubmit fires for typed prompts, for messages absorbed in the middle of a turn, for agent and session messages and for scheduled prompts. Its input has no field for the sender. Two sources therefore work together:

1. **The hook text.** Known host shapes are removed: notification, agent, session, CI, reminder and command blocks, and the host's fixed lines. What is left is the owner's. A block that carries foreign text ends at the last closing tag of its kind, so its content cannot pose as the owner. Doubtful text is recorded.
2. **The transcript.** At the next prompt or stop the hook reads what the host appended since, where every message names its origin. An owner message the first source missed is added. A scheduled prompt that looked like the owner's is withdrawn if nobody has worked on it, and its digest is kept so that later runs are recognised at once, also with owner text before or after it.

Host commands such as `/compact` and `/model` make no item; a skill command with its arguments does.

## End of a turn

A turn is refused at most twice. Another owner message in the same turn starts the count again; a host message does not. After that the turn ends and the open items are shown to the owner as a system message. The hook reads the host's `stop_hook_active` flag and keeps its own count, so a host that sets the flag wrongly does not loop.

Two kinds of message close by themselves, so that conversation costs no command:

- Thanks and greetings, unless an item waits on the owner (then "great" may be the answer).
- A pure question: every sentence is a question that asks for no work, it was the only message of the turn, the transcript shows lookup tools at most, and the reply has content, promises nothing and asks nothing back.

Any doubt leaves the item open, which costs one `done`. The next line names what closed itself, and `take` reopens it.

## States and commands

`node scripts/ledger.mjs queue <command>`; the hooks print the full path.

| Command | Result |
| ------- | ------ |
| `take <id> "<next step>"` | `active`; also reopens a closed item |
| `wait <id> <agent, task or event>` or `wait <id> owner` | `waiting`; due when a host message names what it waits for, or when the owner writes |
| `done <id>[,<id>] "<evidence>"` | `done` |
| `drop <id> "<owner's words>"` | `dropped` |
| `split <id> "<request>" "<request>"` | One `new` item per request |
| `add "<request>"` | An owner request the intake missed |
| `list [--all] [--json]` | Open items; `--all` adds closed ones and other sessions, read-only |
| `claim <session>/<id> --ended "<how you know>"` | Moves an item here. The flag is required while the other session was seen in the last 24 hours |

An item that waits or stays untouched longer than `queueWaitHours` (default 2) is listed as overdue at the next prompt, a check-in included.

## Verified on a real host

Claude Code 2.1.353 in print mode, 2026-12-27: a prompt that asked for the one-line answer "No change." was recorded, the stop was refused, the agent recorded `wait q1 owner` with the printed command and told the owner, and the next stop passed. A plain question closed by itself without a command. Shapes of mid-turn, agent, scheduled and CI messages were taken from a transcript of versions 2.1.335 to 2.1.354. Codex was tested only with its documented input.

## Storage, privacy and failure

- One JSON file per session in `${CLAUDE_PLUGIN_DATA}/queue/`: excerpts of at most 160 characters with obvious credentials replaced, digests and states. Nothing leaves the machine. Closed items go after 7 days or above 60, files after 90 days without use.
- Writes are atomic renames under a lock of that session, waited for at most 0.8 seconds; a lock older than 5 seconds is cleared.
- A damaged file is set aside as `<session>.json.damaged` and the queue restarts. If the folder cannot be used, the session goes on without the queue. Either way the owner sees one warning.
- Cost, measured as whole processes on a busy Windows PC (median of 25 runs, 2026-12-27): an empty Node process 63 ms, the prompt hook 89 ms (64 ms before the queue), the stop hook 80 ms, the same beside a 178 MB transcript. Only new transcript bytes are read, for at most about 80 ms per hook.

## Switches

- Plugin option `requestQueue` (env `CLAUDE_PLUGIN_OPTION_REQUESTQUEUE`), default on. `DOCTRINE_REQUEST_QUEUE=off` does the same on any host.
- Plugin option `queueWaitHours` (env `CLAUDE_PLUGIN_OPTION_QUEUEWAITHOURS`, or `DOCTRINE_QUEUE_WAIT_HOURS`).

## Known limits

- The queue knows that an item has a state, not that the state is true. Root can park or close a request wrongly; the evidence text is the only trace.
- One message with several requests is one item until root splits it.
- The commands are ordinary shell commands. A permission mode that asks before each one asks for these too, and an unattended session there cannot record a state: it is held twice and then shown to the owner. An allow rule for `node <plugin root>/scripts/ledger.mjs queue` avoids that.
- An interrupted turn, an API error or a closed host ends without a Stop event. The items stay open and lead the next prompt and session start.
- The first run of a new scheduled prompt is named as an item until the turn ends.
- An event that is reported before root writes `wait` does not wake the item; the time limit does.
- Owner text the first source cannot separate from agent text needs the transcript, which names senders in the desktop app; other launch modes may leave the sender out.
- A shape the host adds later is taken for owner text (one command each) until it is listed in `text.mjs`. If the host changes its transcript, the second source goes quiet and the first remains.
