# Changelog 0.19

Earlier releases appear in [CHANGELOG-0.18.md](CHANGELOG-0.18.md).

### 0.19.0 (unreleased)

This release changes how the main agent (root) keeps track of your requests, adds new voices, and adds a large set of guidance. In short:

- **One queue for your requests.** Root writes every request down in one durable queue before it starts any of them, takes yours first, and reads the queue before it ends a turn. Requests stay listed until there is evidence that they are done, also when many messages arrive at once.
- **Personalities from Overlord.** Hamusuke, Ainz Ooal Gown, Albedo, Cocytus, Demiurge, Narberal Gamma, Pandora's Actor and Sebas Tian can be chosen. Sebas Tian replaces the butler Sebastian Michaelis. If you had chosen Sebastian, your setting keeps working and loads Sebas.
- **No tests after a merge.** Tests run on pull requests, above all on the release pull request. After a merge only release jobs run.
- **The Git guard is repaired on Codex and other hosts that use the portable hooks.** It now decides within the host's time limit, and refuses with recovery steps when its worker is missing or broken.
- **More work at once, with better proof.** Independent work starts together with no fixed limit on workers, chains of tasks run in parallel, and an ordinary pull request into a release branch can merge on recorded local evidence.
- **Much more guidance**, grouped below: coding, builds and tests; games, media and user journeys; data, research and documents; releases, operations and recovery; security and private records; planning and coordination; hosts and hooks.

#### Added

- PM-8. `implement-node` runs independent chains in parallel and advances their ordered nodes on root-verified completion. Checkpoints keep the pair, reviewed head, findings and owed proof. Root reports each triage, fix and review. Three accepted reviews in one defect class stop its chain. A fix summary is retained as an unverified claim for its exact head. Duplicate finding IDs leave the previous review checkpoint available for retry.
- DCT-LOCAL-PROOF. An ordinary pull request into a release train can merge on local evidence without waiting for hosted CI: acceptance checks written first, every new check seen failing, a local run with a receipt from `scripts/local-proof.mjs`, and a converged critic. The `merge_evidence` setting (`local-proof` default, `hosted-ci`) chooses; security pull requests and trains into the integration or main branch are unchanged. The strictest of the project's and the user's value wins.
- WF-DCT/RATIO. CI builds Ratio v0.9.0 from its pinned commit, runs `ratio check` and `ratio test` over every `[ratio.packages]` entry, and compares the scripted calls of all eight Ratio workflow packages with their JavaScript scripts, including nested dispatch barriers, exact roadmap child requests and validation-only review routing. The opt-in `ratio-strict-v1` reply format adds exact schema proofs; the default format is unchanged. The `implement-node`, `review-changes` and `triage-ci` adapters match commit IDs again: their revision patterns are raw strings, so `{40}` is no longer interpolated.
- DCT-ECC/INSTALL. Host installation dry runs now show missing, changed and unchanged managed files plus nearby unowned files when a prior install manifest is available.
- DCT-ART/ASSETS. Add a shared asset-design skill for original 3D models, 2D art and pixel art, with editable source, portable exports and consumer verification.
- DCT-ECC/BUSINESS. Add business decision packet guidance for commercial drafts, source reconciliation, operational comparisons and decisions that require an authorized reviewer.
- DCT-ECC/CHECKS. Add a GitHub Actions procedure for diagnosing missing hosted checks, attributing shell evidence, and reviewing workflow trust and supplied dependency evidence.

#### Changed

