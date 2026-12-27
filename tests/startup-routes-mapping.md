# Startup routes: compaction mapping (reviewed)

Reviewed before/after mapping of the startup-route entries ([routes test](check-docs/routes.mjs), snapshot [startup-routes.json](startup-routes.json)) for the compaction of the always-loaded files. Before: `9856491` (the startup files there are identical to `2b86584`). After: the compaction head. Keys are normalised trigger texts (index rows) or the first six words of a paragraph or bullet (prose). Status: `same` (key and routes unchanged), `reworded` (routes unchanged, trigger or prose reworded with the same scope), `REMOVED` (justified below). No entry changes its routes. Totals: 69 entries before; 51 same, 14 reworded, 4 removed.

Removed entries, each still routed:

- AGENTS.md "Load up front only what your…": the parenthetical links to the owner index and leaf index; both links stay in AGENTS.md's Scope and policy ownership bullets.
- AGENTS.root.md "Trigger to section table for root…": its "Leaves use the leaf index" link; the Shared owners line still links the leaf index.
- AGENTS.root.md "Own scope, dependencies…": the link to AGENTS.md execution defaults; AGENTS.md is always loaded.
- AGENTS.root.md "For a substantial verified completion…": now the owner-index row "Close-out of a substantial verified completion, before the final report" (`doctrine:review-gates`, Completion celebration).

Reworded triggers keep their scope: "(manuscript scope)" replaces the old Skip-unless cell "The manuscript scope applies"; "new functions, modules or substantial logic" and "on shared hardware" and "when assigned" replace the old Skip-unless cells of those rows.

## DCT-ECC root routes

| Before | After | Routes |
| --- | --- | --- |
| looking up failure lessons | lesson lookup or maintenance; reviewing supplied corrections or rules; lesson status or pending age; lesson bundle preview; authorized private lesson export | learning/README.md#using-lessons, learning/failure-catalog.md#index |
| first checkpoint; before handoff or expected context loss; recovery before substantive execution, dispatch or publication | first checkpoint; before handoff or expected context loss; recovery before substantive execution, dispatch or publication; standalone checkpoint comparison or approved estimate of installed context overhead | doctrine:recovery#checkpoint evidence, doctrine:recovery#context recovery, doctrine:recovery#installed context overhead |

The added triggers apply to root intake. Lesson review and export keep their existing private scope and authorization. Checkpoint comparison opens Checkpoint evidence and uses the existing source, revision and scope checks. An approved estimate opens Installed context overhead. Requests for live headroom stay with host usage reporting.

## DCT-RULE/MAIN startup routes

| File | Before | After | Route |
| --- | --- | --- | --- |
| IMPERIUM.md | load the matching section of the | load the matching imperium adapter section. | hosts/imperium.md |
| AGENTS.md | — | follow the worktree policy. no ad | skills/git-usage/SKILL.md#repository-edit-locations |

## Compaction mapping

