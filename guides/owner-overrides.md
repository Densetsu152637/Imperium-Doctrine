# Owner overrides

Role: shared. Lane: core. Load when: routing code fixes, dispatching writers or coordinating builds.

The owner can put any of these standalone lines in `local-paths/overrides.md`. Omitted keys retain Doctrine defaults.

```markdown
root_edits_code: false
implementers_per_repo: 1
```

- `root_edits_code` accepts true or false. False routes code changes, including small review and CI fixes, to a local mechanical fixer or the repository implementer. Root can still edit Markdown, reStructuredText and AsciiDoc, including the roadmap. Claude Code checks Edit, Write and NotebookEdit. Codex checks apply_patch when the bundled hook is trusted.
- `implementers_per_repo` accepts a positive integer. Count implementers, testers and local mechanical fixers working in the same repository, including worktrees and Imperium sessions with write access. Give each writer a standalone `repo: owner/repository` or `repo: repository` line in its dispatch prompt and use the same identifier for every worktree. Claude Code enforces the cap. Elsewhere root checks active writers before dispatch or resume.
- The builds_use_hardware&#95;lock key accepts true or false. False skips Doctrine-managed lease acquisition and coordination for builds. Existing host lock enforcement and the ordinary CI-first rules still apply.

With the Claude writer cap enabled, a foreground `Agent` launch can free its reservation after a structured PostToolUse result reports `status: "completed"` and the exact `agentId` for that launch. This covers a confirmed foreground completion even when no SubagentStop event arrives. Background Agent calls, Task, errors, and incomplete or mismatched results do not count as completion proof. A SendMessage to a live native writer records an in-flight intent; the intent fences completion and stop-based release until that exact send is denied or an owner verifies termination and uses manual recovery. Unknown or alias recipients conservatively fence live native candidates in the same parent session. If that session has a stopped native record, unrecognized recipients are denied and the exact writer ID is required. After a fallback-completed writer is resumed, SubagentStop cannot distinguish a delayed callback from the old launch from a stop for the resumed writer; keep the reservation counted until an owner verifies quiescence and releases the current reservation call. Before owner verification and release, pause writer dispatches and native or Imperium sends from that parent session, and keep them paused until the exact reservation is released; if you cannot enforce the pause, leave the reservation occupied. Known native IDs without fallback history and the Imperium remote writer path keep their usual behavior. See [writer-cap recovery and lifecycle details](../hooks/owner-overrides.md).

Claude Code resolves this file under the configured workflow directory, or the Doctrine plugin directory by default. On other hosts use the Doctrine installation directory. Keep the file owner-managed and gitignored.

Pass the stable repository identifier as `repoKey` to the implement-node and fix-round workflows when the writer cap is enabled. Review-fix and swarm-roadmap accept a repoKeys mapping from their repository names to stable identifiers. Capture-rule and land-chain accept repoKey for their single repository. For other writer routes, include the identifier in the brief itself.