- DCT-QUEUE/1. Root works as a single worker on one durable queue, the work ledger: it records every request in a message or batch before starting any, takes owner requests first, keeps dispatched items open, and reads the queue before ending a turn. The ledger gains the `request` kind, the `done` outcome and `next --mine`, keeps an item with the session that added it until another uses `set --claim`, makes an item workable again when its blockers are cleared, lists owner requests first, requires evidence to close one, and reads the session ID that Claude Code gives its shell. Scheduled check-in prompts have a template whose one-line limit cannot cover an owner request.
- DCT-OVERLORD. Eight Overlord personalities are available: Ainz Ooal Gown, Albedo, Cocytus, Demiurge, Hamusuke, Narberal Gamma, Pandora's Actor and Sebas Tian. Sebas Tian replaces the Sebastian Michaelis butler; a saved `sebastian_michaelis.md` selection now loads Sebas Tian. If you added that file to a rules or instruction file by hand, change the path to `personalities/sebas_tian.md`.
- DCT-RULE/voice-judgment. Root uses independent judgment in neutral and selected voices, challenges weak premises with evidence, and corrects mistakes plainly. Selected voices stay recognizable in short replies and across a conversation. Shared conduct rules govern every profile. Playful teasing depends on the moment and the user's preferences.
- CI/release-only. Tests no longer run on pushes to `main`; they run on pull requests, above all the release-train pull request, and after a merge only release jobs run. Merge-train branches (`train/**`) still run on push.
- DCT-RULE/ci-cache. Authorized local Rust CI uses installed sccache with job-scoped settings, including when scripts launch Cargo. Validation reports cache evidence and leaves jobs unverified when the cache preflight is blocked.
- DCT-RULE/MAIN. Keep repository edits in assigned worktrees, with scoped exceptions for the canonical roadmap on primary `main` and Git-ignored files. Serialize roadmap writes and require current evidence for claimed node updates.
- DCT-LOCAL-PROOF/2. `implement-node` and `fix-round` ask for the local-proof receipt and give it to the critic; `pr-backlog-sweep` returns `merge-local-proof` for a verified ordinary pull request into a release train under `merge_evidence: local-proof`, and decides as before otherwise.
- DCT-LOCAL-PROOF/2. Workflows compare repository names without case. `pr-backlog-sweep` takes the stricter of duplicate entries and reports a record that matches no listed pull request; `swarm-review` and `swarm-roadmap` no longer mix up two repositories of one name.
- PM-1. Before each push, or before handing back a commit they may not push, agents run the quick checks (format, docs, changelog, golden files, single-file lint); the CI-first rule no longer forbids formatters or single-file linters. A writer refused a lease commits, pushes where it may and returns `needs proof` instead of waiting; `implement-node` and `fix-round` carry the commands to run in `needsProof`, and `validate-queue` with a `local-proof.mjs run` command can then write the receipt.
- PM-2. The critic names each defect's class and searches for every instance, marks older faults `pre-existing`, questions the brief, and on a third accepted round in one class asks for a redesign, a weaker promise or a smaller scope. Root records that decision, files pre-existing faults as issues (unfixed security faults stay private), states a legitimate case when a brief adds a refusal, and triages lesson candidates when a release train leaves or at close.
- PM-4. A refused hand-back shows a complete result block that passes and names the `{trigger, lesson}` form of a lesson; a string `next_action` or `gaps` is read as the object or list. Leaf push, pull request and heredoc refusals show the accepted form and say that nothing in the call ran. The session start shows how many lesson candidates wait.
- DCT-ECC/ROUTES. Route standalone product decisions, service and network work, defensive reviews, framework checks, SQL reviews, business documents, documentation audits and package manager identification requests to the existing shared guides.
- DCT-157A. The Imperium-Tools pin checker requires the expanded copy layout starting with Tools 0.3.0.
- DCT-LANES/S1. Skill links are relative to the file that holds them instead of going through `${CLAUDE_PLUGIN_ROOT}`, and the docs checker refuses that form in core Markdown outside `agents/`. Agent bodies and shell commands keep the placeholder.
- DCT-LANES/S2. The Imperium floor budget now follows its measured size (5,860 characters), and the docs checker tests lint `imperium-workflow.toml`: its IWC 1.2 declarations, and that the manifest rules of an IWC 1.1 Imperium build still load the pack.
- DCT-LANES/S5. The remaining Claude Code statements in the recovery, dispatch, git publication and owner override texts are removed or made host-neutral, with the persistent memory note now in `hosts/claude-code.md`. Lane purity (rule 14) is a plain error: `tests/lanes-baseline.json` and the `--write-lanes-baseline` flag are removed, so core text has no allowance list.

