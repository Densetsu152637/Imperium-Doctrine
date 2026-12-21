# Workflow scripts

Role: root. Lane: claude. Load when: running, porting or adding a built-in Doctrine workflow script.

The plugin ships saved workflows in [`workflows/`](../workflows) as `*.js` scripts, listed in `.claude-plugin/plugin.json` under `workflows`. The [swarm skill](../skills/swarm/SKILL.md) decides when to run one and how big it is; this guide covers how they run and how to add one.

## Running

- Claude Code runs a script as `/doctrine:<name>` or through the Workflow tool by name, with `args` as a JSON value (pass objects and arrays, not a JSON-encoded string).
- Opt-in: the host runs workflows when the user asks, types `ultracode`, or sets `/effort ultracode`. Procedure workflows run without a trigger word under the Doctrine default ([below](#procedure-workflows)); feature swarms still need one. The owner's other trigger words (swarm, cook, go wide, fan out) are a standing instruction carried by the swarm skill's line in the SessionStart skills index and the root owner index; the host itself knows only its own keyword.
- A workflow agent of type `doctrine:<profile>` runs that profile. The leaf guards key on the host's subagent marker, which workflow agents are expected to carry; the scripts also state the push and PR rules in every prompt rather than relying on the hooks alone: an implementer pushes only its own feature branch and opens a draft PR; nothing marks a PR ready or merges.
- One swarm at a time. Workflow agents that build, test or run local models take their own `hardware_lock` lease (cpu, ram and disk; gpu and vram for local models), queue on refusal and never bypass it; check `hardware_lock` `status` before launch and state the planned concurrency.
- A run returns a structured value and a run id; resume an interrupted run with the same script and args and `resumeFromRunId`.

| Script | Main args | Returns |
| ------ | --------- | ------- |
| `swarm-review` | `repos`, optional `partitions`, `budget`, `known`, `report`, `tier` | coverage, per-partition counts, confirmed findings, PR-sized fix nodes |
| `review-changes` | `repo`, `range`, optional `brief`, `dimensions`, `tier`, `gate` (`implementation` or `plan`), `diffKind`, `improve` (or `force`), `combined`, `smallDiff`, `boundaryTouched`, `checksGreen`, `agentBudget` | verdict (`no-findings`, `findings`, `incomplete`, or `self-check` on the small-diff path), confirmed findings; with `smallDiff`, `gate` (`critic` or `self-check`) and `mergeGate` (false on a self-check); with `improve`, up to 3 `improvements` and `outOfScope`, or `skipped` with the reason (`under-150-lines`, `mechanical`, `docs-only`, `not-converged`, `tier-1-budget`); `diffLines` when the diff was counted |
| `implement-node` | `id`, `brief`, `acceptance`, `branch`, optional `repo`, `worktree`, `checks`, `noBuilds`, `tier`, `improve` (or `force`), `combined`, `diffKind` | status, branch, worktree, commit, `pr` (draft PR URL), rounds, open findings, `pushed`; with `improve`, `improvements`, `outOfScope` and `skipped` as above |
| `review-fix` | `findings` or `reportPaths`, `repos`, optional `writers`, `maxWriters`, `ownedElsewhere`, `branchPrefix`, `notes`, `noBuilds`, `ceiling`, `tier` | nodes (finding ids, commit, status), skipped with reasons, handed to root; `pushed: false` |
| `swarm-roadmap` | `plan` or `nodes`, optional `repos`, `writers`, `maxWriters`, `stack`, `implementNode`, `tier` | size, delivered node results, failed, ready after merge, blocked |
| `research` | `question`, optional `context`, `modalities`, `depth`, `report`, `tier` | cited answer, confidence, claims, gaps, coverage |
| `innovate` | `problem`, optional `context`, `lenses`, `ideas`, `tier` | lenses, tiered ideas, synthesis, next steps |
| `debug-failure` | `symptom`, optional `expected`, `repro`, `repo`, `oldRev`, `newRev`, `incident`, `hypotheses`, `ceiling`, `models`, `tier` | cause, confidence, causal chain, evidence, rejected hypotheses, repair proposal, regression (fails on old, passes on new), incident record draft, unresolved; `pushed: false` |
| `fix-round` | `repo`, `branch`, `kind` (`ci` or `conflict`), `check` or `checks` (every failing job of the head, read in one pass), `base`, `head`, optional `worktree`, `worktreeHead` (a moved head is `skipped-stale` with no agent), `pr`, `register`, `known`, `securityBoundary`, `prior`, `noBuilds`, `preflight` (commands run under a lease), `slotAssignment` (`{ name, file, from, to }`, verified by grep), `ceiling`, `tier`, `maxRounds` | class, status (`fixed`, `unverified` when a lease was refused, `rerun-recommended`, `unconverged`, `failed`, `skipped-stale`), reviewed commit, rounds, open findings, `ciMustCover` when a lease was refused, proposed register entry; a format-only failure is fixed at Economy; `pushed: false` |
| `capture-rule` | `rule`, `repo`, optional `memoryIndex`, `base`, `ceiling`, `replaces`, `branch`, `tier` | class, target paths, branch, commit, version slot, replaced locators, contradictions, memory line; `pushed: false` |
| `triage-ci` | `checks` (name, os, log or logPath or url), optional `repo`, `pr`, `register`, `tier` | classified checks, cause groups with proposed routes |
| `pr-backlog-sweep` | `repos` (name, slug, base, path), optional `prs`, `mode` (`backlog` or `deps`), `register`, `securityLabels`, `actRehearsals` (repo, n, head, passed), `ceiling`, `tier` | per-PR class, evidence, action (including `act-fallback`) and `after` chain; close candidates; owner decisions; unverified; `pushed: false` |
| `validate-queue` | `branches` (repo, ref, commands, os, label), optional `leaseWaitMin`, `cores`, `onTimeout`, `cleanup`, `worktreeRoot`, `tier` | per-branch command exits and status (`pass`, `fail`, `unverified`), `relyOnCi`, `worktreesLeft`; `pushed: false` |
| `shepherd-local` | `session` or `start` (`env`, `profile`, `model`, `prompt`), optional `worktree`, `folders`, `maxTurns`, `ceiling`, `tier` | outcome, commit and `claimsVerified`, `escalated` (each with its reason; escalate-only, `answered` stays empty), `loopSuspected`; `pushed: false` |

The full contract of each script (every arg, the return shape) is its header comment. `swarm-roadmap` runs its child as `workflow('doctrine:implement-node')`, then the bare name on any error; that name resolution is untested on a live host, so pass `implementNode` (a name or `{ scriptPath }`) when it fails. Every script takes `tier` (default 2); tier 1 caps a run at 3 agents.

## Procedure workflows

Doctrine default: routine procedure workflows run without a trigger word unless the user opts out; feature swarms still need one. The user's own `CLAUDE.md` can change this default.

- Procedure workflows are the scripts a prose owner runs as a routine step: `review-changes` (the implementation gate), `implement-node` (one node's build and critic loop) and `triage-ci` (red checks). Each owner points to its script first and keeps its policy. The owner's steps remain the fallback where no workflow runner exists.
- Feature swarms are `swarm-review`, `swarm-roadmap`, `research` and `innovate`. They fan out wide or open a question, so they run when the owner opts in with a swarm trigger word or asks for them by name ([swarm skill](../skills/swarm/SKILL.md)).
- Every workflow leaves root's decisions to root: accepting or rejecting a finding, owner decisions, push, merge, tag, publish, memory edits and the model ceiling. None of them pushes, merges or publishes. `implement-node` also returns `pushed: false` and a handoff.
- Tier: `tier` is 1 to 3, default 2. Tier 1 caps a run at 3 agents, children included. The [swarm skill](../skills/swarm/SKILL.md#intensity-ladder) states what each tier adds.
- Models: each stage sets `model` and `effort` in `agent(..., { model, effort })` at the minimum capable tier: Economy for explorers, validators and extraction; Specialist for implementers, debuggers, critics, documenters and navigators; Frontier only for a security-boundary auditor, a hard architect stage, or after a recorded capability gap ([model and effort](../skills/dispatch/model-and-effort.md)). Model names come from `args.models`, with the host's names as defaults, never from a profile name. Every `agent()` call in a shipped script passes `model`, and the docs checker (rule 16) fails a call without one, so no stage inherits root's model.
- Ceiling: `args.ceiling` is `light`, `balanced` or `heavy`. It clamps each stage's model. A stage above the ceiling uses the ceiling and logs that it did. Root chooses the ceiling.
- Nesting: one level under Claude Code. A composite workflow calls at most one child through `workflow()`, and a composite is never itself a child. Under the Imperium runtime a workflow may nest up to 5 levels, as script nesting only: each level is still a script stage, never a manager agent that decides scope. `swarm-roadmap` calls `implement-node`, so no workflow calls `swarm-roadmap`; a workflow that needs a composite has root run it afterwards.
- Registration files are append-only. Adding a workflow adds lines and never reorders or rewrites an existing one: `.claude-plugin/plugin.json` (`workflows`), `scripts/doc-map.json`, the table above, the [swarm library](../skills/swarm/SKILL.md#workflow-library) and the dry-run cases in `tests/check-docs/workflow-scripts.mjs`. Concurrent PRs then conflict only on the same line. The skills index names each workflow from its meta, so it needs no entry.

## Adding a script

- Begin with `export const meta = { name, description, whenToUse, phases }` as a pure literal: no variables, calls, spreads or template interpolation. `name` equals the file stem; `phases` lists every title used by `phase()` calls and `phase:` agent options, and nothing else.
- Plain JavaScript with the script API only: `agent`, `parallel`, `pipeline`, `phase`, `log`, `workflow`, `args`, `budget`. No `import`, `require`, `Date.now()`, `Math.random()` or argless `new Date()` (they break resume).
- Every `agentType` is a `doctrine:<agent>` literal (or a ternary of two) with a file in `agents/`.
- Document args and the return shape in a header comment; return structured results with honest coverage; never merge, mark a PR ready or rerun CI; only a script that runs an implementer pushes, and only that implementer's own feature branch as a draft PR.
- Add the script to `plugin.json` `workflows` and a `reference` entry to `scripts/doc-map.json`. `node scripts/check-docs.mjs` enforces all of this (rule 16).
