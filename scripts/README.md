# Scripts

Plain Node (24 or later), no dependencies. Hook scripts are described in [hooks](../hooks/README.md).

## check-docs

`node scripts/check-docs.mjs` checks links, anchors, role lines, skill frontmatter, size budgets, eval coverage of skills and private data in the failure catalog; CI runs it on every push. Its tests: `node --test tests/check-docs`.

## usage-report

`node scripts/usage-report.mjs <session.jsonl> [--before <ISO>] [--subagents <dir>] [--json] [--agents]` reports token use for one Claude Code root session and the `subagents/agent-*.jsonl` transcripts beside it. It runs locally and only prints; no data leaves the machine.

- Usage is deduplicated by `message.id`; the last streamed record of a message carries its final usage.
- Weighted units: input + 0.1 × cache read + 1.25 × cache write + 5 × output (list-price ratios).
- `--before <ISO>` (with `Z` or an explicit offset; an offset-less time is refused because it would read as local time) applies a frozen cutoff: root main-chain records at or after it are ignored, and a subagent transcript counts, whole, only if its first record is before it. A subagent still running at the cutoff therefore counts its later records too, so a snapshot taken later can report slightly more than a measurement taken nearer the cutoff.
- Per agent: turns, first-turn and final context, cache read and write, output, units, model, profile and task ID (from `Profile:` and `Task ID:` in the brief), `Skill` calls, tool calls naming the leaf entrance or a profile, and the `SubagentHandback` message length.
- First-turn attachment sizes use `attachment.content` (for `deferred_tools_delta`, the newline-joined `addedNames`; for `instructions`, the sum of `files[].content`), not the record's JSON length.
- Rollups: per profile, model, task ID, and gate. Task IDs `<node>/gate-<plan|impl>-r<N>` roll up to `<node>/gate-<plan|impl>`, and `<node>/fix-r<N>` to `<node>/fix`.
- Root: compactions, context median and maximum, and tool-result characters per tool.
- Transcripts are the host's format and may change; unparsable or non-object lines, non-numeric usage fields, content records without a string timestamp when a cutoff applies (they are skipped), and assistant records without usage or id are counted under "Unknown shapes" instead of failing.

Its tests run over a synthetic two-agent fixture: `node --test tests/usage-report`.
