# Changelog 0.19

Earlier releases appear in [CHANGELOG-0.18.md](CHANGELOG-0.18.md).

### 0.19.0

This release changes how the main agent (root) keeps track of your requests, adds new voices, and adds a large set of guidance. In short:

- **One queue for your requests.** Root writes every request down in one durable queue before it starts any of them, takes yours first, and reads the queue before it ends a turn. Requests stay listed until there is evidence that they are done, also when many messages arrive at once.
- **Personalities from Overlord.** Hamusuke, Ainz Ooal Gown, Albedo, Cocytus, Demiurge, Narberal Gamma, Pandora's Actor and Sebas Tian can be chosen. Sebas Tian replaces the butler Sebastian Michaelis. If you had chosen Sebastian, your setting keeps working and loads Sebas.
- **No tests after a merge.** Tests run on pull requests, above all on the release pull request. After a merge only release jobs run.
- **The Git guard is repaired on Codex and other hosts that use the portable hooks.** It now decides within the host's time limit, and refuses with recovery steps when its worker is missing or broken.
- **More work at once, with better proof.** Independent work starts together with no fixed limit on workers, chains of tasks run in parallel, and an ordinary pull request into a release branch can merge on recorded local evidence.
- **New licence: AGPL + No AI.** Anyone who distributes a modified version, or runs one as a network service, must share its source. Earlier versions keep the licence they were released under.
- **Much more guidance**, grouped below: coding, builds and tests; games, media and user journeys; data, research and documents; releases, operations and recovery; security and private records; planning and coordination; hosts and hooks.

#### Added

- PM-8. `implement-node` runs independent chains of nodes in parallel, with checkpoints that can be resumed. Three accepted reviews in one defect class stop a chain.
- DCT-LOCAL-PROOF. An ordinary pull request into a release train can merge on local evidence: checks written first and seen failing, a receipt from `scripts/local-proof.mjs` and a converged critic. The `merge_evidence` setting chooses `local-proof` (default) or `hosted-ci`; the stricter of the project's and the user's value wins. Security changes and pull requests into the main branch are unchanged.
- WF-DCT/RATIO. CI checks all eight Ratio workflow packages with a pinned Ratio v0.9.0 and compares their calls with the scripts. `ratio-strict-v1` is an optional reply format. Three adapters match commit IDs again.
- DCT-ECC/INSTALL. Installation dry runs show missing, changed and unchanged managed files, and nearby unowned files.
- DCT-ART/ASSETS. A shared asset-design skill for original 3D models, 2D art and pixel art.
- DCT-ECC/BUSINESS. Business decision packets: commercial drafts, reconciled sources and decisions that need an authorized reviewer.
- DCT-ECC/CHECKS. A GitHub Actions procedure for missing hosted checks, shell evidence and workflow trust.

#### Changed

- LICENCE. The project is now licensed under the [AGPL + No AI License](LICENSE) (AGPL-3.0 only, plus the No AI terms). Earlier published copies keep the licence they were released under.
- DCT-QUEUE/1. Root works as a single worker on the work ledger: it records every request before starting any, takes owner requests first, keeps dispatched items open and reads the queue before ending a turn. The ledger gains the `request` kind, the `done` outcome, `next --mine` and `set --claim`, and needs evidence to close an owner request. An item now belongs to the session that added it, so `next --mine` can miss older ones: take them over with `set <id> --claim`.
- DCT-OVERLORD. Eight Overlord personalities. A saved `sebastian_michaelis.md` selection loads Sebas Tian. If you added that file to an instruction file by hand, change the path to `personalities/sebas_tian.md`.
- DCT-RULE/voice-judgment. Root keeps independent judgment in every voice, challenges weak premises with evidence and corrects mistakes plainly. Chosen voices stay recognizable in short replies.
- CI/release-only. Tests no longer run on pushes to `main`, and the shipped CI guidance and workflow examples say the same. Merge-train branches (`train/**`) still run on push.
- DCT-RULE/ci-cache. Authorized local Rust CI uses installed sccache with settings for that job only.
- DCT-RULE/MAIN. Repository edits stay in assigned worktrees, except the canonical roadmap on `main` and Git-ignored files. Roadmap writes happen one at a time.
- DCT-LOCAL-PROOF/2. `implement-node`, `fix-round` and `pr-backlog-sweep` use the local-proof receipt.
- DCT-LOCAL-PROOF/2. Workflows compare repository names without case and no longer mix up two repositories of one name.
- PM-1. Agents run the quick checks (format, docs, changelog, golden files, single-file lint) before each push or handover. A writer that cannot get the hardware returns `needs proof` instead of waiting.
- PM-2. The critic names each defect's class, searches for every instance and marks older faults `pre-existing`. A third accepted round in one class asks for a redesign or a smaller scope.
- PM-4. Refusals show a complete form that passes and say that nothing in the call ran. The session start shows how many lesson candidates wait.
- DCT-ECC/ROUTES. Standalone requests, such as product decisions, network work, SQL reviews and business documents, reach the shared guides.
- DCT-157A. The Imperium-Tools pin checker knows the larger copy layout of Tools 0.3.0 and later.
- DCT-LANES/S1. Skill links are relative to their file; the docs checker refuses `${CLAUDE_PLUGIN_ROOT}` in core Markdown outside `agents/`.
- DCT-LANES/S2. The Imperium floor budget follows its measured size, and tests lint `imperium-workflow.toml`.
- DCT-LANES/S5. The remaining Claude Code statements in core texts are removed or host-neutral. Lane purity has no allowance list any more (`--write-lanes-baseline` is removed).

