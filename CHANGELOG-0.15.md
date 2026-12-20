# Changelog 0.15.0

Every node entry of the 0.15.0 release train. Earlier changelogs: [0.14](CHANGELOG-0.14.md), [0.9 to 0.12](CHANGELOG-0.12.md), [0.8](CHANGELOG-0.8.md), [0.5](CHANGELOG-0.5.md), [0.4](CHANGELOG-0.4.md).

## 0.15.0

- REVIEW-2 fixes. Git guard: PowerShell script blocks, assignments (typed, chained), continuations, `<# #>`, `-Command:` and `| iex` are analysed or denied; a shell reading its script on stdin (heredoc, here-string, `/dev/stdin`-like paths, `source`, compound commands) has the body analysed, while a pipe or process substitution into it is `analysis-limit`; every bash arithmetic context treats `<<` as a shift; `$( )` in unquoted heredocs and `${...}`, and `$'...'` escapes, are analysed; `subtree push`, `send-pack` and `http-push` are leaf pushes. A data backstop denies heredoc, here-string or arithmetic text naming a git push or `--no-verify` (`analysis-limit`; pass such messages through a file); prose passes. Details in [git guard limits](hooks/git-guard-limits.md); probes in `tests/hooks/fixtures/git-rules-regression.json` (`probes`). PreCompact gives a subagent the generic focus text only and uses `context/latest.md` only when it names the session. Output-trim pruning skips a bad entry. CI runs the merge-train tests. The hooks README lists `pursue` as root-only. Rounds 6 and 7: a command name built at run time, wholly or in part (`$GIT`, `$(which git)`, `gi$(echo t)`, a backtick substitution), is `analysis-limit` when its words would be a git finding or include push or `--no-verify`; PowerShell comparisons are not heads; dashed git commands (`git-push`) are their subcommand.

- DCT-GUIDE2WF/7, new built-in workflow [debug-failure](workflows/debug-failure.js): locate, one debugger per hypothesis family with a ledger (default one, up to three), a refuting critic, an optional regression proof on the old and the repaired revision and an optional incident record draft; proposes the smallest repair, edits nothing, returns `pushed: false`. [Debugging](skills/debugging/SKILL.md) points to it script-first with the prose steps as fallback.