| File | Kind | Before | After | Routes | Status |
| --- | --- | --- | --- | --- | --- |
| CLAUDE.md | prose | under claude code, root loads only | (same) | guides/host-adapters.md#additional-folders, guides/host-adapters.md#claude-code, guides/host-adapters.md#dispatch-and-agents, guides/host-adapters.md#hardware-lock-and-ci, guides/host-adapters.md#loading, guides/host-adapters.md#model-and-effort, guides/host-adapters.md#telemetry-and-usage, guides/host-adapters.md#worktrees | same |
| AGENTS.md | prose | root is the top-level conversation agent | (same) | workflows/AGENTS.root.md, workflows/AGENTS.root.md#owner-index | same |
| AGENTS.md | prose | leaf is every dispatched agent. load | (same) | workflows/AGENTS.leaf.md, workflows/AGENTS.leaf.md#leaf-index | same |
| AGENTS.md | prose | load up front only what your | - | workflows/AGENTS.leaf.md#leaf-index, workflows/AGENTS.root.md#owner-index | REMOVED |
| AGENTS.md | prose | after compaction or resume, summaries are | (same) | doctrine:recovery#context recovery | same |
| AGENTS.md | prose | stop exploration and checks when acceptance | (same) | guides/validation.md#shared-validation-rules | same |
| workflows/AGENTS.leaf.md | prose | with agents.md, your brief, your profile | (same) | AGENTS.md, workflows/AGENTS.leaf.md#leaf-index | same |
| workflows/AGENTS.leaf.md | prose | heavy hardware runs: your commands are | (same) | guides/validation.md#shared-hardware-tests | same |
| workflows/AGENTS.leaf.md | prose | when inputs, authority or progress are | (same) | skills/recovery/stalls.md | same |
| workflows/AGENTS.leaf.md | prose | when you change files or run | (same) | guides/validation.md#shared-validation-rules | same |
| workflows/AGENTS.leaf.md | prose | for owned repository changes, apply commit | (same) | doctrine:git-usage | same |
| workflows/AGENTS.leaf.md | prose | return once with status ready for | (same) | templates/subagent-result.md#compact-schema | same |
| workflows/AGENTS.leaf.md | row | external evidence; comparing external options | (same) | doctrine:research | same |
| workflows/AGENTS.leaf.md | row | research for a paper or manuscript | research for a paper or manuscript (manuscript scope) | doctrine:research#paper documentation | reworded |
| workflows/AGENTS.leaf.md | row | incorrect behavior or incidents | (same) | doctrine:debugging | same |
| workflows/AGENTS.leaf.md | row | datasets, statistical claims, numerical analysis | (same) | doctrine:data-analysis | same |
| workflows/AGENTS.leaf.md | row | architecture, interface migrations, design decisions | (same) | doctrine:architecture | same |
| workflows/AGENTS.leaf.md | row | upgrades, migrations, releases, infrastructure, performance, loops | (same) | doctrine:operations | same |
| workflows/AGENTS.leaf.md | row | threats and vulnerabilities | (same) | doctrine:security-assessment | same |
| workflows/AGENTS.leaf.md | row | interactive journeys | (same) | doctrine:browser-verification | same |
| workflows/AGENTS.leaf.md | row | actual images, audio or video | (same) | doctrine:media-analysis | same |
| workflows/AGENTS.leaf.md | row | changing or reviewing code, new functions or modules | (same) | doctrine:coding#apply these rules | same |
| workflows/AGENTS.leaf.md | row | implementation or refactor deliverables; tests; finishing code work | (same) | doctrine:coding#documentation alignment, doctrine:coding#validation and completion | same |
| workflows/AGENTS.leaf.md | row | docs, specs, reports; first work in a new repo | (same) | doctrine:coding#onboarding, doctrine:coding#writing | same |
| workflows/AGENTS.leaf.md | row | structure and design of non-trivial code | structure and design of new functions, modules or substantial logic | doctrine:coding#language defaults, doctrine:coding#pattern guides | reworded |
| workflows/AGENTS.leaf.md | row | running checks or reporting results | (same) | guides/validation.md#shared-validation-rules | same |
| workflows/AGENTS.leaf.md | row | builds, tests or lints the project's ci covers | (same) | doctrine:ci-and-hardware#ci-first checks, doctrine:ci-and-hardware#parallel ci with parallel workers | same |
| workflows/AGENTS.leaf.md | row | extensive hardware tests | extensive tests on shared hardware | doctrine:ci-and-hardware#shared hardware tests | reworded |
| workflows/AGENTS.leaf.md | row | edits and commits | (same) | doctrine:git-usage#branches and commits, doctrine:git-usage#commit before ending work, doctrine:git-usage#scope and preflight | same |
| workflows/AGENTS.leaf.md | row | working in an assigned worktree | (same) | doctrine:worktrees#handoff gate and recovery, doctrine:worktrees#worker boundary | same |
| workflows/AGENTS.leaf.md | row | builds writing compiler or bundler output | (same) | doctrine:ci-and-hardware#build output | same |
| workflows/AGENTS.leaf.md | row | pushing | (same) | doctrine:git-publication | same |
| workflows/AGENTS.leaf.md | row | github actions workflows; local rehearsal | github actions workflows; local rehearsal when assigned | doctrine:github-actions | reworded |
| workflows/AGENTS.leaf.md | row | application containers or compose services | (same) | doctrine:containers | same |
| workflows/AGENTS.leaf.md | row | configuration or secrets | (same) | doctrine:environment-configuration | same |
| workflows/AGENTS.leaf.md | row | stalls, missing inputs or limits | (same) | skills/recovery/stalls.md | same |
| workflows/AGENTS.leaf.md | row | host tool names | (same) | CLAUDE.md, guides/host-adapters.md#claude-code | same |
| workflows/AGENTS.leaf.md | row | lessons | (same) |  | same |
| workflows/AGENTS.root.md | prose | this file owns overall task responsibility | (same) | workflows/AGENTS.root.md#owner-index | same |
| workflows/AGENTS.root.md | prose | the user's personality selection is injected | the sessionstart hook injects the user's | personalities/README.md#selection | reworded |
| workflows/AGENTS.root.md | prose | trigger to section table for root; | - | workflows/AGENTS.leaf.md#leaf-index | REMOVED |
| workflows/AGENTS.root.md | row | intake of any task | (same) | personalities/README.md#selection, personalities/catalogue.md, workflows/root-delegation.md#delegation-default | same |
| workflows/AGENTS.root.md | row | intake of implementation work: check the project's plans location (established, else docs/plans/) for a plan | implementation intake: look for a plan in the project's plans location (established, else docs/plans/) | doctrine:implementation-planning#pickup | reworded |
| workflows/AGENTS.root.md | row | substantial vague implementation, explicit multi-component planning, or work a project plan document covers | substantial vague implementation, explicit multi-component planning, or work a plan document covers | doctrine:implementation-planning, templates/staged-plan.md | reworded |
| workflows/AGENTS.root.md | row | delegating, assigning, redirecting or accepting subagent work (naming a role alone does not need it) | delegating, assigning, redirecting or accepting subagent work (not merely naming a role) | doctrine:dispatch | reworded |
| workflows/AGENTS.root.md | row | choosing a model or effort | (same) | doctrine:dispatch, guides/host-adapters.md#model-and-effort, skills/dispatch/model-and-effort.md | same |
| workflows/AGENTS.root.md | row | choosing a research assignment's model or effort | a research assignment's model or effort | doctrine:research, skills/dispatch/model-and-effort.md#model-and-effort-selection, skills/research/dispatch.md | reworded |
| workflows/AGENTS.root.md | row | setting or re-checking the agent pool cap | scheduling parallel work | doctrine:dispatch, guides/host-adapters.md#telemetry-and-usage, local-paths/pool-managers.md, skills/dispatch/pool.md | reworded |
| workflows/AGENTS.root.md | row | scheduling, budgets or the usage gate | (same) | skills/dispatch/budgets.md, skills/dispatch/usage.md | same |
| workflows/AGENTS.root.md | row | a usage reading (pool cap or checkpoint) shows the all-models weekly window, or root's own model's weekly window, at 95% or more | a usage reading at 95% or more of the all-models or root's own model's weekly window | skills/dispatch/usage.md#end-of-week-cleanup | reworded |
| workflows/AGENTS.root.md | row | writing a brief or instruction manifest; reusing a worker | (same) | skills/dispatch/SKILL.md#context-handoff, skills/dispatch/coordination.md#assignment-and-result-contracts, skills/dispatch/coordination.md#context-lifecycle, skills/dispatch/coordination.md#instruction-manifest, templates/subagent-brief.md#compact-schema | same |
| workflows/AGENTS.root.md | row | stalls, limits, replacement or ownership transfer | (same) | doctrine:recovery, skills/recovery/stalls.md | same |
| workflows/AGENTS.root.md | row | choosing a profile | (same) | guides/host-adapters.md#dispatch-and-agents, profiles/README.md | same |
| workflows/AGENTS.root.md | row | looking up failure lessons | (same) | learning/README.md#using-lessons, learning/failure-catalog.md#index | same |
| workflows/AGENTS.root.md | row | before closing non-trivial implementation work, or after writing a plan for it | (same) | doctrine:review-gates | same |
| workflows/AGENTS.root.md | row | writing the first checkpoint, before handoff or expected context loss, or on recovery before substantive execution, dispatch or publication | first checkpoint; before handoff or expected context loss; recovery before substantive execution, dispatch or publication | doctrine:recovery#context recovery | reworded |
| workflows/AGENTS.root.md | row | acting on a recalled memory; over 50 memories | (same) | doctrine:recovery#persistent memory | same |
| workflows/AGENTS.root.md | row | host tool mapping | (same) | CLAUDE.md, guides/host-adapters.md#claude-code | same |
| workflows/AGENTS.root.md | row | worktree admission, records, integration and cleanup | (same) | doctrine:worktrees | same |
| workflows/AGENTS.root.md | row | feature prs; pushes, prs and merges | (same) | doctrine:git-publication | same |
| workflows/AGENTS.root.md | row | metrics and numeric budgets | (same) | skills/dispatch/usage.md, skills/dispatch/usage.md#root-timing-and-token-report | same |
| workflows/AGENTS.root.md | row | close-out of a substantial verified completion | close-out of a substantial verified completion, before the final report | doctrine:review-gates#completion celebration | reworded |
| workflows/AGENTS.root.md | prose | shared owners: every entry in the | (same) | workflows/AGENTS.leaf.md#leaf-index | same |
| workflows/AGENTS.root.md | prose | for any non-trivial task, write the | (same) | doctrine:recovery#context recovery | same |
| workflows/AGENTS.root.md | prose | own scope, dependencies, integration, and user | - | AGENTS.md#execution-defaults | REMOVED |
| workflows/AGENTS.root.md | prose | apply commit before ending work (doctrine:git-usage) | (same) | AGENTS.md#process-cleanup, doctrine:git-publication, doctrine:git-usage, doctrine:review-gates, doctrine:worktrees, guides/validation.md#shared-validation-rules | same |
| workflows/AGENTS.root.md | prose | report resulting behavior, goal status, relevant | (same) | doctrine:coding | same |
| workflows/AGENTS.root.md | prose | for a substantial verified completion, a | - | doctrine:review-gates | REMOVED |
| workflows/AGENTS.root.md | prose | for substantial tasks or an explicit | close-out of substantial tasks or an explicit accounting request | skills/dispatch/usage.md#root-timing-and-token-report | reworded |

