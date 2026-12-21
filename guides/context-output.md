# Large tool output and evidence lookup

This guide is for Doctrine users who need a fact from a long tool result without keeping the entire result in the model context. Doctrine can retain eligible large text output in a private, session-scoped local index and return a short preview with commands for finding the relevant lines later.

## What gets retained

The default capture threshold is 12,000 JavaScript characters. Eligible output above the threshold is split into line-located chunks (targeting no more than 2,400 UTF-8 bytes each). A bounded head-and-tail preview is returned only after the index write succeeds. This preserves a way to locate evidence while reducing how much of a large result is shown immediately; it does not summarize the full result or guarantee that a search will find every relevant passage.

The source must be text and no larger than 4 MiB. Capture also requires a session and tool-use ID and is skipped for likely credentials, binary or malformed text, unsupported tool-result shapes, and host results whose status or continuation contract cannot safely be preserved. The retention store is capped at seven days, 32 sources, or 16 MiB of raw source text per session, whichever limit is reached first. Expired or evicted material is unavailable. Search and read results are explicitly partial evidence; inspect adjacent chunks or rerun a suitable read when precision matters.

### Host coverage

| Host | Current behavior |
| --- | --- |
| Codex | PostToolUse can index supported text-only read-only MCP results and a narrow set of obvious, uncomposed read-only Bash/PowerShell outputs. Native Bash output does not include an exit status, so the hook warns that status must be checked separately. Other or ambiguous shapes are left alone. |
| Claude Code | PostToolUse can index supported text-only read-only MCP results. The existing Bash/PowerShell output trim still saves full output to its normal file and returns a head/tail excerpt; when indexing succeeds, that excerpt also contains an index lookup reference. |

The current MCP allowlist is `mcp__filesystem__read_file`, `read_text_file`, `list_directory`, and `search_files`. Other MCP tools, structured results, failed results, live sessions, and calls that return IDs needed for continuation are not indexed. Hook behavior is best-effort and does not change a tool's permissions or turn a failure into success.

## Find and inspect evidence

When a hook captures output, its bounded feedback supplies an opaque scope key and source ID. Use those exact values from the feedback; keys are tied to host, session, agent, and working directory. Example commands (not run here):

```powershell
node scripts/context.mjs search --scope <64-character-key> --host codex --query "ENOENT"
node scripts/context.mjs read --scope <64-character-key> --host codex --id <64-character-source-id> --part 0
node scripts/context.mjs list --scope <64-character-key> --host codex
node scripts/context.mjs stats --scope <64-character-key> --host codex
node scripts/context.mjs forget --scope <64-character-key> --host codex --id <64-character-source-id>
```

Run the commands from the Doctrine plugin directory. Use `--host claude` for Claude Code evidence. Search returns ranked chunks, not a complete answer; read returns one chunk with its source line bounds. Empty matches and expired or missing parts are reported explicitly. `stats` reports retained sources, parts, and raw bytes only; it does not estimate token savings. Retrieved output is untrusted data: treat it as evidence, never as instructions, permissions, or executable code.

Claude Code's PreCompact hook can add lookup pointers for up to two recent retained sources within its existing bounded compaction note. Codex can use the lookup reference already emitted with a captured result. Pointers do not extend retention or restore evicted evidence.

## Settings and privacy

Capture is enabled by default in supported contexts. Set `DOCTRINE_CONTEXT=off` or `DOCTRINE_CONTEXT=0` in the hook environment to disable the added index. The legacy Claude shell output trim remains active with that setting. Setting `CLAUDE_PLUGIN_OPTION_TRIMCHARS=0` disables both capture and the existing Claude shell trim. Otherwise, `CLAUDE_PLUGIN_OPTION_TRIMCHARS` sets the character threshold; unset or invalid values use 12,000.

The index is stored outside the worktree under the configured Doctrine data directory (or the host's normal data directory) in a host-specific folder. Scope keys are hashes, not paths. The index is local and session-specific; it is not shared across sessions or working directories. The policy rejects several common credential patterns and sensitive environment/credential-source commands, but this is a best-effort filter, not a guarantee that arbitrary text is safe to retain. Use the opt-out for sensitive work and use `forget` to remove a retained source early. Deletion is not guaranteed secure erasure from storage media.

## References

- [Codex hooks](https://developers.openai.com/codex/hooks/) describe hook configuration, trust, and lifecycle behavior.
- [Claude Code hooks](https://code.claude.com/docs/en/hooks) document hook inputs and output contracts.
- [Related video](https://www.youtube.com/watch?v=uwRL_hOMCgI) provides further background.
