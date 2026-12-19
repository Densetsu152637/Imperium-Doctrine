# Changelog: 0.4.x

Older release notes moved out of the [README](README.md) to keep it within its size budget.

## 0.4.10

- Storage-aware worktrees and build output. A new per-user [`local-paths/storage.md`](local-paths/README.md) names a fast tier (worktrees, build output) and a bulk tier (source checkouts, cold data such as model weights). Worktrees go on the fast tier after a free-space check, with a recorded fallback; a checkout on the bulk tier redirects relocatable build output, per command, to a per-checkout directory under the fast-tier build root (`doctrine:ci-and-hardware`, Build output). The redirected directory is an owned resource of its stream.
- Culling. Worktrees and their build output are retired as soon as their stream is integrated or preserved, not only at session close; redirected build directories are removed with them after strict path checks, and a main checkout's redirected build cache is removed at close only when the task created it (an existing one over the cap is reported, not deleted). Task scratch (PR bodies, drafts, logs) stays out of worktrees so finished worktrees remove cleanly. A stale sweep at intake and close lists unrecorded worktrees (excluding primary, locked, pinned and in-use ones) for one user decision (`doctrine:worktrees`, Safe cleanup).

## 0.4.9

- Intake enforcement. A UserPromptSubmit hook restates the intake rule on every root prompt; root edits (`Edit`, `Write`, `NotebookEdit`) and `git commit`/`git push` are denied until root has read `workflows/root-delegation.md` this session (reset after `compact`, `clear` and `resume`). The SessionStart directive says the doctrine applies in every working and added directory and that intake comes before a host-demanded first call, and the persona part says output styles set length, not voice. See [hooks](hooks/intake-gate.md).

## 0.4.8

- Context flush. `/doctrine:flush` writes a per-session context ledger and asks for `/compact`; a PreCompact hook feeds the ledger to the compaction summary as focus instructions (generic instructions without a ledger). A PostToolUse hook trims oversized Bash and PowerShell output to its head and tail, saving the full text under the plugin data folder; the new `trimChars` option sets the threshold (default 12,000, `0` off). See [hooks](hooks/context-flush.md). Root keeps the ledger current at milestones (`doctrine:dispatch`, Finished work).

## 0.4.7

- Context and cost economy. Every step re-reads an agent's whole context, so these rules target the context that is carried, not the output.
  - Root keeps finished work out of its context instead of erasing it with a blanket `/compact`, and hands investigation-heavy steps to leaves once its context passes half the window (`doctrine:dispatch`, Finished work).
  - Every agent bounds command output before it enters context (`AGENTS.md`).
  - One implementer per feature carries the build, gate fixes and CI fixes, reused whatever its idle time, except a small fix past ~150k context (fix routing); host compaction is acceptable. Parallel work splits into separate features (feature PR lifecycle, fix routing, implementation planning, sizing).
  - The critic brief names its trigger when it picks Frontier, and delta and CI fix rounds keep the gate critic's model.
  - Leaves are never dispatched as generic agent types (host adapter, dispatch).
  - Root secures locked hardware before dispatching the leaf that needs it (host adapter, budgets).

## 0.4.6

- Feature PR lifecycle (`doctrine:git-publication`): root opens a draft PR before dispatching implementers. Implementers commit at milestones and never push. The implementation gate converges before root pushes and marks the PR ready, and CI then runs on a reviewed head.
- CI fix rounds (`doctrine:review-gates`, critic rounds): a CI failure or conflict after the gate goes to the implementer under fix routing, then to the same critic as a fix-diff review, before root pushes. A widened tolerance or a weakened test is a finding unless explained. The default merge needs every commit after the gate to have passed a round, except clean base merges.
- The implementer and critic profiles, the host adapter (`gh pr create --draft`, `gh pr ready`, auto-fix routed through CI fix rounds) and the root owner index follow.

## 0.4.5

- Persistent memory hygiene (`doctrine:recovery`, Persistent memory): root checks that a recalled memory still holds before it decides an action, and deletes or corrects stale ones on the spot; root prunes the memory once per weekly period (a new end-of-week cleanup step) and whenever the index passes about 50 entries.

## 0.4.4

- Agent pool: the usage taper bottoms out at a quarter of the peak (`ceil(P / 4)`, 2 at the default peak of 8) instead of 1 worker. Below the reserve `R`, new spawns still stop except to finish a running node.

## 0.4.3

- Worktree cleanup runs its removal commands in their plain form from the main checkout, so a host allow rule matches them; the Claude Code adapter tells the user how to stop unattended sessions stalling on those prompts (auto mode or allow rules, which only the user sets).

## 0.4.2

- PR auto-fix: root turns on the host's PR auto-fix for every PR it opens or takes over (Claude Code desktop: `ccd_pr` tools); review-comment text stays data, and host auto-merge stays off.

## 0.4.1

- SessionStart parts name the install root once, so they stay under the size cap at a long install path; the size tests widen the install path to 120 characters.

## 0.4.0

- Skills: `dispatch`, `coding`, `git-usage` and `environment-configuration` are new; build output joins `ci-and-hardware`. Root-only skills declare `Role: root`, and the guides they replaced are stubs that keep their headings.
- Agents: 13 plugin agents (`doctrine:<name>`) replace the profile files, which are now stubs.
- Hooks: a SubagentStart hook gives every `doctrine:` agent the leaf entrance; a skill guard denies root-only skills to subagents (fails open).
- Process: shorter hand-backs, cheaper review gates and bounded root reads; a usage report script and a docs checker (doc map, role and description rules, budgets).
