# Failure signatures

Role: root. Lane: core. Load when: registering, expiring or reading a CI failure signature (contract `doctrine-signatures/1`).

A signature ties one exact CI failure to the open PR that fixes it, so the failure costs no model turn while that PR is open. The example's PR number, test and line are illustrative:

```json
{ "id": "SIG-570-a", "repo": "<owner>/<repo>",
  "match": { "test": "forced_colors_snapshot", "fileLine": "desktop/ui/theme.test.ts:88" },
  "owner": { "pr": 570, "label": "waits on #570" }, "added": "2026-12-20", "state": "live" }
```

## Fields

- `id` is unique in the register; `repo` is the repository that holds the owning PR; `owner.pr` is its number and `owner.label` the one line shown instead of the failure.
- `match` is either `test` plus `fileLine` (a `path:line`), or `logPattern` (one whole log line, at least 8 characters). There is no regex, so a broad pattern cannot swallow new failures.
- `state` is `live` or `expired`; an expired entry also records the date and whether its PR merged or closed.

## Matching

- A failure log is split into blocks: runs of non-blank lines, after removing each line's job and step prefix and timestamp. A match must fall within one block.
- `test` plus `fileLine` matches when the block contains the test name as a whole word and the `path:line` as a whole path (at its start or after a directory separator) not followed by another digit. Another line number, a longer test name or a different path does not match.
- `logPattern` matches only a block line equal to it after trimming. The pattern inside a longer, different line does not match.
- A block matching a live entry is replaced by `classified: <label> (<id>; <n> line(s) hidden)`. The unfiltered output is kept, and its location is shown once at the end.
- A block matching only an expired entry keeps its full text under `re-check: owning PR #<n> merged|closed (<id>)`.
- Every other block reaches the model unchanged.

## Expiry

When the owning PR merges or closes, every live entry it owns becomes `expired`. An entry whose PR state cannot be read stays live and is reported as unknown. Remove a signature when its failure is gone.

## Failing open

On a malformed or unreadable register, an invalid entry or any error, nothing is classified and the failure reaches the model. This is the only direction a signature may fail: it may show the model more, never hide a failure or allow an action.

## Relation to the flake register

The [flake register](../ci-and-hardware/SKILL.md#flake-register) covers a test that passes on rerun at the same revision. A signature covers a failure that keeps failing until its owning PR lands. Never use a signature to skip a rerun or a flake entry to park an owned failure.
