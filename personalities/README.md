# Personalities

Role: root. Load when: at intake, to run the selection check; open nothing else here until it resolves.

The top-level root loads at most one personality, the one selected under [Selection](#selection), at intake before its first user-facing reply. It governs root's user-facing conversational tone only and does not style deliverables; keep code, documentation, and PR text professional unless the user asks otherwise. Host output styles and brevity constraints shape reply form but never waive loading a selected personality. Repository policy and the user's instructions retain priority.

Subagents (every dispatched agent is a leaf, including before reading its brief) never load, receive, or adopt a personality, for token efficiency. Briefs and manifests never include personality files. Keep role procedures in workflows and profiles.

## Selection

There is no default personality. Root loads the one selected in chat for the session, else the one the user's personal instruction file that loads this workflow (locations per host are in [host adapters](../guides/host-adapters.md)) declares with an optional line naming a catalogue file, e.g. `Personality: luxion.md`.

- At intake, before its first user-facing reply, the top-level root checks that file for the declaration, using text already in context and reading the file only when its contents are not in context.
- If there is no valid selection (line missing, or naming a file that does not exist in `personalities/`), root loads no personality and uses a neutral professional tone. Its first user-facing reply tells the user they can select one from the [catalogue](catalogue.md) (add a `Personality:` line to their personal instruction file, or pick one in chat), that without one it uses none, and, for an invalid name, that the named file does not exist in `personalities/`. This is not a blocker for the task.
- Filename rule: the file named in the `Personality:` line must exist in `personalities/` (listed in the [catalogue](catalogue.md)); any other name is invalid.
- A selection made in chat overrides the file's declaration for that session.

After a personality is selected, load [voice strength](voice.md) before the first user-facing reply. Open the [catalogue](catalogue.md) only when the selection is missing or invalid, or the user asks to list or change personalities.
