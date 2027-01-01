import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isMain } from '../scripts/hooks/lib/hook-io.mjs';

// Reviewed v0.16.0 lock sizes. The comparison uses the locked paths, not these counts.
const REVIEWED_LOCK_COUNTS = { antigravity: 479, 'claude-code': 454, codex: 483, generic: 365 };
const HOSTS = Object.keys(REVIEWED_LOCK_COUNTS);
const LOCK_NAME = 'generated.lock';

// Deliberate changes from the pinned release: { host: { add: [...], remove: [...] } }.
const PURSUE_P4_PATHS = [
  'scripts/pursue-checkin.mjs',
  'scripts/pursue/check-in/collect.mjs',
  'scripts/pursue/check-in/doctrine.mjs',
  'scripts/pursue/check-in/files.mjs',
  'scripts/pursue/check-in/github.mjs',
  'scripts/pursue/check-in/hardware.mjs',
  'scripts/pursue/check-in/imperium.mjs',
  'scripts/pursue/check-in/records.mjs',
  'scripts/pursue/check-in/report.mjs',
  'scripts/pursue/check-in/snapshot.mjs',
  'skills/pursue/check-in.md',
];
const PURSUE_P5_PATHS = [
  'scripts/pursue/check-in/pool-plan.mjs',
  'scripts/pursue/check-in/pool-policy.mjs',
  'scripts/pursue/check-in/pool-read.mjs',
  'scripts/pursue/check-in/pool-shape.mjs',
  'scripts/pursue/check-in/pool.mjs',
  'skills/pursue/pool-keeper.md',
];
const PURSUE_P6_PATHS = [
  'scripts/pursue/check-in/backlog-read.mjs',
  'scripts/pursue/check-in/backlog-report.mjs',
  'scripts/pursue/check-in/backlog-runs.mjs',
  'scripts/pursue/check-in/backlog-shape.mjs',
  'skills/pursue/ci-backlog.md',
];
const PURSUE_P2_PATHS = [
  'scripts/pursue-ledger.mjs',
  'scripts/pursue/ledger-seed.mjs',
];
const PURSUE_P7_PATHS = [
  'scripts/hooks/pursue-policy.mjs',
  'scripts/pursue/policy-evidence.mjs',
  'scripts/pursue/policy.mjs',
  'skills/pursue/policy.md',
];
// Goal checks and their launcher ship with the Claude package.
const PURSUE_TIMEOUT_PATHS = [
  'scripts/pursue/command-output.mjs',
  'scripts/pursue/windows-job-command.mjs',
  'scripts/pursue/windows-run.mjs',
];

const PURSUE_PATHS = [...PURSUE_P4_PATHS, ...PURSUE_P5_PATHS, ...PURSUE_P6_PATHS, ...PURSUE_P2_PATHS];
// The Claude baseline already ships the ledger. The portable collector now needs it on every host.
const PORTABLE_PURSUE_PATHS = [...PURSUE_PATHS, 'scripts/pursue/ledger.mjs'];
// DCT-ORIGWF/12 ships one new workflow script in every package.
const WORKFLOW_PATHS = ['workflows/security-assess.js'];
// DCT-ORCH-PROFILE ships the coordinator profile and its authority guide in every host package.
const ORCHESTRATOR_PROFILE_PATHS = [
  'agents/orchestrator.md',
  'profiles/README.md',
  'workflows/AGENTS.orchestrator.md',
];
// The CLI-capable runner packs also carry the workflow's orchestration contract files.
const RUNNER_ASSET_PATHS = ['contract.json', 'fixture.json', 'trace.golden.json']
  .map((name) => `orchestrations/security-assess/${name}`);
