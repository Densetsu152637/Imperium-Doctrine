# Workflow scripts

Role: root. Lane: claude. Load when: running, porting or adding a built-in Doctrine workflow script.

The plugin ships saved workflows in [`workflows/`](../workflows) as `*.js` scripts, listed in `.claude-plugin/plugin.json` under `workflows`. The [swarm skill](../skills/swarm/SKILL.md) decides when to run one and how big it is; this guide covers how they run and how to add one.

## Running

- Claude Code runs a script as `/doctrine:<name>` or through the Workflow tool by name, with `args` as a JSON value (pass objects and arrays, not a JSON-encoded string).
- Opt-in: the host runs workflows when the user asks, types `ultracode`, or sets `/effort ultracode`. The owner's other trigger words (swarm, cook, go wide, fan out) are a standing instruction carried by the swarm skill's line in the SessionStart skills index and the root owner index; the host itself knows only its own keyword.
- A workflow agent of type `doctrine:<profile>` runs that profile. The leaf guards key on the host's subagent marker, which workflow agents are expected to carry; the scripts also state the push and PR rules in every prompt rather than relying on the hooks alone: an implementer pushes only its own feature branch and opens a draft PR; nothing marks a PR ready or merges.
- One swarm at a time. Workflow agents that build, test or run local models take their own `hardware_lock` lease (cpu, ram and disk; gpu and vram for local models), queue on refusal and never bypass it; check `hardware_lock` `status` before launch and state the planned concurrency.
- A run returns a structured value and a run id; resume an interrupted run with the same script and args and `resumeFromRunId`.

| Script | Main args | Returns |
| ------ | --------- | ------- |
| `swarm-review` | `repos`, optional `partitions`, `budget`, `known`, `report`, `tier` | coverage, per-partition counts, confirmed findings, PR-sized fix nodes |
| `review-changes` | `repo`, `range`, optional `brief`, `dimensions`, `tier` | verdict (`no-findings`, `findings`, `incomplete`), confirmed findings |
| `implement-node` | `id`, `brief`, `acceptance`, `branch`, optional `repo`, `worktree`, `checks`, `noBuilds`, `tier` | status, branch, worktree, commit, `pr` (draft PR URL), rounds, open findings, `pushed` |
| `swarm-roadmap` | `plan` or `nodes`, optional `repos`, `writers`, `maxWriters`, `stack`, `implementNode`, `tier` | size, delivered node results, failed, ready after merge, blocked |
| `research` | `question`, optional `context`, `modalities`, `depth`, `report`, `tier` | cited answer, confidence, claims, gaps, coverage |
| `innovate` | `problem`, optional `context`, `lenses`, `ideas`, `tier` | lenses, tiered ideas, synthesis, next steps |
| `debug-failure` | `symptom`, optional `expected`, `repro`, `repo`, `oldRev`, `newRev`, `incident`, `hypotheses`, `ceiling`, `models`, `tier` | cause, confidence, causal chain, evidence, rejected hypotheses, repair proposal, regression (fails on old, passes on new), incident record draft, unresolved; `pushed: false` |
| `fix-round` | `repo`, `branch`, `kind` (`ci` or `conflict`), `check` or `base`, `head`, optional `worktree`, `pr`, `register`, `known`, `securityBoundary`, `prior`, `noBuilds`, `ceiling`, `tier`, `maxRounds` | class, status (`fixed`, `rerun-recommended`, `unconverged`, `failed`), reviewed commit, rounds, open findings, proposed register entry; `pushed: false` |
| `triage-ci` | `checks` (name, os, log or logPath or url), optional `repo`, `pr`, `register`, `tier` | classified checks, cause groups with proposed routes |

The full contract of each script (every arg, the return shape) is its header comment. `swarm-roadmap` runs its child as `workflow('doctrine:implement-node')`, then the bare name on any error; that name resolution is untested on a live host, so pass `implementNode` (a name or `{ scriptPath }`) when it fails. Every script takes `tier` (default 2); tier 1 caps a run at 3 agents.

## Adding a script

- Begin with `export const meta = { name, description, whenToUse, phases }` as a pure literal: no variables, calls, spreads or template interpolation. `name` equals the file stem; `phases` lists every title used by `phase()` calls and `phase:` agent options, and nothing else.
- Plain JavaScript with the script API only: `agent`, `parallel`, `pipeline`, `phase`, `log`, `workflow`, `args`, `budget`. No `import`, `require`, `Date.now()`, `Math.random()` or argless `new Date()` (they break resume).
- Every `agentType` is a `doctrine:<agent>` literal (or a ternary of two) with a file in `agents/`.
- Document args and the return shape in a header comment; return structured results with honest coverage; never merge, mark a PR ready or rerun CI; only a script that runs an implementer pushes, and only that implementer's own feature branch as a draft PR.
- Add the script to `plugin.json` `workflows` and a `reference` entry to `scripts/doc-map.json`. `node scripts/check-docs.mjs` enforces all of this (rule 16).