## DCT-LANES

The shared entry now routes to the Claude and Imperium entries. The Claude entry routes to its adapter’s Root, Leaf and Results sections and to the Imperium session dispatch guide. The Imperium entry adds its adapter route and the floor owner links. The shared root and leaf host-control rows use the host entry’s router. The hardware row keeps the shared validation target and the personality paragraph keeps the selection target.


## Shared leaf entrance compaction

These prose keys changed to fit the existing startup budgets. Each paragraph or item keeps its role restrictions. The PR-text rule exposes its existing section as a direct link. The host floor updates only the three digests that cover the reworded rules.

| Before | After | Routes |
| --- | --- | --- |
| with agents.md, your brief, your profile | load only agents.md, this entrance, your | AGENTS.md, workflows/AGENTS.leaf.md#leaf-index |
| never spawn subagents; execute a wide | message only peers listed in the | guides/peer-messaging.md |
| when inputs, authority or progress are | if inputs, authority or progress are | skills/recovery/stalls.md |
| when you change files or run | for edits or checks use shared | guides/validation.md#shared-validation-rules |
| for owned repository changes, apply commit | before ending work you must commit | doctrine:git-usage, skills/git-usage/SKILL.md#pr-and-commit-text |
| return once with status ready for | return only once as ready for | templates/subagent-result.md#compact-schema, templates/subagent-result.md#pointer-hand-back |


