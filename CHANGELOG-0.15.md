# Changelog 0.15.0

Every node entry of the 0.15.0 release train. Earlier changelogs: [0.14](CHANGELOG-0.14.md), [0.9 to 0.12](CHANGELOG-0.12.md), [0.8](CHANGELOG-0.8.md), [0.5](CHANGELOG-0.5.md), [0.4](CHANGELOG-0.4.md).

## 0.15.0

- REVIEW-2 fixes. Git guard: PowerShell script blocks, assignments (typed, chained), continuations, `<# #>`, `-Command:` and `| iex` are analysed or denied; a shell reading its script on stdin (heredoc, here-string, `/dev/stdin`-like paths, `source`, compound commands) has the body analysed, while a pipe or process substitution into it is `analysis-limit`; every bash arithmetic context treats `<<` as a shift; `$( )` in unquoted heredocs and `${...}`, and `$'...'` escapes, are analysed; `subtree push`, `send-pack` and `http-push` are leaf pushes. A data backstop denies heredoc, here-string or arithmetic text naming a git push or `--no-verify` (`analysis-limit`; pass such messages through a file); prose passes. Details in [git guard limits](hooks/git-guard-limits.md); probes in `tests/hooks/fixtures/git-rules-regression.json` (`probes`). PreCompact gives a subagent the generic focus text only and uses `context/latest.md` only when it names the session. Output-trim pruning skips a bad entry. CI runs the merge-train tests. The hooks README lists `pursue` as root-only. Rounds 6 and 7: a command name built at run time, wholly or in part (`$GIT`, `$(which git)`, `gi$(echo t)`, a backtick substitution), is `analysis-limit` when its words would be a git finding or include push or `--no-verify`; PowerShell comparisons are not heads; dashed git commands (`git-push`) are their subcommand.

- DCT-GUIDE2WF/7, new built-in workflow [debug-failure](workflows/debug-failure.js): locate, one debugger per hypothesis family with a ledger (default one, up to three), a refuting critic, an optional regression proof on the old and the repaired revision and an optional incident record draft; proposes the smallest repair, edits nothing, returns `pushed: false`. [Debugging](skills/debugging/SKILL.md) points to it script-first with the prose steps as fallback.

- DCT-GUIDE2WF/5 and /2: see [CHANGELOG-0.8.md](CHANGELOG-0.8.md).

- DCT-GUIDE2WF/1, wires the built-in workflows into the procedures that use them, each with its prose fallback. Routine procedure workflows run without a trigger word; feature swarms still need one ([workflow scripts](guides/workflow-scripts.md#procedure-workflows)).

- DCT-ORIGWF/7, `review-fix` workflow.

- DCT-ORIGWF/8: `pr-backlog-sweep`.

- DCT-ORIGWF/16, `validate-queue` workflow.

- DCT-ORIGWF/20, escalate-only `shepherd-local`

- DCT-FRESHBASE/1, fresh-base worktrees. Root's admission fetches the remote base and cuts each worktree from `<remote>/<base>` instead of a possibly stale local base, recording `base_sha` in the worktree record and the brief ([worktrees](skills/worktrees/SKILL.md)); offline, it falls back to the remote-tracking base (then the local base only if none exists) and records why. The leaf's [preflight](skills/git-usage/SKILL.md#scope-and-preflight) warns when `base_sha` is not an ancestor of HEAD and never denies or rebases. Script: `scripts/fresh-base.mjs`, tests `node --test tests/fresh-base`.

- DCT-DEFECTCLASS, a defect-class ledger in [review gates](skills/review-gates/SKILL.md#triage): triage labels each accepted critic finding with its defect class, the [fix routing](skills/review-gates/SKILL.md#fix-routing) brief closes every instance of that class in the revised artifact under review, and [critic rounds](skills/review-gates/critic-rounds.md#delta-rounds) asks the next critic to confirm each class is closed.

- DCT-ATTACK: a threat model (auditor, or architect prototype) before single-leaf Frontier-trigger work; its items become acceptance checks, and the critic attacks them first. Eval `threat-model-gate`. Provisional: it ships before its blind-falsifier check (K3: a fresh auditor given only the original brief, compared with the round 1 to 3 classes) has run, and is dropped if coverage is under half. Follow-ups: K3 table in the PR (root); evals next run; `implement-node` workflow skips the step.