#### Fixed

- DCT-ECC/WATCH. Bound native Git guard input, analysis and Git queries by one deadline below the host's hook limit, deny with recovery steps when the guard worker is missing or broken, and retire the worker before returning a decision.
- DCT-RULE/parallel. Dispatch all ready independent work that fits current task capacity. Remove Doctrine's default worker ceilings while honoring explicit owner controls, host and hardware limits, dependencies and write ownership.
- DCT-165. Give the Windows context index more time to verify directory permissions and report a short warning when indexing is skipped. The check still runs for each long output (#165 stays open for that part).
- DCT-167-168. Preserve single-node implementation results when the critic call fails and require explicit findings and passing acceptance before binding the review pair. Fixes #167 and #168.
- DCT-BUG/pursue-timeout. Fix goal checks that could time out while their processes kept running. Windows checks use a private Job Object. Pursue reports unconfirmed cleanup and skips later checks in that run.
- DCT-BUG/archive-pack. Host builds from extracted source archives skip prior generated packages at both default and custom output paths. The builder refuses targets within a generated package and preserves source directories and output whose lock or contents are damaged.
- DCT-BUG/silent-video. Video inspection can verify frames with vision alone when the caller supplies an independent zero-audio-stream inventory for the exact rendition.
- SWEEP-1. `capture-rule` now commits only: the `implement-node` run it starts no longer pushes or opens a pull request (new `commitOnly` argument). The plan guard also sees the plan tool behind `bunx`, `pnpm`, `deno` and `coproc`, and rules, hook lists and links that contradicted each other or pointed at moved files are corrected.
- DCT-COVER/DOCS. The docs checker reports repeated agent metadata, unresolved Doctrine commands in command bodies, personal home paths in public entry documents, and unquoted reserved prefixes in skill metadata. Findings include source lines. Home-path diagnostics omit the matched value.
- DCT-ECC/COLLECT. Run documentation procedure tests in `node --test tests/check-docs` so hosted and local runs collect the same suites.
- DCT-169. Disable background Git maintenance in test repositories so it cannot race with the tools-pin snapshot on macOS.

#### Docs: coding, builds and tests

- DCT-ECC/LANG. Add language review cases for contracts, ownership, failure behavior and refactors. Update Python annotations, Swift concurrency, Dart and TypeScript failure contracts, Rust formatting and token balance display guidance.
- DCT-ECC/VERIFY. Add a coding validation procedure for selecting native test runners, demonstrating a regression and its fix, and reporting the scope of coverage and browser evidence.
- DCT-ECC/INTEGRATION. Add framework test selection to the coding patterns guide, with examples for configured fixtures, CTest discovery and focused reruns, target-device behavior, HTTP contracts and native release artifacts.
- DCT-ECC/EDIT. Map Angular templates and ArkTS build inputs to configured hosted checks for affected projects and products.
- DCT-ECC/BUILD. Trace build failures through the first failed prerequisite and verify the artifact the consumer loads. Use authorized analyzer evidence for review, follow recovery limits for repeated failures, and prefer Turbopack for Next.js 16 or later when compatible.
- DCT-ECC/CACHE. Extend the performance guide with cache procedures for file-derived results, Redis invalidation, and actor-owned Swift snapshots.
- DCT-ECC/CLIENT. Add framework-specific web implementation and review steps for rendering, route state, public indexability and visual evidence.
- DCT-ECC/SERVER. Document how to verify request contracts, framework lifecycle and worker effects through existing application test boundaries.
- DCT-ECC/SCENE. Add typed Godot scene lifetime checks, supplied Blender transform and contact checks, and an ArkTS hosted check selection link.
- DCT-ECC/ONBOARD. Repository onboarding now records conflicting package-manager evidence and traces a first change from its real entry point to the owning code and a focused check.
- DCT-COVER/FORMAT. Show how to review a single-file formatting candidate, preserve a newer save with conditional replacement, and return a read-only result when publication is unavailable.
- DCT-COVER/PERF. Document repeatable timing comparisons and retained-memory diagnosis with synthetic replay and negative controls.
- DCT-COVER/VALIDATE. Verify local journey evidence bundles, repair coverage gaps with sensitive assertions and comparable hosted reports, and replay base observations across refactors.

#### Docs: games, media and user journeys

- DCT-ART/PLAY. Add an original game workflow that guides the first playable build, iterates on controls and challenge, and verifies the staged export through real play.
- DCT-ECC/MEDIA. Adds an editable video timeline and export review procedure covering source rights, frame and caption timing, capture gaps and seeking in the intended player.
- DCT-ECC/UX. Add worked user journey procedures for responsive layouts, asynchronous updates, accessibility, and localization. Default authenticated and mutating browser checks to staging or preview.
- DCT-ECC/NATIVE. Add native journey procedures for lifecycle recovery, accessibility, platform-specific routing, and physical-device evidence required for mobile release. Clarify Kotlin null-assertion review.

#### Docs: data, research and documents

- DCT-ECC/ANALYSIS. Document metric reconciliation, benchmark eligibility, throughput review, billing variance, stock-constrained demand and offline model acceptance in the data analysis workflow.
- DCT-ECC/DATA. Add evidence checks for PostgreSQL policies, connection and timeout budgets, and access paths, plus ClickHouse storage reviews and MySQL online index reviews.
- DCT-ECC/DATA-COLLECT. Document how to evaluate supplied records, deterministic extraction and ranking, and citation support with an offline fixture.
- DCT-ECC/RESEARCH. Add research procedures for versioned documentation and reuse, market diligence and signal provenance, public artifact verification, and scholarly search and appraisal.
- DCT-ECC/CONTENT. Add procedures for source-backed module maps, specifications, generated and localized references, reuse reviews, and read-only documentation audits.
- DCT-ECC/DOCUMENT. Expands editable presentation and PDF handoff checks, source and field reconciliation, translation and redaction review, and held signature draft verification.

#### Docs: releases, operations and recovery

- DCT-ECC/RELEASE. Document release evidence review for exact hosted runs, artifacts, publication destinations, public exports, deployed readiness and physical iOS and Android tests.
- DCT-ECC/PACKAGE. Document target package qualification for mobile apps, Python installers and wheels, and Vite libraries, including exact hosted candidate evidence and consumer checks.
- DCT-ECC/DELIVERY. Document private destination packets that bind staged attachments and previews to the approved audience and visibility, and reconcile uncertain delivery outcomes before retry.
- DCT-ECC/MIGRATE. Document how to rehearse a resumable data migration, verify engine and adapter behavior, and recover from a failed cutover.
- DCT-ECC/OPS. Document service supervision, staged stateful rollouts, readiness evidence and disposable backup restore rehearsals in Operations.
- DCT-ECC/NETWORK. Document offline network diagnosis, design review, and device change readiness using supplied evidence.
- DCT-COVER/ORIGIN. Reconcile tracked files, proposed contents, and exact release bytes while recording separate origin and inclusion evidence.
- DCT-COVER/RECOVER. Add application archive recovery and service alert rehearsals with synthetic verification.
- DCT-COVER/REPLAYDATA. Recover interrupted recurring imports from verified publication receipts and check mixed-version export contracts before downgrade or retirement.
- DCT-COVER/EQUIPMENT. Document equipment acceptance from scoped observations, with a synthetic storage example that keeps link, stability and recovery evidence distinct.

#### Docs: security and private records

- DCT-ECC/DEFENSE. Document scoped application safeguards, dependency review and release evidence, including startup readiness and distributed client artifacts.
- DCT-ECC/SENSITIVE. Review sensitive records with synthetic disclosure and clinical workflow cases, verify spending limits on paid reads and distinguish translation drafts from attested translations.
- DCT-ECC/TOOLSAFE. Document how to review scoped agent tool permissions, authorized sandbox receipts, direct upload ownership and redacted tool failures.

#### Docs: root coordination and planning

- DCT-ECC/PLAN. Document product design decisions and evidence, first persistent slices, revision-bound plan feedback, and verification of affected consumers.
- DCT-ECC/AGENTS. Document how root handles explicitly requested agent rosters, accounts for batch returns against their assigned revisions, and checks evidence from agent harnesses.
- DCT-ECC/QUALITY. Bind validator observations to the reviewed artifact and current scope, and trace coverage, packaged output and critic findings to the acceptance criteria they support.
- DCT-ECC/QUEUE. Check pending artifact feedback against the current revision, reconcile repeated receipts, and challenge consequential loop exits with a negative case.
- DCT-ECC/RETRIEVE. Document bounded evidence lookup, retained-evidence availability checks, metadata-only skill suggestions, and read-only package selection previews.
- DCT-ECC/CONTEXT. Document how to compare task checkpoints, reconcile interrupted processes and verify a supported checkpoint import or migration with explicit consent.
- DCT-ECC/LEARN. Add root procedures for reviewing supplied corrections and rules, reporting lesson status and pending age, withdrawing stale guidance, and reviewing and recording authorized lesson bundles within private scope.
- DCT-ECC/FORGE. Document read-only issue intake, duplicate and delivery evidence, tracker reconciliation and bounded submission advisories.
- DCT-COVER/COORD. Reconcile parallel work using checked source dependencies, current write assignments and a private lane handoff that preserves stale and unknown observations.
- DCT-COVER/RECORDS. Find current decisions and trace their revisions within supplied records, keeping unreadable sources and incomplete results visible.
- DCT-COVER/RESUME. Resume task-local loops by checking the exact record, operator, and last verified effect. Pause repeated failures without stopping independent authorized work.
- DCT-ATTACK. The attack-first, defect-class and fresh-base rules shipped in 0.15.0; this records their first falsifier measurements. The pre-implementation threat model stays provisional: the one K3 run was neither independent nor blind, and its coverage was either side of half depending on which rounds are counted. The defect-class ledger is kept on a single pull request (M3). The fresh-base count has a first reading and no week-later one yet (B4).

#### Docs: hosts, hooks and evaluation

- DCT-ECC/HOST. Document host capability evidence, destination projection checks, state directory isolation and version-specific diagnostics.
- DCT-ECC/ADAPTER. Record Codex skill discovery before and after a managed profile change and verify that rollback restores the original listing.
- DCT-ECC/CONVERT. Documents how to distinguish project and user settings, effective permissions, and runner identity in a read-only Codex review.
- DCT-ECC/CONNECTION. Document offline connector registration audits, retained health evidence and existing adapter review.
- DCT-ECC/HOOKS. Documents read-only hook inventories, launcher and event matching, activation evidence, owner-approved rule proposals and fixture-based timing comparisons.
- DCT-ECC/COST. Document private usage exports, derived snapshot checks and reconciliation of application budget events.
- DCT-ECC/EVAL. Document how to compare evaluation trials, verify saved evidence, and assess repository readiness. Add offline fixtures for wrong outcomes and incomplete evidence.
- DCT-ECC/REPLAY. Document offline workflow fixture replay and separate read-back evidence. Exercise the existing plan pickup read against its recorded call and result.

#### Known limits

- The pinned plan, usage report and changelog tools stay at Imperium-Tools 0.2.1. The [canonical roadmap](guides/plan-tool.md#canonical-roadmap) steps that register the plan in the primary checkout, let a worker tick a check, or guard the hand-in need a later Imperium-Tools release; until then root applies those changes.
- `retire --merged-head` still trusts the commit it is given, and `retire --sweep` still removes clean worktrees that are pushed but not merged (#157). Use it only for worktrees whose pull request is merged.