#### Fixed

- DCT-ECC/WATCH. The native Git guard handles input, analysis and Git queries under one deadline below the host's limit, denies with recovery steps when its worker is missing or broken, and ends the worker before it replies.
- DCT-RULE/parallel. Root starts all ready independent work that fits. The default worker ceilings are gone; owner controls, host and hardware limits still apply.
- DCT-165. The Windows context index gets more time for its permission check and says so in one line when indexing is skipped. The check still runs for each long output (#165 stays open for that part).
- DCT-167-168. A single `implement-node` run keeps its commit when the critic call fails, and needs explicit findings and passing acceptance checks before a review counts as clean. Fixes #167 and #168.
- DCT-BUG/pursue-timeout. Goal checks that time out no longer leave processes running unnoticed. Unconfirmed cleanup is reported and later checks in that run are skipped.
- DCT-BUG/archive-pack. Host builds from source archives skip earlier generated packages, and refuse targets inside one.
- DCT-BUG/silent-video. Video without sound can be verified with vision alone when an independent inventory shows no audio stream.
- SWEEP-1. `capture-rule` only commits; it no longer pushes or opens a pull request. The plan guard sees the plan tool behind `bunx`, `pnpm`, `deno` and `coproc`. Contradictory rules and stale links are corrected.
- DCT-COVER/DOCS. The docs checker reports repeated agent metadata, unknown Doctrine commands, personal home paths and unquoted reserved prefixes, with source lines.
- DCT-ECC/COLLECT. Hosted and local runs of the docs tests collect the same suites.
- DCT-169. Test repositories run no background Git maintenance.

#### Docs: coding, builds and tests

- DCT-ECC/LANG. Language reviews: contracts, ownership, failure behavior and refactors, with updates for Python, Swift, Dart, TypeScript and Rust.
- DCT-ECC/VERIFY. Choosing native test runners, and showing a regression and its fix.
- DCT-ECC/INTEGRATION. Choosing framework tests: fixtures, CTest, target devices, HTTP contracts and native artifacts.
- DCT-ECC/EDIT. Hosted checks for Angular templates and ArkTS build inputs.
- DCT-ECC/BUILD. Tracing build failures to the first failed prerequisite and checking the artifact that is loaded. Turbopack is preferred for Next.js 16 or later when compatible.
- DCT-ECC/CACHE. Caches for file-derived results, Redis invalidation and Swift actor snapshots.
- DCT-ECC/CLIENT. Web implementation and review per framework: rendering, route state, indexing and visual evidence.
- DCT-ECC/SERVER. Request contracts, framework lifecycle and worker effects through existing tests.
- DCT-ECC/SCENE. Godot scene lifetimes and Blender transform and contact checks.
- DCT-ECC/ONBOARD. Onboarding records conflicting package-manager evidence and traces a first change to its owning code.
- DCT-COVER/FORMAT. Reviewing a formatted file without overwriting a newer save.
- DCT-COVER/PERF. Repeatable timing comparisons and diagnosis of retained memory.
- DCT-COVER/VALIDATE. Journey evidence bundles, coverage gaps and refactors checked against base observations.

#### Docs: games, media and user journeys

- DCT-ART/PLAY. Making an original game: first playable build, tuning, and the export checked through real play.
- DCT-ECC/MEDIA. Video timelines and export reviews: source rights, frame and caption timing, seeking.
- DCT-ECC/UX. User journeys for responsive layouts, asynchronous updates, accessibility and localization. Signed-in and changing browser checks default to staging or preview.
- DCT-ECC/NATIVE. Native app journeys: lifecycle recovery, accessibility, routing and evidence from physical devices.

#### Docs: data, research and documents

- DCT-ECC/ANALYSIS. Metric reconciliation, benchmarks, billing variance, stock-limited demand and offline model acceptance.
- DCT-ECC/DATA. Evidence checks for PostgreSQL, ClickHouse and MySQL.
- DCT-ECC/DATA-COLLECT. Evaluating supplied records, extraction, ranking and citations offline.
- DCT-ECC/RESEARCH. Versioned documentation, market diligence, public artifacts and scholarly search.
- DCT-ECC/CONTENT. Source-backed module maps, specifications, references and read-only documentation audits.
- DCT-ECC/DOCUMENT. Presentation and PDF handoffs, translation and redaction reviews, held signature drafts.

#### Docs: releases, operations and recovery

- DCT-ECC/RELEASE. Release evidence: exact hosted runs, artifacts, destinations and physical iOS and Android tests.
- DCT-ECC/PACKAGE. Qualifying packages for mobile apps, Python and Vite libraries.
- DCT-ECC/DELIVERY. Private delivery packets bound to the approved audience, and uncertain deliveries reconciled before a retry.
- DCT-ECC/MIGRATE. Rehearsing a resumable data migration and recovering from a failed cutover.
- DCT-ECC/OPS. Service supervision, staged rollouts, readiness and restore rehearsals.
- DCT-ECC/NETWORK. Offline network diagnosis, design review and readiness for device changes.
- DCT-COVER/ORIGIN. Reconciling tracked files, proposed contents and exact release bytes.
- DCT-COVER/RECOVER. Rehearsals of archive recovery and service alerts.
- DCT-COVER/REPLAYDATA. Recovering interrupted recurring imports and checking mixed-version exports.
- DCT-COVER/EQUIPMENT. Accepting equipment on scoped observations of link, stability and recovery.

#### Docs: security and private records

- DCT-ECC/DEFENSE. Application safeguards, dependency review and release evidence.
- DCT-ECC/SENSITIVE. Sensitive and clinical records, spending limits on paid reads, and drafts told apart from attested translations.
- DCT-ECC/TOOLSAFE. Agent tool permissions, sandbox receipts, uploads and redacted tool failures.

#### Docs: root coordination and planning

- DCT-ECC/PLAN. Product design decisions, first working slices and feedback bound to a plan revision.
- DCT-ECC/AGENTS. Requested agent rosters and accounting for batch returns.
- DCT-ECC/QUALITY. Validator observations bound to the reviewed artifact and its acceptance criteria.
- DCT-ECC/QUEUE. Feedback checked against the current revision, repeated receipts and loop exits tested with a negative case.
- DCT-ECC/RETRIEVE. Bounded evidence lookup and skill suggestions from metadata only.
- DCT-ECC/CONTEXT. Comparing checkpoints and reconciling interrupted processes.
- DCT-ECC/LEARN. Reviewing corrections and lessons, and withdrawing stale guidance.
- DCT-ECC/FORGE. Read-only issue intake, duplicates and tracker reconciliation.
- DCT-COVER/COORD. Reconciling parallel work with current dependencies and write assignments.
- DCT-COVER/RECORDS. Finding current decisions and their revisions in supplied records.
- DCT-COVER/RESUME. Resuming task-local loops from the last verified effect.
- DCT-ATTACK. First measurements of the attack-first, defect-class and fresh-base rules. The threat model before implementation stays provisional.

#### Docs: hosts, hooks and evaluation

- DCT-ECC/HOST. Host capabilities, projections and state directories.
- DCT-ECC/ADAPTER. Codex skill discovery before and after a profile change, and after rollback.
- DCT-ECC/CONVERT. Codex project and user settings, effective permissions and runner identity.
- DCT-ECC/CONNECTION. Offline audits of connector registration and health evidence.
- DCT-ECC/HOOKS. Read-only hook inventories, activation evidence and timing comparisons.
- DCT-ECC/COST. Private usage exports and reconciliation of budget events.
- DCT-ECC/EVAL. Comparing evaluation trials and assessing repository readiness.
- DCT-ECC/REPLAY. Replaying workflow fixtures offline with separate read-back evidence.

#### Known limits

- The pinned plan, usage report and changelog tools stay at Imperium-Tools 0.2.1. The [canonical roadmap](guides/plan-tool.md#canonical-roadmap) steps that register the plan in the primary checkout, let a worker tick a check, or guard the hand-in need a later Imperium-Tools release; until then root applies those changes.
- `retire --merged-head` still trusts the commit it is given, and `retire --sweep` still removes clean worktrees that are pushed but not merged (#157). Use it only for worktrees whose pull request is merged.
