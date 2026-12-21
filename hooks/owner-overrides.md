# Owner override hooks

The optional [owner overrides](../guides/owner-overrides.md) add two controls. Intake denies root code edits even after the intake marker is set. The Claude writer-cap hook uses a shared SQLite registry in the Doctrine plugin data directory, with Node 24 as used by CI. Admission checks and reservations run in one transaction so concurrent hook processes see the same cap. Read-only profiles and Imperium sessions with `read_only: true` occupy no writer slot.

Claude's SubagentStart event carries an agent ID and profile but no brief, so Agent and Task reserve capacity before dispatch. SubagentStart binds that reservation to the agent. One unresolved dispatch of the same profile per parent keeps that binding unambiguous. A confirmed permission denial releases the corresponding pending reservation. Ambiguous tool errors leave capacity occupied because the writer may have started before the error. An accepted SubagentStop releases the live slot. Resuming a known writer through SendMessage or Imperium's send_message reuses its existing slot or requests one if the writer stopped. Stopped writer IDs remain available for future resumes.

## Recover a reservation when the host is offline

Run the following from the installed Claude plugin root using the same plugin data directory as the hook. If the hook uses a custom data directory, set DOCTRINE_DATA_DIR to the same path before running these commands.

```text
node scripts/hooks/writer-cap.mjs list
node scripts/hooks/writer-cap.mjs release-verified-stopped <parent> <call>
```

Use the second command only after confirming that the listed dispatch was cancelled before execution or that the writer and its in-flight work have terminated. For an Imperium session, wait for the host to show the session and any queued work have stopped. A stop acknowledgement can arrive before in-flight work finishes. Elapsed time is insufficient evidence. The command releases one reservation and preserves a known writer's identity for future resumes.