- DCT-GUIDE2WF/1, wires the built-in workflows into the procedures that use them, each with its prose fallback. Routine procedure workflows run without a trigger word; feature swarms still need one ([workflow scripts](guides/workflow-scripts.md#procedure-workflows)).

- DCT-ORIGWF/7, `review-fix` workflow.

- DCT-ORIGWF/8: `pr-backlog-sweep`.

- DCT-ORIGWF/16, `validate-queue` workflow.

- DCT-ORIGWF/20, escalate-only `shepherd-local`

- DCT-FRESHBASE/1, fresh-base worktrees. Root's admission fetches the remote base and cuts each worktree from `<remote>/<base>` instead of a possibly stale local base, recording `base_sha` in the worktree record and the brief ([worktrees](skills/worktrees/SKILL.md)); offline, it falls back to the remote-tracking base (then the local base only if none exists) and records why. The leaf's [preflight](skills/git-usage/SKILL.md#scope-and-preflight) warns when `base_sha` is not an ancestor of HEAD and never denies or rebases. Script: `scripts/fresh-base.mjs`, tests `node --test tests/fresh-base`.

- DCT-DEFECTCLASS, a defect-class ledger in [review gates](skills/review-gates/SKILL.md#triage): triage labels each accepted critic finding with its defect class, the [fix routing](skills/review-gates/SKILL.md#fix-routing) brief closes every instance of that class in the revised artifact under review, and [critic rounds](skills/review-gates/critic-rounds.md#delta-rounds) asks the next critic to confirm each class is closed.

- DCT-ATTACK: a threat model (auditor, or architect prototype) before single-leaf Frontier-trigger work; its items become acceptance checks, and the critic attacks them first. Eval `threat-model-gate`. Provisional: it ships before its blind-falsifier check (K3: a fresh auditor given only the original brief, compared with the round 1 to 3 classes) has run, and is dropped if coverage is under half. Follow-ups: K3 table in the PR (root); evals next run; `implement-node` workflow skips the step.

- WF-DCT/SPEC, host-neutral contracts and golden traces for the library: [orchestrations](orchestrations/README.md) (a contract, fixture and golden trace per script) and the Node harness `scripts/workflow-trace.mjs`, which fails when a prompt or call changes. Runs in the Docs workflow. The script headers of review-changes and swarm-roadmap gained the early-return `error` key, and swarm-roadmap marks `plan` optional when `nodes` is given; no behaviour or prompt changed, and the version is unchanged.

- DCT-ORIGWF/4, [capture-rule](workflows/capture-rule.js) workflow: an owner rule (verbatim) is located in its owner file, classified, edited through `implement-node` with a guard that no rule is removed or weakened unless `replaces` names it, given the next free version slot, and returned with its memory line as text. A contradicting existing rule blocks the edit until `replaces` names it. The script never writes memory, pushes or merges; root does. Pointer added in [recovery](skills/recovery/SKILL.md#persistent-memory).

- DCT-ORIGWF/9, `inbox --findings`. `scripts/inbox.mjs --findings <task-id> [--pointer <line>]` lists the findings of a task's newest result file: the block's findings array, else its false or null verdicts as `V<n>`; a file with no block lists its `F<n>`, `D<n>` or `R<n>` headings. `--pointer` checks the leaf's pointer line against that file and exits 1 on a mismatch. The script accepts nothing. The [dispatch skill](skills/dispatch/SKILL.md) names it, with a prose fallback. `--help` is added. Tests: `tests/hooks/inbox-findings.test.mjs`.

- Swarm trigger lexicon (WF-DCT/TRIGGERS): `orchestrations/triggers.json` is the machine-readable form of the swarm skill's Opt-in and Intensity ladder. It lists the tier words (1 to 3), the intensifiers and diminishers, the bare "full send" base, the clear and ordinary examples and the exclusion classes (ordinary sense, negated, quoted, code span, tool output). `scripts/swarm-lexicon.mjs` resolves a phrase to its tier, and the docs checker (rule 17) fails when the lexicon and `skills/swarm/SKILL.md` disagree.

- The swarm skill states the exclusion classes, the bare "full send" base (tier 2 moved up to tier 3) and the machine limit outside a trigger: work keeps its normal pace, and "stop cooking" ends a running swarm.

- Eval cases for each rung (tiers 1 to 3, the clamp at both ends) and each non-trigger class (negated, quoted, code span, injected tool output, borderline confirmation) under `evals/swarm-*`. They need a logged-in `claude` CLI to run, so they are not run in CI.

- Swarm trigger lexicon review round 4 (WF-DCT/TRIGGERS): the rung negatives exempt only an explicit "not tier N", "base is tier N" or "takes tier N as its base" line, so a wrong tier that shares words with a base clause fails; the loop-until-dry check rejects "not" on either side of the pattern; `triggersIn` skips a trigger led by "go" and keeps "fan-out" as one word, matching `resolveTier`; the lexicon rejects a tier key other than 1 to 3; the mega cook review grader checks reading-budget partitions; and `evals/swarm-rung-3-mega-ultracode` covers the tier-3 ceiling clamp.

- Swarm trigger lexicon review fixes (WF-DCT/TRIGGERS): every clear opt-in example must hold exactly one resolvable trigger (`triggersIn`), the exclusion strings are quoted from the skill and checked against it, only a bare "full send" drops a leading "go" (the skill names "go swarm" and "go cook" as non-triggers), and each rung's tier grader anchors to the line that names the request, rejects a denied tier, and has an adjacent-tier negative check and a skill-loaded check.

- DCT-ORIGWF/2, `publish-check` script. `node scripts/publish-check.mjs` verifies, read-only, what root checked by hand before a push or `gh pr create`: clean tree, head equals the reviewed head, claimed paths against the commit, the pointer line against the result file, and PR body fields. It returns JSON and an exit code; the push stays with root. [Git publication](skills/git-publication/SKILL.md#publish-check) names it, with the hand steps as the fallback. No index text changed. (Kept here because README.md is at its size budget.)

- DCT-GUIDE2WF/5, `implement-node` close stage and minimum models. `close: true` adds a documenter (PR title and body, docs touched or no-impact reason) and a scout (lesson candidates) after the critic loop; it is skipped at tier 1 unless `agentBudget` is raised, writes nothing to `learning/`, and leaves traces without `close` unchanged. Every `agent()` call in `implement-node` now sets an explicit model: scout and verifier on haiku, implementer, fixer and documenter on `model`, critic on `criticModel`, both defaulting to haiku (an omitted model inherits root's); `swarm-roadmap` threads `model` and `criticModel` through.

- DCT-GUIDE2WF/2, `fix-round` workflow script. Classifies a failing check (flake, infra, real), routes a real failure or a merge conflict to one implementer in the PR worktree, gates the fix diff with a critic (CI fix round checklist) until converged, and returns the reviewed commit; never pushes, reruns, writes the flake register or merges. Each stage sets its model at the minimum tier clamped by `ceiling`. Listed in `plugin.json`, the workflow scripts guide, the swarm table and the review-gates CI fix rounds section (script first, prose fallback).