## Shared procedure routes

Root inherits these decisions through the shared index. The trigger changes below retain the earlier scopes. The new and reworded rows link to existing shared owners. The existing route snapshot and mutation checks still cover both entrances.

| Before | After | Target |
| --- | --- | --- |
| architecture, interface migrations, design decisions | architecture, interface migrations, design decisions, product scope or outcome tradeoffs | doctrine:architecture |
| upgrades (upgrade-deps), migrations (migrate), releases, infrastructure, performance, loops | upgrades (upgrade-deps), migrations (migrate), releases, infrastructure, performance, loops, service deployment, change readiness, lifecycle or observability | doctrine:operations |
| — | supplied dns, addressing, routing or reachability evidence for diagnosis, or a proposed network design | skills/operations/infrastructure.md |
| threats and vulnerabilities | threats, vulnerabilities, defensive application controls, authorization boundaries or private vulnerability intake | doctrine:security-assessment |
| non-code personal work; own medical, legal or financial question | non-code personal work; shift handover; non-code business decisions, proposals, partner communications or commercial narratives; own medical, legal or financial question | doctrine:everyday-tasks |
| implementation or refactor deliverables; tests; finishing code work | implementation or refactor deliverables; tests or locale catalog audit; finishing code work | doctrine:coding#documentation alignment, doctrine:coding#validation and completion |
| docs, specs, reports; first work in a new repo | docs, specs, reports, or review of documentation, generated references or reuse provenance | skills/coding/writing.md (formerly doctrine:coding#writing) |
| docs, specs, reports; first work in a new repo | first work in a new repo or a package manager identification request | skills/coding/onboarding.md (whole guide including baseline checks, formerly doctrine:coding#onboarding) |
| — | framework integration test selection, fixture substitution or focused ctest reruns | skills/coding/patterns/README.md |
| — | database query plan, index or schema review, or storage design | skills/coding/languages/sql.md |

## Shared procedure integration

The added task cues keep the existing owners and authority. The other reworded keys retain their previous scope.

| Before | After | Routes |
| --- | --- | --- |
| for edits or checks use shared | for edits or checks use validation. | guides/validation.md#shared-validation-rules |
| your brief names a plan claim | plan claim named in brief | guides/plan-claim.md |
| research for a paper or manuscript (manuscript scope) | research for papers/manuscripts | doctrine:research#paper documentation |
| supplied dns, addressing, routing or reachability evidence for diagnosis, or a proposed network design | diagnose supplied dns/address/routing/reachability, review supplied network config, or design a network | skills/operations/infrastructure.md |
| actual images, audio or video | actual images/audio/video or supplied video timebase or edit/caption manifest review | doctrine:media-analysis |
| docs, specs, reports, or review of documentation, generated references or reuse provenance | docs, specs, reports, doc review, generated references or reuse provenance | skills/coding/writing.md |
| first work in a new repo or a package manager identification request | first work in a new repo, package manager identification request, host installed-copy inquiry or inherited convention audit | skills/coding/onboarding.md |
| database query plan, index or schema review, or storage design | database query plan, index/schema review or storage design | skills/coding/languages/sql.md |
| — | routine reversible schema/orm transition | skills/operations/migrations.md |
| — | application cache correctness | skills/coding/performance.md |
| builds, tests or lints the project's ci covers | ci-covered builds, tests or lints | doctrine:ci-and-hardware#ci-first checks, doctrine:ci-and-hardware#parallel ci with parallel workers |
| working in an assigned worktree | work in an assigned worktree | doctrine:worktrees#handoff gate and recovery, doctrine:worktrees#worker boundary |
| builds writing compiler or bundler output | builds writing compiler/bundler output | doctrine:ci-and-hardware#build output |
| github actions workflows; local rehearsal when assigned | github actions workflows or assigned local rehearsal | doctrine:github-actions |
| application containers or compose services | app containers or compose services | doctrine:containers |

## Companion route compatibility

The shared network trigger retains design and assessment alongside supplied evidence review. Video manifest and timebase examples verify ingress through the media skill. The unchanged media skill-to-video link applies when inspecting actual video. The onboarding link retains its original lowercase label.

| Before | After | Routes |
| --- | --- | --- |
| diagnose supplied dns/address/routing/reachability, review supplied network config, or design a network | network design/review or diagnose/review supplied network config, dns/address/route/reachability | skills/operations/infrastructure.md |
| actual images/audio/video or supplied video timebase or edit/caption manifest review | actual images, audio or video, or supplied video timebase or edit/caption manifest review | doctrine:media-analysis |

## Manuscript trigger restoration

Retain the established manuscript-scope wording expected by the shared research procedure.

| Before | After | Routes |
| --- | --- | --- |
| research for papers/manuscripts | research for a paper or manuscript (manuscript scope) | doctrine:research#paper documentation |

## Original visual assets

The shared leaf index adds a row for authoring original 3D models, 2D assets, pixel art and sprite sheets. Root inherits it through Shared owners. The asset-design entry opens the applicable production guide. For a mixed request, media analysis handles explicit observation of the reference and asset design handles creation. Existing inspection, UI review and business-writing routes keep their owners.

The leaf entrance shortens its loading instructions and validation link label to fit the existing startup limits. The first two intake rules and the first leaf-index rule are reworded without changing their routes. All root-only file classifications, exceptions and floor markers are retained.

The same row also names animation, video and sound and sends requests to make or edit them to asset design, whose entry opens the animation, video and sound guide. Observing supplied media or records stays with media analysis.

## Request queue

The root workflow gains the Request queue section and stays inside its injection cap. The two rows that opened the usage accounting owner become one, and its route set is unchanged.

| Before | After | Routes |
| --- | --- | --- |
| metrics and numeric budgets | metrics and numeric budgets; close-out of substantial tasks or an explicit accounting request | skills/dispatch/usage.md, skills/dispatch/usage.md#root-timing-and-token-report |
| close-out of substantial tasks or an explicit accounting request | metrics and numeric budgets; close-out of substantial tasks or an explicit accounting request | skills/dispatch/usage.md#root-timing-and-token-report |
| for any non-trivial task, write the root checkpoint | write the root checkpoint (doctrine:recovery) once goals are set | doctrine:recovery (its section, Context recovery, stays routed by the first-checkpoint row) |
| (new; reworded when the hooks took over the recording) | intake. read each message or batch | skills/recovery/SKILL.md#context-recovery |

Two other prose keys change only because their first words were shortened. The rule on suggesting a new chat moves to the context lifecycle in the dispatch coordination guide. The advice on compact deltas and fresh context for unrelated work was already stated there.

## Project how-to handoff

The documentation row gains the handoff cue and keeps its owner.

| Before | After | Routes |
| --- | --- | --- |
| docs, specs, reports, doc review, generated references or reuse provenance | docs, specs, reports, how-to handoff, doc review, generated references or reuse provenance | skills/coding/writing.md |

## Host handoffs

The writing row of the leaf index also names an adapterless host, for both a handoff and a fitness question. Its route is unchanged, and the writing guide links the handoff procedure.

| Before | After | Routes |
| --- | --- | --- |
| docs, specs, reports, how-to handoff, doc review, generated references or reuse provenance | docs, specs, reports, how-to handoff, doc review, generated references or reuse provenance; adapterless host | skills/coding/writing.md |

## DCT-20/CATALOG leaf route

The leaf onboarding row gains "component list" (listing installed and available skills, workflows, agents and hooks). Its route stays `skills/coding/onboarding.md`.

## DCT-ZERG swarm row

The root swarm row gains the word "zerg", and "like slang" becomes "slang". Its route stays `doctrine:swarm`.
