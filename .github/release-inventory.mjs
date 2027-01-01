import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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
// The CLI-capable runner packs also carry the workflow's orchestration contract files.
const RUNNER_ASSET_PATHS = ['contract.json', 'fixture.json', 'trace.golden.json']
  .map((name) => `orchestrations/security-assess/${name}`);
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
const REVIEWED_PATH_CHANGES = {
  antigravity: { add: [OVERVIEW_PATH, ...PROTECTED_PATHS, ...HANDOVER_PATHS, ...PORTABLE_PURSUE_PATHS, ...WORKFLOW_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, ...PLAN_CLAIM_PATHS, ...RUNNER_ASSET_PATHS, ...RUNNER_CHECK_SCRIPTS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, TRAIN_VERSION_GUIDE, ...PORTABLE_CODE_AUDIT_SKILL_PATHS, WEB_IMPLEMENTATION_GUIDE, ...PORTABLE_ASSET_DESIGN_PATHS, PORTABLE_CONNECTOR_GUIDE, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
  'claude-code': { add: [OVERVIEW_PATH, OVERVIEW_COMMAND, ...PROTECTED_PATHS, 'hooks/protected-paths.md', GUARD_FAILURE_PATH, ...PLAN_REVIEW_HOOK_PATHS, ...AEDILE_TRIAL_PATHS, ...PUSH_WATCH_PATHS, 'scripts/merge-train/README.md', ...HANDOVER_PATHS, ...PURSUE_PATHS, ...PURSUE_P7_PATHS, ...PURSUE_TIMEOUT_PATHS, 'scripts/hooks/plan-guard.mjs', 'scripts/hooks/model-reason.mjs', 'hooks/request-queue.md', 'hooks/model-reason.md', ...WORKFLOW_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, 'scripts/tools-sync/README.md', CONFLICT_RULE, ...CLAUDE_ONLY_CHECK_SCRIPTS, ...RUNNER_CHECK_SCRIPTS, ...PLAN_CLAIM_PATHS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, ...CODE_AUDIT_PATHS, ...CLAUDE_TRAIN_VERSION_PATHS, TRAIN_VERSION_GUIDE, CODE_AUDIT_SKILL, WEB_IMPLEMENTATION_GUIDE, ...ASSET_DESIGN_PATHS, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, REQUEST_QUEUE_HOOK, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
  codex: { add: [OVERVIEW_PATH, ...PROTECTED_PATHS, ...HANDOVER_PATHS, ...PORTABLE_PURSUE_PATHS, ...WORKFLOW_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, ...PLAN_CLAIM_PATHS, ...RUNNER_ASSET_PATHS, ...RUNNER_CHECK_SCRIPTS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, TRAIN_VERSION_GUIDE, ...PORTABLE_CODE_AUDIT_SKILL_PATHS, WEB_IMPLEMENTATION_GUIDE, ...PORTABLE_ASSET_DESIGN_PATHS, PORTABLE_CONNECTOR_GUIDE, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, REQUEST_QUEUE_HOOK, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
  generic: { add: [OVERVIEW_PATH, ...PROTECTED_PATHS, ...HANDOVER_PATHS, ...PORTABLE_PURSUE_PATHS, ...WORKFLOW_PATHS, ...PLAN_VIEW_PATHS, ...TOOLS_COPY_PATHS, ...BUILD_FOLDER_PATHS, ...PLAN_CLAIM_PATHS, ...LOCAL_PROOF_PATHS, ...SWARM_TRAIN_PATHS, TRAIN_VERSION_GUIDE, ...PORTABLE_CODE_AUDIT_SKILL_PATHS, WEB_IMPLEMENTATION_GUIDE, ...PORTABLE_ASSET_DESIGN_PATHS, PORTABLE_CONNECTOR_GUIDE, DOCUMENT_PRODUCTION_GUIDE, HOST_HANDOFFS_GUIDE, ...EVERYDAY_GUIDES, ...SCENE_GUIDES, BLOOD_GUIDE, DURABLE_RECORDS_GUIDE, ...PERSONALITY_PATHS, ALIAS_PATH, ...REQUEST_QUEUE_PATHS, INDEX_GATE_PATH, ...PLAN_REVIEW_PATHS, ...SMALL_WARNING_PATHS], remove: [REMOVED_PERSONALITY] },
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
export function run(argv, changes = REVIEWED_PATH_CHANGES) {
  if (argv.length !== 2 || argv.some((arg) => !arg)) {
    return { code: 2, out: 'usage: release-inventory.mjs <reviewed-packages> <candidate-packages>\n' };
  }
  const [reviewed, candidate] = argv;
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
  return issues.length ? failure(issues) : { code: 0, out: `ok: exact package paths match for ${HOSTS.join(', ')}\n` };
}

if (isMain(import.meta.url)) {
  const { code, out } = run(process.argv.slice(2));
  (code === 0 ? process.stdout : process.stderr).write(out);
  process.exitCode = code;
}
