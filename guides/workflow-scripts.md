# Workflow scripts

Role: root. Lane: claude. Load when: running, porting or adding a built-in Doctrine workflow script.

The plugin ships saved workflows in [`workflows/`](../workflows) as `*.js` scripts, listed in `.claude-plugin/plugin.json` under `workflows`. The [swarm skill](../skills/swarm/SKILL.md) decides when to run one and how big it is; this guide covers how they run and how to add one.

## Running

- Claude Code runs a script as `/doctrine:<name>` or through the Workflow tool by name, with `args` as a JSON value (pass objects and arrays, not a JSON-encoded string).
- Opt-in: the host runs workflows when the user asks, types `ultracode`, or sets `/effort ultracode`. Procedure workflows run without a trigger word under the owner's standing opt-in ([below](#procedure-workflows)); feature swarms still need one. The owner's other trigger words (swarm, cook, go wide, fan out) are a standing instruction carried by the swarm skill's line in the SessionStart skills index and the root owner index; the host itself knows only its own keyword.
- A workflow agent of type `doctrine:<profile>` runs that profile. The leaf guards key on the host's subagent marker, which workflow agents are expected to carry; the scripts also state the no-push, no-merge rule in every prompt rather than relying on the hooks alone.
- One swarm at a time. Workflow agents that build, test or run local models take their own `hardware_lock` lease (cpu, ram and disk; gpu and vram for local models), queue on refusal and never bypass it; check `hardware_lock` `status` before launch and state the planned concurrency.
- A run returns a structured value and a run id; resume an interrupted run with the same script and args and `resumeFromRunId`.

| Script | Main args | Returns |
| ------ | --------- | ------- |
| `swarm-review` | `repos`, optional `partitions`, `budget`, `known`, `report`, `tier` | coverage, per-partition counts, confirmed findings, PR-sized fix nodes |
| `review-changes` | `repo`, `range`, optional `brief`, `dimensions`, `tier` | verdict (`no-findings`, `findings`, `incomplete`), confirmed findings |
| `implement-node` | `id`, `brief`, `acceptance`, `branch`, optional `repo`, `worktree`, `checks`, `noBuilds`, `tier` | status, branch, worktree, commit, rounds, open findings; `pushed: false` |
| `swarm-roadmap` | `plan` or `nodes`, optional `repos`, `writers`, `maxWriters`, `stack`, `implementNode`, `tier` | size, delivered node results, failed, ready after merge, blocked |
| `research` | `question`, optional `context`, `modalities`, `depth`, `report`, `tier` | cited answer, confidence, claims, gaps, coverage |
| `innovate` | `problem`, optional `context`, `lenses`, `ideas`, `tier` | lenses, tiered ideas, synthesis, next steps |
| `triage-ci` | `checks` (name, os, log or logPath or url), optional `repo`, `pr`, `register`, `tier` | classified checks, cause groups with proposed routes |

The full contract of each script (every arg, the return shape) is its header comment. `swarm-roadmap` runs its child as `workflow('doctrine:implement-node')`, then the bare name on any error; that name resolution is untested on a live host, so pass `implementNode` (a name or `{ scriptPath }`) when it fails. Every script takes `tier` (default 2); tier 1 caps a run at 3 agents.

## Procedure workflows

Owner decision (2026-12-21): routine procedure workflows run without a trigger word, and feature swarms still need one. Plugin text records this decision but cannot grant it; the standing permission lives in the owner's own `CLAUDE.md`.

- Procedure workflows are the scripts a prose owner runs as a routine step: `review-changes` (the implementation gate), `implement-node` (one node's build and critic loop) and `triage-ci` (red checks). Each owner points to its script first and keeps its policy. The owner's steps remain the fallback where no workflow runner exists.
- Feature swarms are `swarm-review`, `swarm-roadmap`, `research` and `innovate`. They fan out wide or open a question, so they run when the owner opts in with a swarm trigger word or asks for them by name ([swarm skill](../skills/swarm/SKILL.md)).
- Every workflow leaves root's decisions to root: accepting or rejecting a finding, owner decisions, push, merge, tag, publish, memory edits and the model ceiling. Each returns `pushed: false` and a handoff.
- Tier: `tier` is 1 to 3, default 2. Tier 1 caps a run at 3 agents, children included. The [swarm skill](../skills/swarm/SKILL.md#intensity-ladder) states what each tier adds.
- Models: each stage sets `model` and `effort` in `agent(..., { model, effort })` at the minimum capable tier: Economy for explorers, validators and extraction; Specialist for implementers, debuggers, critics, documenters and navigators; Frontier only for a security-boundary auditor, a hard architect stage, or after a recorded capability gap ([model and effort](../skills/dispatch/model-and-effort.md)). Model names come from `args.models`, with the host's names as defaults, never from a profile name. The seven shipped scripts do not set per-stage models yet, so their stages inherit root's model; retrofitting them is a separate change.
- Ceiling: `args.ceiling` is `light`, `balanced` or `heavy`. It clamps each stage's model. A stage above the ceiling uses the ceiling and logs that it did. Root chooses the ceiling.
- Nesting: one level. A composite workflow calls at most one child through `workflow()`, and a composite is never itself a child. `swarm-roadmap` calls `implement-node`, so no workflow calls `swarm-roadmap`; a workflow that needs a composite has root run it afterwards.
- Registration files are append-only. Adding a workflow adds lines and never reorders or rewrites an existing one: `.claude-plugin/plugin.json` (`workflows`), `scripts/doc-map.json`, the table above, the [swarm library](../skills/swarm/SKILL.md#workflow-library) and the dry-run cases in `tests/check-docs/workflow-scripts.mjs`. Concurrent PRs then conflict only on the same line. The skills index names each workflow from its meta, so it needs no entry.

## Adding a script

- Begin with `export const meta = { name, description, whenToUse, phases }` as a pure literal: no variables, calls, spreads or template interpolation. `name` equals the file stem; `phases` lists every title used by `phase()` calls and `phase:` agent options, and nothing else.
- Plain JavaScript with the script API only: `agent`, `parallel`, `pipeline`, `phase`, `log`, `workflow`, `args`, `budget`. No `import`, `require`, `Date.now()`, `Math.random()` or argless `new Date()` (they break resume).
- Every `agentType` is a `doctrine:<agent>` literal (or a ternary of two) with a file in `agents/`.
- Document args and the return shape in a header comment; return structured results with honest coverage; never push, merge or rerun CI.
- Add the script to `plugin.json` `workflows` and a `reference` entry to `scripts/doc-map.json`. `node scripts/check-docs.mjs` enforces all of this (rule 16).
