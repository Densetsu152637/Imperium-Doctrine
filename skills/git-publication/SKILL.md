---
name: git-publication
description: "Root only. Pushes, pull requests and merges: starting-on-main authorization, root session-end push, PR and merge rules."
---

# Git publication

Role: root. Load when: starting feature work that ends in a pull request, pushing, opening or merging pull requests, and the root session-end push. Leaves commit and report the SHA instead.

Establish starting-branch evidence during local preflight; switching branches later grants no starting-main authority.

## Starting-on-main authorization

Root, whose assigned checkout is already on `main` at the start of its work (including when `main` is the default branch), may push validated, committed work to `origin/main` without further permission. Leaves never push, whatever their starting branch or assignment; a hook denies `git push` inside subagents. A leaf commits and returns its result, and root pushes the accepted work once root records it `accepted` and root's [review gates](${CLAUDE_PLUGIN_ROOT}/workflows/root-review.md#gates) have passed or do not apply. Normal fast-forward pushes only: explicit no-push instructions, required checks, branch protections, and higher-priority or host restrictions still apply.

## Root session-end push

When finishing a session with repository work, root must push all commits reachable from the branch being worked on to the same branch on `origin`, including commits that predate the current task. This is the default push authorization; explicit no-push instructions and higher-priority or host restrictions take precedence. Leaves never push: they return committed results for root to review, integrate and push (see [starting-on-main authorization](#starting-on-main-authorization)).

1. Complete required integration, validation, reviews, task-owned commits, and worktree reconciliation. Confirm the checkout, branch, commit SHA, and `origin` URL under [scope and preflight](${CLAUDE_PLUGIN_ROOT}/skills/git-usage/SKILL.md#scope-and-preflight); if the destination is unclear, do not choose another branch or remote.
2. Push only that branch with an explicit destination, for example `git push origin "HEAD:refs/heads/<branch>"` (replace `<branch>`). If upstream tracking is missing, add `--set-upstream` to this same push. Never use `--all`, `--mirror`, tag pushes, or force options for this default.
3. Verify the matching `origin` branch contains the final local commit (under step 4, the last reviewed head); report branch, SHA, and outcome. A rejected or unverified push is not completion.
4. On a ready PR in a [CI fix round](${CLAUDE_PLUGIN_ROOT}/skills/review-gates/SKILL.md#ci-fix-rounds), push only up to the last head the critic reviewed; keep unreviewed commits local and report them as unpushed.
5. If a missing remote, detached HEAD, authentication, permissions, non-fast-forward rejection, protection, no-push instruction, or another blocker prevents the push, preserve local commits and report the blocker, unpushed SHA(s), and recovery owner. Do not bypass restrictions, rewrite shared history, or substitute another destination.

## Feature PR lifecycle

<a id="feature-pr-lifecycle"></a>Root runs every non-trivial implementation or refactor ([goals](${CLAUDE_PLUGIN_ROOT}/workflows/AGENTS.root.md#goals)) through one draft PR, also when it starts on `main`; a direct push under [starting-on-main authorization](#starting-on-main-authorization) is only for trivial work or work the user authorizes to skip the PR. This section is the authorization to open, update, mark ready and merge that PR. The implementer, critic and root each own one part of the loop:

1. **Open.** Before dispatching implementers, root creates the feature branch and opens a draft PR against the integration branch, with a description of the problem, the goals, scope and non-goals, and the plan document path if there is one. GitHub needs one commit on the branch: the plan document where there is one, otherwise an empty `chore: open draft for <feature>` commit, the one exception to "no empty commits" ([commit before ending work](${CLAUDE_PLUGIN_ROOT}/skills/git-usage/SKILL.md#commit-before-ending-work)).
2. **Build.** One implementer builds the feature and makes every later fix (gate findings and CI fix rounds), reused by follow-up whatever its idle time, except a small fix on a context of about 150k tokens or more ([fix routing](${CLAUDE_PLUGIN_ROOT}/skills/review-gates/SKILL.md#fix-routing)); host compaction of its context is acceptable. Work that needs parallel implementers is split into separate features, each with its own draft PR. The implementer commits at each working milestone in its worktree and never pushes. Root integrates their commits on the feature branch and runs the local checks, but does not push the branch until the gate in step 3 converges. The [root session-end push](#root-session-end-push) still applies, as a checkpoint of a PR that stays a draft; CI that runs on a draft head does not count as review.
3. **Review.** Once integration and local validation are done, root runs the implementation gate (`doctrine:review-gates`) on the branch diff against its base. Accepted findings go back to the implementer and then to the same critic, until the gate converges.
4. **Ready.** Once the gate has converged and any improvement pass has stopped, root pushes that head, brings the PR title and description in line with the final diff, marks the PR ready for review (`gh pr ready`), and turns on [PR auto-fix](#pr-auto-fix). CI runs on that head.
5. **CI loop.** If CI fails, root does not fix and push directly. Each failure goes through a [CI fix round](${CLAUDE_PLUGIN_ROOT}/skills/review-gates/SKILL.md#ci-fix-rounds): the fix is made under fix routing (by the implementer, or by root for a small mechanical fix), the same critic reviews the fix diff, and only the reviewed head is pushed. This repeats until CI is green.
6. **Merge.** Root merges under the [default merge](#default-merge) once CI is green on a head the critic has reviewed.

A merge of the base branch that resolves no conflicts needs no critic round; a conflict resolution does. Work that ends in no PR (a direct push, or results kept local) skips steps 1, 4 and 5 but keeps the gate.

## Multi-repository changes

Applies when one change spans several repositories (for example a library and its consumers, or a plugin and the repository that pins its version).

- Each repository gets its own branch, draft PR, goals, checkpoints and review gates under the [feature PR lifecycle](#feature-pr-lifecycle). Cross-link the PRs in their descriptions.
- Merge, and release where needed (skill `doctrine:operations`, release), in dependency order: the repository others consume first, then each dependent.
- Before merging a dependent, check that its version pins (manifests, lockfiles, version-pin tests) name the merged or released version of each dependency.
- The [root session-end push](#root-session-end-push) applies to each repository; report branch, SHA and outcome per repository.

## Pull requests and merge rules

- When creating or changing workflow files, load [GitHub Actions guidance](${CLAUDE_PLUGIN_ROOT}/guides/github-actions.md).
- Use the repository's PR template when present; otherwise describe the problem, resulting behavior, context, validation, and remaining limitations.
- Required CI/CD checks, including configured GitHub Actions, must pass for the revision being merged. Local checks do not replace required CI; unavailable checks are unverified, not passed.
- Local act fallback: only when hosted GitHub Actions checks did not run or failed for a recorded cause outside the revision (runner outage, billing, quota), a merge or push may proceed if every required job passes in a [local act rehearsal](${CLAUDE_PLUGIN_ROOT}/guides/github-actions-local.md) of that exact revision. Record the revision, each job's local result and the hosted failure cause, and report that hosted CI did not pass. It never applies when the failure reproduces in act or when branch protection requires the hosted check. Branch protections, required reviews and explicit user instructions still apply.
- <a id="default-merge"></a>**Default merge.** Agents may accept and merge any PR, including one they authored, without a separate human approval: once required checks pass on the head being merged and root's [review gates](${CLAUDE_PLUGIN_ROOT}/workflows/root-review.md#gates) have passed on that head or do not apply, merge it with the repository's merge method. Every commit after the head that the gate and any improvement pass last reviewed must have passed a [CI fix round](${CLAUDE_PLUGIN_ROOT}/skills/review-gates/SKILL.md#ci-fix-rounds), except base merges that resolve no conflicts. A small-diff self-check (`doctrine:review-gates`, Self-check) is not a passed gate for merging without asking: root runs a critic gate first, or holds the PR and asks the user. Hold a PR open instead only when the user asks for it not to be merged immediately (for example "don't merge", "leave it open for review", "hold"); then report the PR URL and that it awaits the user. Repository-mandated reviews and branch protections still apply; if one blocks the merge (for example GitHub refusing self-approval), report the blocker rather than bypassing it.
- <a id="pr-auto-fix"></a>**PR auto-fix.** Right after marking a PR ready (or opening one ready), or taking one over, root turns on the host's PR auto-fix where the host has one, so CI failures, conflicts and review comments wake root to fix them; see the host adapter (Claude Code: [hardware lock and CI](${CLAUDE_PLUGIN_ROOT}/guides/host-adapters.md#hardware-lock-and-ci), PR auto-fix). Auto-fix never merges, and root never turns on host auto-merge: it merges only under the [default merge](#default-merge).
- Tag pushes and package or release publishes are outside every push authorization here: root runs them only after the user authorizes them under the release gates of skill `doctrine:operations`.
- Keep PR title and description aligned with the final diff. Do not message reviewers unless authorized.
- After confirmed merge, retire the task-owned worktree under [safe cleanup](${CLAUDE_PLUGIN_ROOT}/guides/git-worktrees.md#safe-cleanup), then delete its source branch when no longer needed under the cleanup order. Preserve branches still used by another stream; record anything deferred as `retained`. Worktree retirement also applies to preserved results that need no PR merge.