// DCT-ORCH-RUN adds the coordinator implementation to the CLI runner dependency closure.
const RUNNER_PACKAGE_PATHS = ['scripts/workflows/orchestrator.mjs'];
// PLAN-VIEW ships the plan page and the repository names in every package.
// TOOLS/D1: the pinned copy of the tools adds its lock, its checker and the new plan files.
const TOOLS_COPY_PATHS = [
  // Pinned Imperium-Tools files and Doctrine's own entries beside them.
  'scripts/context/README.md',
  'scripts/find-program.mjs',
  'scripts/hooks/lib/context-adopt.mjs',
  'scripts/lib/helpers.mjs',
  'scripts/lib/real-path.mjs',
  'scripts/publish-check-doctrine.mjs',
  'scripts/publish-check/base.mjs',
  'scripts/publish-check/status.mjs',
  'scripts/retire/README.md',
  'scripts/plan/primary.md',
  'scripts/plan/corrections.mjs',
  'scripts/plan/external-ref.mjs',
  'scripts/plan/external.mjs',
  'scripts/plan/forest-cli.mjs',
  'scripts/plan/forest-group.mjs',
  'scripts/plan/forest-ops.mjs',
  'scripts/plan/forest-work.mjs',
  'scripts/plan/forest.mjs',
  'scripts/plan/live-primary.mjs',
  'scripts/plan/primary-adopt.mjs',
  'scripts/plan/primary-audit.mjs',
  'scripts/plan/primary-checkpoint.mjs',
  'scripts/plan/primary-commit.mjs',
  'scripts/plan/primary-files.mjs',
  'scripts/plan/primary-git.mjs',
  'scripts/plan/primary-repair.mjs',
  'scripts/plan/requirements.mjs',
  'scripts/plan/schedule-cycles.mjs',
  'scripts/plan/schedule-edit.mjs',
  'scripts/plan/schedule.mjs',
  'scripts/plan/status.mjs',
  'scripts/imperium-tools.lock.json',
  'scripts/tools-sync.mjs',
  'scripts/plan/FORMATS.md',
  'scripts/plan/is-main.mjs',
  'scripts/plan/version.mjs',
  'scripts/plan/accept.mjs',
  'scripts/plan/claim-commands.mjs',
  'scripts/plan/claims.mjs',
  'scripts/plan/facts.mjs',
  'scripts/plan/git.mjs',
  'scripts/plan/github.mjs',
  'scripts/plan/history.mjs',
  'scripts/plan/journal.mjs',
  'scripts/plan/live.mjs',
  'scripts/plan/merge3.mjs',
  'scripts/plan/origin.mjs',
  'scripts/plan/place.mjs',
  'scripts/plan/plan-git.mjs',
  'scripts/plan/policy.mjs',
  'scripts/plan/publish.mjs',
  'scripts/plan/reverts.mjs',
  'scripts/plan/revision.mjs',
  'scripts/plan/rights.mjs',
  'scripts/plan/snapshot.mjs',
  'scripts/plan/stages.mjs',
  'scripts/plan/state.mjs',
  'scripts/plan/sync.mjs',
  'scripts/plan/text.mjs',
  'scripts/plan/transaction.mjs',
  'scripts/plan/trust.mjs',
  'scripts/plan/usable.mjs',
  'scripts/plan/verify.mjs',
];
// DCT-OWNER/folders: the build folder clean-up uses the retire checks and ships beside them on every host.
const BUILD_FOLDER_PATHS = ['scripts/build-folders.mjs', 'scripts/build-folders/README.md', 'scripts/build-folders/checks.mjs', 'scripts/build-folders/layout.mjs', 'scripts/hooks/lib/build-note.mjs', 'scripts/hooks/lib/build-record.mjs'];
// DOCTRINE/plan-claims: the on-demand claim rules ship everywhere, the guard with Claude Code.
const PLAN_CLAIM_PATHS = ['guides/plan-claim.md'];
const PLAN_VIEW_PATHS = [
  'scripts/plan/reach.mjs',
  'scripts/plan/repos.mjs',
  'scripts/plan/view/client/app.mjs',
  'scripts/plan/view/client/dom.mjs',
  'scripts/plan/view/client/drawing.mjs',
  'scripts/plan/view/client/filters.mjs',
  'scripts/plan/view/client/layout.mjs',
  'scripts/plan/view/client/list.mjs',
  'scripts/plan/view/client/overview.mjs',
  'scripts/plan/view/client/panel.mjs',
  'scripts/plan/view/client/relations.mjs',
  'scripts/plan/view/model.mjs',
  'scripts/plan/view/page.mjs',
  'scripts/plan/view/style.css',
  'scripts/plan/view/target.mjs',
];
// DCT-LOCAL-PROOF: the receipt tool and the merge evidence setting reader ship in every package.
const LOCAL_PROOF_PATHS = [
  'scripts/hooks/lib/merge-evidence.mjs',
  'scripts/local-proof.mjs',
  'scripts/local-rust-cache.mjs',
  'scripts/local-rust-cache-config.mjs',
  'scripts/zero-tests.mjs',
  'skills/ci-and-hardware/local-rust-cache.md',
];
// DCT-ZERG: the swarm train rules and their marker script ship in every package.
const SWARM_TRAIN_PATHS = ['scripts/swarm-train.mjs', ...['ask-path', 'hand-out', 'named-tests', 'plan-kinds', 'plan-nodes', 'plan-review', 'report', 'security', 'state', 'status', 'undo'].map((name) => `scripts/swarm-train/${name}.mjs`), 'skills/swarm/train.md', 'skills/swarm/launch.md'];
// DCT-ECC/CLIENT: the UI design guide links to this companion in every host package.
const WEB_IMPLEMENTATION_GUIDE = 'skills/coding/web-implementation.md';
// DCT-ART/ASSETS ships its canonical skill and guides on all hosts.
const ASSET_DESIGN_PATHS = [
  'skills/asset-design/SKILL.md',
  'skills/asset-design/2d-assets.md',
  'skills/asset-design/3d-models.md',
  'skills/asset-design/motion-and-sound.md',
  'skills/asset-design/pixel-art.md',
];
const PORTABLE_ASSET_DESIGN_PATHS = [...ASSET_DESIGN_PATHS, '.agents/skills/asset-design/SKILL.md'];
// Claude Code already carries the connector guide in the reviewed baseline.
const PORTABLE_CONNECTOR_GUIDE = 'guides/host-connectors.md';
// DCT-ECC/DOCUMENT: the document production companion ships in every host package.
const DOCUMENT_PRODUCTION_GUIDE = 'skills/coding/document-production.md';
const HOST_HANDOFFS_GUIDE = 'skills/coding/host-handoffs.md';
// DCT-ECC/SCENE: the language and Video entry points link to these core guides.
const SCENE_GUIDES = [
  'skills/coding/languages/godot-scene.md',
  'skills/media-analysis/blender-motion.md',
];
const BLOOD_GUIDE = 'skills/coding/languages/blood.md';
// The shared context guide links to this companion in every host package.
const DURABLE_RECORDS_GUIDE = 'guides/durable-records.md';
// DCT-OVERLORD: the new profiles replace the old butler in every package. The alias map keeps saved selections working.
const PERSONALITY_PATHS = [
  'ainz_ooal_gown', 'albedo', 'cocytus', 'demiurge', 'hamusuke', 'narberal_gamma', 'pandoras_actor', 'sebas_tian',
].map((name) => `personalities/${name}.md`);
// DCT-QUEUE/2: the queue commands ship with the ledger on every host, the hook where the host runs it.
const REQUEST_QUEUE_PATHS = [
  'scripts/ledger/queue/argv.mjs',
  'scripts/ledger/queue/commands.mjs',
  'scripts/ledger/queue/intake.mjs',
  'scripts/ledger/queue/replies.mjs',
  'scripts/ledger/queue/split.mjs',
  'scripts/ledger/queue/state.mjs',
  'scripts/ledger/queue/text.mjs',
  'scripts/ledger/queue/transcript.mjs',
];
const REQUEST_QUEUE_HOOK = 'scripts/hooks/request-queue.mjs';
// The owner's status overview ships with the ledger on every host, its slash command with Claude Code.
const OVERVIEW_PATH = 'scripts/ledger/overview.mjs';
const OVERVIEW_COMMAND = 'commands/status.md';
const ALIAS_PATH = 'scripts/hooks/lib/personality-aliases.mjs';
const REMOVED_PERSONALITY = 'personalities/sebastian_michaelis.md';
// DCT-20: the everyday task procedures ship in every host package; the Claude package also carries the docs checker.
const EVERYDAY_GUIDES = ['skills/everyday-tasks/files.md', 'skills/everyday-tasks/practice.md'];
const CONFLICT_RULE = 'scripts/check-docs/conflicts.mjs';
// Blood examples are Claude-lane checks. The workflow effects check follows the runner on three CLI hosts.
const CLAUDE_ONLY_CHECK_SCRIPTS = ['scripts/check-blood-examples.mjs'];
const RUNNER_CHECK_SCRIPTS = ['scripts/check-docs/workflow-effects.mjs'];
// The audit skill is portable; only the Claude package selects the CLI and its rules.
const CODE_AUDIT_PATHS = [
  'scripts/code-audit.mjs',
  'scripts/code-audit/README.md',
  'scripts/code-audit/core/audit.mjs',
  'scripts/code-audit/core/cli.mjs',
  'scripts/code-audit/core/evidence.mjs',
  'scripts/code-audit/core/files.mjs',
  'scripts/code-audit/core/graph.mjs',
  'scripts/code-audit/core/guide-coverage.mjs',
  'scripts/code-audit/core/lexer.mjs',
  'scripts/code-audit/core/registry.mjs',
  'scripts/code-audit/core/packs/standards.mjs',
  'scripts/code-audit/rules/build/index.mjs',
  'scripts/code-audit/rules/dynamic/index.mjs',
  'scripts/code-audit/rules/functional/index.mjs',
  'scripts/code-audit/rules/managed/index.mjs',
  'scripts/code-audit/rules/native/index.mjs',
  'scripts/code-audit/rules/systems/index.mjs',
  'scripts/code-audit/rules/web/index.mjs',
  'scripts/code-audit/structure/index.mjs',
];
const CODE_AUDIT_SKILL = 'skills/code-audit/SKILL.md';
const PORTABLE_CODE_AUDIT_SKILL_PATHS = [CODE_AUDIT_SKILL, '.agents/skills/code-audit/SKILL.md'];
const CLAUDE_TRAIN_VERSION_PATHS = ['scripts/train-version.mjs'];
const TRAIN_VERSION_GUIDE = 'skills/operations/train-version.md';
// DOCTRINE-HANDOVER/1: the hand-over form, its schema and the gate check ship in every host package.
const HANDOVER_PATHS = ['scripts/hooks/lib/handover.mjs', 'templates/handover.md', 'templates/handover.schema.json'];
// DCT-AEDILE-IMPL: the lane trial and its procedure ship with the Claude scripts.
const AEDILE_TRIAL_PATHS = ['scripts/aedile-trial.mjs', 'scripts/aedile-trial/README.md'];
// DCT-PUSH-FACTS: the push watch recognises Claude's processes only, so it ships with the Claude scripts only.
const PUSH_WATCH_PATHS = [
  'scripts/push-watch.mjs',
  ...['README.md', 'config-entry.mjs', 'git-config.mjs', 'report.mjs', 'setup.mjs'].map((name) => `scripts/push-watch/${name}`),
  ...['facts.mjs', 'grants.mjs', 'judge.mjs', 'launch.sh', 'log.mjs', 'remote.mjs', 'rules.mjs'].map((name) => `scripts/push-watch/hook/${name}`),
];
// PROTECTED-PATHS: the protected-path guard library ships in every host package; the Claude Code package also ships its hook note.
const PROTECTED_PATHS = ['scripts/hooks/lib/protected-paths.mjs'];
// The output hooks' memory of a refused index folder ships with the hooks on every host.
const INDEX_GATE_PATH = 'scripts/hooks/lib/index-gate.mjs';
// The Claude Code package alone ships the note on repairing a guard hook that cannot run.
const GUARD_FAILURE_PATH = 'hooks/guard-failure.md';
// The plan review and its transcript readers ship on every host; the hook and its note ship with Claude Code alone.
const PLAN_REVIEW_PATHS = ['open-points', 'review-tool', 'transcript-calls'].map((name) => `scripts/hooks/lib/${name}.mjs`);
const PLAN_REVIEW_HOOK_PATHS = ['hooks/plan-review.md', 'scripts/hooks/plan-review.mjs'];
// DCT-SMALL-1: the version notice, the leaf start checkout line and the shell command warnings.
const SMALL_WARNING_PATHS = [
  'scripts/hooks/lib/command-warnings.mjs',
  'scripts/hooks/lib/start-checkout.mjs',
  'scripts/hooks/lib/version-notice.mjs',
];
export const NAMESPACED_PLUGIN_FILES = [
  'plugins/imperium-cas/.claude-plugin/plugin.json',
  'plugins/imperium-cas/.codex-plugin/plugin.json',
  'plugins/imperium-cas/LICENSE',
  'plugins/imperium-cas/hooks/hooks.json',
  'plugins/imperium-cas/skills/cas/SKILL.md',
  'plugins/imperium-cas/skills/cas/agents/openai.yaml',
  'plugins/imperium-cas/tools/cas.mjs',
  'plugins/imperium-cas/tools/cas/.gitignore',
  'plugins/imperium-cas/tools/cas/.python-version',
  'plugins/imperium-cas/tools/cas/README.md',
  'plugins/imperium-cas/tools/cas/hook.mjs',
  'plugins/imperium-cas/tools/cas/node/direct-examples.mjs',
  'plugins/imperium-cas/tools/cas/node/hook.mjs',
  'plugins/imperium-cas/tools/cas/node/main.mjs',
  'plugins/imperium-cas/tools/cas/node/normalise.mjs',
  'plugins/imperium-cas/tools/cas/node/programs.mjs',
  'plugins/imperium-cas/tools/cas/node/setup.mjs',
  'plugins/imperium-cas/tools/cas/pyproject.toml',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/__init__.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/__main__.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/broker.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/build.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/checker.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/cli.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/format.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/framing.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/functions.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/guard.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/landlock.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/limits_macos.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/limits_posix.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/limits_windows.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/lockdown.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/nocodegen.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/output.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/parent.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/parse.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/pool.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/request.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/runner.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/schemas.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/tools.py',
  'plugins/imperium-cas/tools/cas/src/imperium_cas/worker.py',
  'plugins/imperium-cas/tools/cas/uv.lock',
  'plugins/imperium-tools/.claude-plugin/plugin.json',
  'plugins/imperium-tools/.codex-plugin/plugin.json',
  'plugins/imperium-tools/LICENSE',
  'plugins/imperium-tools/skills/changelog/SKILL.md',
  'plugins/imperium-tools/skills/changelog/agents/openai.yaml',
  'plugins/imperium-tools/skills/code-search/SKILL.md',
  'plugins/imperium-tools/skills/code-search/agents/openai.yaml',
  'plugins/imperium-tools/skills/context/SKILL.md',
  'plugins/imperium-tools/skills/context/agents/openai.yaml',
  'plugins/imperium-tools/skills/docs/SKILL.md',
  'plugins/imperium-tools/skills/docs/agents/openai.yaml',
  'plugins/imperium-tools/skills/fresh-base/SKILL.md',
  'plugins/imperium-tools/skills/fresh-base/agents/openai.yaml',
  'plugins/imperium-tools/skills/hardware-trace/SKILL.md',
  'plugins/imperium-tools/skills/hardware-trace/agents/openai.yaml',
  'plugins/imperium-tools/skills/merge-check/SKILL.md',
  'plugins/imperium-tools/skills/merge-check/agents/openai.yaml',
  'plugins/imperium-tools/skills/merge-train/SKILL.md',
  'plugins/imperium-tools/skills/merge-train/agents/openai.yaml',
  'plugins/imperium-tools/skills/plan/SKILL.md',
  'plugins/imperium-tools/skills/plan/agents/openai.yaml',
  'plugins/imperium-tools/skills/publish-check/SKILL.md',
  'plugins/imperium-tools/skills/publish-check/agents/openai.yaml',
  'plugins/imperium-tools/skills/retire/SKILL.md',
  'plugins/imperium-tools/skills/retire/agents/openai.yaml',
  'plugins/imperium-tools/skills/usage/SKILL.md',
  'plugins/imperium-tools/skills/usage/agents/openai.yaml',
  'plugins/imperium-tools/tools/changelog-assemble.mjs',
  'plugins/imperium-tools/tools/changelog-assemble/README.md',
  'plugins/imperium-tools/tools/code-find.mjs',
  'plugins/imperium-tools/tools/code-find/README.md',
  'plugins/imperium-tools/tools/code-find/cargo-dependencies.mjs',
  'plugins/imperium-tools/tools/code-find/engine.mjs',
  'plugins/imperium-tools/tools/code-find/languages.mjs',
  'plugins/imperium-tools/tools/code-find/outline-fix.yml',
  'plugins/imperium-tools/tools/code-find/queries.mjs',
  'plugins/imperium-tools/tools/code-find/repository-path.mjs',
  'plugins/imperium-tools/tools/code-find/rust-imports.mjs',
  'plugins/imperium-tools/tools/code-find/rust-module-paths.mjs',
  'plugins/imperium-tools/tools/code-find/sgconfig.yml',
  'plugins/imperium-tools/tools/context.mjs',
  'plugins/imperium-tools/tools/context/README.md',
  'plugins/imperium-tools/tools/context/aggregate.mjs',
  'plugins/imperium-tools/tools/context/chunks.mjs',
  'plugins/imperium-tools/tools/context/core.mjs',
  'plugins/imperium-tools/tools/context/pointers.mjs',
  'plugins/imperium-tools/tools/context/policy.mjs',
  'plugins/imperium-tools/tools/context/ranking.mjs',
  'plugins/imperium-tools/tools/context/reduce.mjs',
  'plugins/imperium-tools/tools/context/store.mjs',
  'plugins/imperium-tools/tools/context/windows.mjs',
  'plugins/imperium-tools/tools/docs.mjs',
  'plugins/imperium-tools/tools/docs/README.md',
  'plugins/imperium-tools/tools/docs/check.mjs',
  'plugins/imperium-tools/tools/docs/config.mjs',
  'plugins/imperium-tools/tools/docs/files.mjs',
  'plugins/imperium-tools/tools/docs/git.mjs',
  'plugins/imperium-tools/tools/docs/parse.mjs',
  'plugins/imperium-tools/tools/docs/paths.mjs',
  'plugins/imperium-tools/tools/docs/search.mjs',
  'plugins/imperium-tools/tools/docs/sync.mjs',
  'plugins/imperium-tools/tools/docs/values.mjs',
  'plugins/imperium-tools/tools/find-program.mjs',
  'plugins/imperium-tools/tools/fresh-base.mjs',
  'plugins/imperium-tools/tools/fresh-base/README.md',
  'plugins/imperium-tools/tools/fresh-base/base.mjs',
  'plugins/imperium-tools/tools/hw_trace/README.md',
  'plugins/imperium-tools/tools/hw_trace/__init__.py',
  'plugins/imperium-tools/tools/hw_trace/__main__.py',
  'plugins/imperium-tools/tools/hw_trace/capture.py',
  'plugins/imperium-tools/tools/hw_trace/charts.py',
  'plugins/imperium-tools/tools/hw_trace/core.py',
  'plugins/imperium-tools/tools/hw_trace/linux.py',
  'plugins/imperium-tools/tools/hw_trace/metrics.py',
  'plugins/imperium-tools/tools/hw_trace/nvidia.py',
  'plugins/imperium-tools/tools/hw_trace/paths.py',
  'plugins/imperium-tools/tools/hw_trace/pdh.py',
  'plugins/imperium-tools/tools/hw_trace/providers.py',
  'plugins/imperium-tools/tools/hw_trace/report.css',
  'plugins/imperium-tools/tools/hw_trace/report.py',
  'plugins/imperium-tools/tools/hw_trace/schedule.py',
  'plugins/imperium-tools/tools/hw_trace/series.py',
  'plugins/imperium-tools/tools/hw_trace/storage.py',
  'plugins/imperium-tools/tools/hw_trace/transport.py',
  'plugins/imperium-tools/tools/hw_trace/wddm.py',
  'plugins/imperium-tools/tools/hw_trace/windows.py',
  'plugins/imperium-tools/tools/hw_trace/worker.py',
  'plugins/imperium-tools/tools/lib/helpers.mjs',
  'plugins/imperium-tools/tools/lib/real-path.mjs',
  'plugins/imperium-tools/tools/merge-check.mjs',
  'plugins/imperium-tools/tools/merge-check/README.md',
  'plugins/imperium-tools/tools/merge-check/decide.mjs',
  'plugins/imperium-tools/tools/merge-check/github.mjs',
  'plugins/imperium-tools/tools/merge-train.mjs',
  'plugins/imperium-tools/tools/merge-train/README.md',
  'plugins/imperium-tools/tools/merge-train/args.mjs',
  'plugins/imperium-tools/tools/merge-train/classify.mjs',
  'plugins/imperium-tools/tools/merge-train/io.mjs',
  'plugins/imperium-tools/tools/merge-train/merger.mjs',
  'plugins/imperium-tools/tools/merge-train/train.mjs',
  'plugins/imperium-tools/tools/plan.mjs',
  'plugins/imperium-tools/tools/plan/FORMATS.md',
  'plugins/imperium-tools/tools/plan/README.md',
  'plugins/imperium-tools/tools/plan/accept.mjs',
  'plugins/imperium-tools/tools/plan/check.mjs',
  'plugins/imperium-tools/tools/plan/claim-commands.mjs',
  'plugins/imperium-tools/tools/plan/claims.mjs',
  'plugins/imperium-tools/tools/plan/corrections.mjs',
  'plugins/imperium-tools/tools/plan/external-ref.mjs',
  'plugins/imperium-tools/tools/plan/external.mjs',
  'plugins/imperium-tools/tools/plan/facts.mjs',
  'plugins/imperium-tools/tools/plan/forest-cli.mjs',
  'plugins/imperium-tools/tools/plan/forest-group.mjs',
  'plugins/imperium-tools/tools/plan/forest-ops.mjs',
  'plugins/imperium-tools/tools/plan/forest-work.mjs',
  'plugins/imperium-tools/tools/plan/forest.mjs',
  'plugins/imperium-tools/tools/plan/git.mjs',
  'plugins/imperium-tools/tools/plan/github.mjs',
  'plugins/imperium-tools/tools/plan/graph.mjs',
  'plugins/imperium-tools/tools/plan/history.mjs',
  'plugins/imperium-tools/tools/plan/importmd.mjs',
  'plugins/imperium-tools/tools/plan/is-main.mjs',
  'plugins/imperium-tools/tools/plan/journal.mjs',
  'plugins/imperium-tools/tools/plan/live-primary.mjs',
  'plugins/imperium-tools/tools/plan/live.mjs',
  'plugins/imperium-tools/tools/plan/merge3.mjs',
  'plugins/imperium-tools/tools/plan/ops.mjs',
  'plugins/imperium-tools/tools/plan/origin.mjs',
  'plugins/imperium-tools/tools/plan/place.mjs',
  'plugins/imperium-tools/tools/plan/plan-git.mjs',
  'plugins/imperium-tools/tools/plan/policy.mjs',
  'plugins/imperium-tools/tools/plan/primary-adopt.mjs',
  'plugins/imperium-tools/tools/plan/primary-audit.mjs',
  'plugins/imperium-tools/tools/plan/primary-checkpoint.mjs',
  'plugins/imperium-tools/tools/plan/primary-commit.mjs',
  'plugins/imperium-tools/tools/plan/primary-files.mjs',
  'plugins/imperium-tools/tools/plan/primary-git.mjs',
  'plugins/imperium-tools/tools/plan/primary-repair.mjs',
  'plugins/imperium-tools/tools/plan/primary.md',
  'plugins/imperium-tools/tools/plan/publish.mjs',
  'plugins/imperium-tools/tools/plan/reach.mjs',
  'plugins/imperium-tools/tools/plan/render.mjs',
  'plugins/imperium-tools/tools/plan/repos.mjs',
  'plugins/imperium-tools/tools/plan/requirements.mjs',
  'plugins/imperium-tools/tools/plan/result.mjs',
  'plugins/imperium-tools/tools/plan/reverts.mjs',
  'plugins/imperium-tools/tools/plan/revision.mjs',
  'plugins/imperium-tools/tools/plan/rights.mjs',
  'plugins/imperium-tools/tools/plan/roadmap-gates.mjs',
  'plugins/imperium-tools/tools/plan/roadmap-import.mjs',
  'plugins/imperium-tools/tools/plan/roadmap-markdown.mjs',
  'plugins/imperium-tools/tools/plan/schedule-cycles.mjs',
  'plugins/imperium-tools/tools/plan/schedule-edit.mjs',
  'plugins/imperium-tools/tools/plan/schedule.mjs',
  'plugins/imperium-tools/tools/plan/schema.mjs',
  'plugins/imperium-tools/tools/plan/snapshot.mjs',
  'plugins/imperium-tools/tools/plan/stages.mjs',
  'plugins/imperium-tools/tools/plan/state.mjs',
  'plugins/imperium-tools/tools/plan/status.mjs',
  'plugins/imperium-tools/tools/plan/store.mjs',
  'plugins/imperium-tools/tools/plan/sync.mjs',
  'plugins/imperium-tools/tools/plan/text.mjs',
  'plugins/imperium-tools/tools/plan/transaction.mjs',
  'plugins/imperium-tools/tools/plan/trust.mjs',
  'plugins/imperium-tools/tools/plan/usable.mjs',
  'plugins/imperium-tools/tools/plan/verify.mjs',
  'plugins/imperium-tools/tools/plan/version.mjs',
  'plugins/imperium-tools/tools/plan/view/client/app.mjs',
  'plugins/imperium-tools/tools/plan/view/client/dom.mjs',
  'plugins/imperium-tools/tools/plan/view/client/drawing.mjs',
  'plugins/imperium-tools/tools/plan/view/client/filters.mjs',
  'plugins/imperium-tools/tools/plan/view/client/layout.mjs',
  'plugins/imperium-tools/tools/plan/view/client/list.mjs',
  'plugins/imperium-tools/tools/plan/view/client/overview.mjs',
  'plugins/imperium-tools/tools/plan/view/client/panel.mjs',
  'plugins/imperium-tools/tools/plan/view/client/relations.mjs',
  'plugins/imperium-tools/tools/plan/view/model.mjs',
  'plugins/imperium-tools/tools/plan/view/page.mjs',
  'plugins/imperium-tools/tools/plan/view/style.css',
  'plugins/imperium-tools/tools/plan/view/target.mjs',
  'plugins/imperium-tools/tools/publish-check.mjs',
  'plugins/imperium-tools/tools/publish-check/README.md',
  'plugins/imperium-tools/tools/publish-check/base.mjs',
  'plugins/imperium-tools/tools/publish-check/check.mjs',
  'plugins/imperium-tools/tools/publish-check/status.mjs',
  'plugins/imperium-tools/tools/retire.mjs',
  'plugins/imperium-tools/tools/retire/README.md',
  'plugins/imperium-tools/tools/retire/inspect.mjs',
  'plugins/imperium-tools/tools/retire/retire.mjs',
  'plugins/imperium-tools/tools/usage-report.mjs',
];
const REVIEWED_PATH_CHANGES = {
  antigravity: { add: [OVERVIEW_PATH, ...PROTECTED_PATHS, ...HANDOVER_PATHS, ...PORTABLE_PURSUE_PATHS, ...WORKFLOW_PATHS, ...ORCHESTRATOR_PROFILE_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, ...PLAN_CLAIM_PATHS, ...RUNNER_ASSET_PATHS, ...RUNNER_PACKAGE_PATHS, ...RUNNER_CHECK_SCRIPTS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, TRAIN_VERSION_GUIDE, ...PORTABLE_CODE_AUDIT_SKILL_PATHS, WEB_IMPLEMENTATION_GUIDE, ...PORTABLE_ASSET_DESIGN_PATHS, PORTABLE_CONNECTOR_GUIDE, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
  'claude-code': { add: [OVERVIEW_PATH, OVERVIEW_COMMAND, ...PROTECTED_PATHS, 'hooks/protected-paths.md', GUARD_FAILURE_PATH, ...PLAN_REVIEW_HOOK_PATHS, ...AEDILE_TRIAL_PATHS, ...PUSH_WATCH_PATHS, 'scripts/merge-train/README.md', ...HANDOVER_PATHS, ...PURSUE_PATHS, ...PURSUE_P7_PATHS, ...PURSUE_TIMEOUT_PATHS, 'scripts/hooks/plan-guard.mjs', 'scripts/hooks/model-reason.mjs', 'hooks/request-queue.md', 'hooks/model-reason.md', ...WORKFLOW_PATHS, ...ORCHESTRATOR_PROFILE_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, 'scripts/tools-sync/README.md', CONFLICT_RULE, ...CLAUDE_ONLY_CHECK_SCRIPTS, ...RUNNER_CHECK_SCRIPTS, ...PLAN_CLAIM_PATHS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, ...CODE_AUDIT_PATHS, ...CLAUDE_TRAIN_VERSION_PATHS, TRAIN_VERSION_GUIDE, CODE_AUDIT_SKILL, WEB_IMPLEMENTATION_GUIDE, ...ASSET_DESIGN_PATHS, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, REQUEST_QUEUE_HOOK, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
  codex: { add: [OVERVIEW_PATH, ...PROTECTED_PATHS, ...HANDOVER_PATHS, ...PORTABLE_PURSUE_PATHS, ...WORKFLOW_PATHS, ...ORCHESTRATOR_PROFILE_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, ...PLAN_CLAIM_PATHS, ...RUNNER_ASSET_PATHS, ...RUNNER_PACKAGE_PATHS, ...RUNNER_CHECK_SCRIPTS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, TRAIN_VERSION_GUIDE, ...PORTABLE_CODE_AUDIT_SKILL_PATHS, WEB_IMPLEMENTATION_GUIDE, ...PORTABLE_ASSET_DESIGN_PATHS, PORTABLE_CONNECTOR_GUIDE, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, REQUEST_QUEUE_HOOK, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
  generic: { add: [OVERVIEW_PATH, ...PROTECTED_PATHS, ...HANDOVER_PATHS, ...PORTABLE_PURSUE_PATHS, ...WORKFLOW_PATHS, ...ORCHESTRATOR_PROFILE_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, ...PLAN_CLAIM_PATHS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, TRAIN_VERSION_GUIDE, ...PORTABLE_CODE_AUDIT_SKILL_PATHS, WEB_IMPLEMENTATION_GUIDE, ...PORTABLE_ASSET_DESIGN_PATHS, PORTABLE_CONNECTOR_GUIDE, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
};

function difference(left, right) {
  const other = new Set(right);
  return left.filter((name) => !other.has(name)).toSorted();
}

function mismatches(expected, actual, label) {
  return [
    ...difference(expected, actual).map((name) => `${label}: missing ${name}`),
    ...difference(actual, expected).map((name) => `${label}: unexpected ${name}`),
  ];
}

function readInventory(directory, label) {
  try {
    const entries = readdirSync(directory);
    const issues = mismatches(HOSTS, entries, `${label} package`);
    if (issues.length) return { issues };
    const locks = HOSTS.map((host) => readLock(join(directory, host, LOCK_NAME), host, label));
    const lockIssues = locks.flatMap(({ issues }) => issues);
    return { issues: lockIssues, paths: Object.fromEntries(HOSTS.map((host, index) => [host, locks[index].paths])) };
  } catch (error) {
    return { issues: [`${label} package directory: ${error.message}`] };
  }
}

function readLock(file, host, label) {
  const prefix = `${label} ${host}/${LOCK_NAME}`;
  try {
    const lock = JSON.parse(readFileSync(file, 'utf8'));
    if (lock?.schema !== 'doctrine-pack/1' || lock.host !== host ||
        !lock.files || typeof lock.files !== 'object' || Array.isArray(lock.files)) {
      return { issues: [`${prefix}: invalid package lock`] };
    }
    if (!Array.isArray(lock.missingInclude) || lock.missingInclude.length) {
      return { issues: [`${prefix}: package lock has unmatched or invalid includes`] };
    }
    return { issues: [], paths: Object.keys(lock.files) };
  } catch (error) {
    return { issues: [`${prefix}: ${error.message}`] };
  }
}

function readNamespacedPluginFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(relative(root, path).replaceAll('\\', '/'));
      else throw new Error(`unsupported entry ${relative(root, path)}`);
    }
  };
  visit(root);
  return files;
}

function compareNamespacedPlugins(root) {
  try {
    return mismatches(NAMESPACED_PLUGIN_FILES, readNamespacedPluginFiles(root), 'namespaced plugin');
  } catch (error) {
    return [`namespaced plugin directory: ${error.message}`];
  }
}

function compareHost(host, reference, candidate, adjustment = {}) {
  const { add = [], remove = [] } = adjustment;
  const label = `${host} reviewed adjustment`;
  const referencePaths = new Set(reference);
  const stale = [
    ...add.filter((path) => referencePaths.has(path)).map((path) => `${label}: already present ${path}`),
    ...difference(remove, reference).map((path) => `${label}: already absent ${path}`),
  ];
  if (stale.length) return stale;

  return mismatches([...difference(reference, remove), ...add], candidate, host);
}

function failure(issues) {
  return { code: 1, out: issues.map((issue) => `error: ${issue}\n`).join('') };
}

/** Compare the two package roots given as CLI arguments and return an exit code and diagnostic text. */
export function run(argv, changes = REVIEWED_PATH_CHANGES, pluginRoot) {
  let args = argv;
  if (argv.length === 4 && argv[2] === '--plugins' && !pluginRoot) {
    pluginRoot = argv[3];
    args = argv.slice(0, 2);
  }
  if (args.length !== 2 || args.some((arg) => !arg) || (pluginRoot !== undefined && !pluginRoot)) {
    return { code: 2, out: 'usage: release-inventory.mjs <reviewed-packages> <candidate-packages> [--plugins <repo-root>]\n' };
  }
  const [reviewed, candidate] = args;
  const reference = readInventory(reviewed, 'reviewed');
  const current = readInventory(candidate, 'candidate');
  const readIssues = [...reference.issues, ...current.issues];
  if (readIssues.length) return failure(readIssues);

  const unexpectedHosts = difference(Object.keys(changes), HOSTS);
  if (unexpectedHosts.length) {
    return failure(unexpectedHosts.map((host) => `reviewed adjustment: unknown host ${host}`));
  }
  const wrongCounts = HOSTS.filter((host) => reference.paths[host].length !== REVIEWED_LOCK_COUNTS[host]);
  if (wrongCounts.length) {
    return failure(wrongCounts.map((host) =>
      `reviewed ${host}: expected ${REVIEWED_LOCK_COUNTS[host]} locked files, got ${reference.paths[host].length}`));
  }

  const issues = HOSTS.flatMap((host) => compareHost(host, reference.paths[host], current.paths[host], changes[host]));
  if (pluginRoot) issues.push(...compareNamespacedPlugins(pluginRoot));
  return issues.length ? failure(issues) : { code: 0, out: `ok: exact package paths match for ${HOSTS.join(', ')}${pluginRoot ? ' and namespaced plugins' : ''}\n` };
}

if (isMain(import.meta.url)) {
  const { code, out } = run(process.argv.slice(2));
  (code === 0 ? process.stdout : process.stderr).write(out);
  process.exitCode = code;
}
