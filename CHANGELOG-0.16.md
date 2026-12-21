# Changelog 0.16.0

Earlier releases appear in [CHANGELOG-0.15.md](CHANGELOG-0.15.md).

### 0.16.0

Release date: 2026-12-21

#### Guides and host support

- DCT-SKILLIMPORT/6. [Recovery stalls](skills/recovery/stalls.md#stuck-triggers) and [Debugging](skills/debugging/SKILL.md#hard-bugs) describe when repeated attempts, stalled runs or divergent reproductions warrant escalation or replanning.
- DCT-SKILLIMPORT/1. The [Rust file system](skills/coding/patterns/rust-filesystem.md) guide covers file identity, case sensitivity, symlinks and atomic replacement. See the [pattern guides](skills/coding/patterns/README.md).
- DCT-TEMPLATES/github. [Git publication](skills/git-publication/SKILL.md#pull-requests-and-merge-rules) now uses issue and PR templates in `templates/github/` for bugs, tasks, node PRs and train PRs.
- DCT-RULE/shared-target. Leaves preserve shared build directories during cleanup. [CI and shared hardware](skills/ci-and-hardware/SKILL.md#build-output) explains when to isolate stale artifacts.
- DCT-RULE/release-train. Node PRs target a release branch. The train PR carries the full suite under [Git publication](skills/git-publication/SKILL.md#release-trains) and [CI-first checks](skills/ci-and-hardware/SKILL.md#ci-first-checks).
- DCT-RULE/release-train-gate. [CI merge gates](skills/ci-and-hardware/native-os-ci.md#required-checks-per-merge-kind) assign cheap checks to nodes and two-OS security coverage and hand merges to the train. [implementation planning](skills/implementation-planning/SKILL.md) records the intended base.
- DCT-SKILLIMPORT/2. The [Process ownership](skills/coding/patterns/rust-processes.md) guide covers child lifetimes, cancellation and cleanup. The [coding skill](skills/coding/SKILL.md) links it for process launches.
- DCT-SKILLIMPORT/3. [Rust failure semantics and tests](skills/coding/patterns/rust-errors-and-tests.md) covers error handling and regression cases in the Rust [pattern guides](skills/coding/patterns/README.md).
- DCT-SKILLIMPORT/4. [Concurrency and I/O](skills/coding/patterns/rust-concurrency-io.md) joins the Rust [pattern guides](skills/coding/patterns/README.md) with advice on bounded work, cancellation and resource ownership.
- DCT-SKILLIMPORT/5. [Local models](skills/dispatch/local-models.md#sizing-before-a-load) and the [model-scout profile](agents/model-scout.md) check weights, context cache and overhead against available memory before loading.
- DCT-SKILLIMPORT/7. The [Release](skills/operations/release.md#release-train-prep) checklist covers version pins, fragments, conflict review, CI, PR evidence and rollback.
- DCT-RULE/bugs-as-issues. [Debugging](skills/debugging/SKILL.md#repair-and-validation) drafts defect issues. [Implementation planning](skills/implementation-planning/SKILL.md) keeps them separate from plan nodes and [Git publication](skills/git-publication/SKILL.md#pull-requests-and-merge-rules) links fixes to issues.
- DCT-RULE/bugs-as-issues-visibility. [Git publication](skills/git-publication/SKILL.md#pull-requests-and-merge-rules) and [debugging](skills/debugging/SKILL.md#repair-and-validation) require redaction before public filing. Security findings stay private and public fixes omit exploit details.
- DCT-RULE/node-pr-hygiene. [Git publication](skills/git-publication/SKILL.md#feature-pr-lifecycle) assigns each node one PR titled from its goal. See [Pull requests and merge rules](skills/git-publication/SKILL.md#pull-requests-and-merge-rules) and [FAIL-008](learning/failure-catalog-process.md#fail-008-folded-node-and-commit-titled-pr).
- DCT-XHOST/XH12+XH1. A host registry describes Claude Code, Codex, Antigravity and generic hosts. A snapshot pins Claude's manifest surface, hooks, agents, skills and entry instructions.
- DCT-XHOST/XH4. `scripts/hosts/host-build.mjs` builds host packages with a `generated.lock` file and supports a generic fallback.
- DCT-XHOST/XH13. `scripts/hosts/host-install.mjs` checks package contents and paths before writing, rejects symlinks and backs up differing files on explicit overwrite.
- DCT-XHOST/XH6. The [Codex adapter](hosts/codex.md) generates plugin metadata and agent profiles. Model and effort inherit host defaults unless overridden.
- DCT-XHOST/XH7. The [Antigravity adapter](hosts/antigravity.md) generates agent files, skill stubs and a Doctrine index. Live host validation remains open.
- DCT-XHOST/XH11. The README covers host installation. Cross-host CI now builds and verifies packages on Ubuntu, Windows and macOS.

#### Added

- DCT-CHANGELOG/fragments. Node PRs supply individual changelog fragments. [Release](skills/operations/release.md#changelog-fragments) and [Git publication](skills/git-publication/SKILL.md#pull-requests-and-merge-rules) describe assembly on the train.
- DCT-XHOST adds a local Codex marketplace, profile migration with rollback, and portable workflow commands. The Codex CLI on Windows registered the package and the app server listed its 24 skills and two hooks. Review the hooks before granting trust. Antigravity validation remains offline.
- DCT-ORIGWF expands the library to 25 workflows. Each has a contract, fixture and golden trace. Run `node scripts/workflows/run.mjs --backend fake --all` to replay the library offline.
- WF-DCT/RATIO. Eight [Ratio adapters](orchestrations/README.md#ratio-packages) are experimental. Exact trace parity, live writer reservation and child package lookup remain unverified.
- DCT-ORIGWF/11. `walk-journeys` maps a diff to affected user journeys, records step results and identifies unverified actions.
- DCT-ORIGWF/13. `research` adds `blindCritic` for independent coverage and answer reviews above tier 1, plus `record` for a structured research record. See [Workflow scripts](guides/workflow-scripts.md).
- DCT-ORIGWF/13b. `digest-links` checks shared material against roadmap goals and can request supporting research. See [workflow scripts](guides/workflow-scripts.md).
- DCT-ORIGWF/14. [release-gates](workflows/release-gates.js) collects evidence for the [release gates](skills/operations/release.md) without publishing. Its [contract](orchestrations/release-gates/contract.json) records results per package.
- DCT-ORIGWF/15. [inspect-media](workflows/inspect-media.js) selects and inspects media using the [media analysis skill](skills/media-analysis/SKILL.md) and reports coverage gaps.
- DCT-ORIGWF/17. `salvage-leaf` preserves a stalled writer's changes before diagnosis and drafts a replacement brief. See [Recovery stalls](skills/recovery/stalls.md#stalls-and-recovery), the [workflow scripts guide](guides/workflow-scripts.md) and the [swarm library](skills/swarm/SKILL.md#workflow-library).
- DCT-ORIGWF/17b. `memory-prune` checks dated claims and proposes changes for root to apply. See [workflow scripts](guides/workflow-scripts.md).
- DCT-ORIGWF/19 adds `upgrade-deps` to check release notes before invoking `migrate` and verify lockfile, licence, audit and test evidence afterwards.
- DCT-ORIGWF/1b. `review-changes` and `implement-node` support optional ranked improvements after convergence, combined review and small-diff rules. See [Workflow scripts](guides/workflow-scripts.md) and [review gates](skills/review-gates/SKILL.md).
- DCT-ORIGWF/22. [fix-round](orchestrations/fix-round/contract.json) and [debug-failure](orchestrations/debug-failure/contract.json) now have contracts, failure cases and golden traces for every tier.
- DCT-ORIGWF/24. A read-only conformance review covered publication checks, task IDs, prompt scope, lease handling and shepherd tool limits.
- Large tool output can now be indexed locally per session, with bounded previews and commands to search or read retained evidence. See [Large tool output and evidence lookup](guides/context-output.md) for host coverage, limits, privacy controls, and CLI usage.
- DCT-ORIGWF/3. `land-chain` plans resolutions across related PRs, allocates conflicting values and sends conflicts to `fix-round`. Root handles merges.
- DCT-ORIGWF/5. `plan-check` computes readiness and critical paths, gates plan graphs and drafts consolidated plans without writing them.
- DCT-ORIGWF/6. `roadmap-sync` reconciles plan rows against PR evidence and reports skipped updates, dependency gaps and format drift.
- DCT-ORIGWF/8b. `pr-backlog-sweep` can recommend `act-fallback` for a recorded hosted CI outage or quota problem on the current head. See [Workflow scripts](guides/workflow-scripts.md).
- DCT-ORIGWF/9b. `inbox --findings --details` reads the optional details file on request and reports unreadable files. See [Report inbox hook](hooks/report-inbox.md) and the [scripts README](scripts/README.md).
- DCT-OVERRIDES. Add opt-in owner rules for root code edits, per-repository writer dispatch, and Doctrine build-lock coordination. Claude Code enforces the writer cap across native and Imperium starts. Codex applies the root edit rule to patches.
- DCT-PLAN/tool. `scripts/plan.mjs` maintains plan and node JSON, tracks dependencies, computes readiness and renders Markdown, Mermaid and DOT. See the [plan tool guide](guides/plan-tool.md) and [implementation planning](skills/implementation-planning/SKILL.md#plans-as-data).
- WF-DCT/MIGRATE adds `migrate` for mechanical changes across independent file sets. Each writer gets a worktree. Validation and integration review leave publication to root.

#### Changed

- #108. Plan CLI reads and renders now use the plan lock. Use `revision` and `--if-revision` on decision reads and edits to reject stale state within one plan directory.
- #110. The Codex marketplace fixture covers rollback and setup with a fresh directory through a temporary path alias, including refusal when the new cache is missing.
- #111. An offline owner-overrides reporter demonstrates root code edit and concurrent writer counts with synthetic inputs. Actual transcript counts remain unverified.
- #112. Static checks cover Ratio adapter declarations and Innovate ideation prompts. Ratio fixtures cover mapping ideator replies into the judge brief. Live trace parity remains unverified.
- #115. Hosted migration validation partitions cover WF-DCT/SPEC, and swarm regression tests cover the workflow changes.

- DCT-ORIGWF/1. Docs rule 16 checks workflow class and nesting, explicit agent models, prompt scope and task IDs for fixes and gates. See [Workflow scripts](guides/workflow-scripts.md).
- DCT-ORIGWF/23. `fix-round` classifies a head's failures together, skips stale failures, reports refused leases in `ciMustCover`, verifies slot renames and routes formatting fixes to Economy. See [Workflow scripts](guides/workflow-scripts.md).
- DCT-RULE/no-local-ci. [CI-first checks](skills/ci-and-hardware/SKILL.md#ci-first-checks) and the [feature PR lifecycle](skills/git-publication/SKILL.md#feature-pr-lifecycle) direct routine validation to hosted CI and limit local reproductions to documented exceptions.
- DCT-RULE/pr-sizing. [Implementation planning](skills/implementation-planning/SKILL.md#node-rule) sizes each node as a related minor set, a few medium changes or one large change.
- DCT-RULE/train-fix-single. One implementer handles a failing train after triage. [Git publication](skills/git-publication/SKILL.md#release-trains) and [review gates](skills/review-gates/SKILL.md#ci-fix-rounds) keep review and revalidation on the train.
