import '../sandbox-home.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { NAMESPACED_PLUGIN_FILES, run } from '../../.github/release-inventory.mjs';
import { runnerFiles } from '../../scripts/hosts/adapters/runner.mjs';
import { skillStubs } from '../../scripts/hosts/adapters/skill-stubs.mjs';
import { selectFiles } from '../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../scripts/hosts/lib/registry.mjs';

const HOST_COUNTS = { antigravity: 479, 'claude-code': 454, codex: 483, generic: 365 };
const ORIGINAL = 'data/file-0.txt';
const REPLACEMENT = 'data/renamed.txt';
const CONNECTOR_GUIDE = 'guides/host-connectors.md';
const WEB_IMPLEMENTATION_GUIDE = 'skills/coding/web-implementation.md';
const DURABLE_RECORDS_GUIDE = 'guides/durable-records.md';
const SCENE_GUIDES = [
  'skills/coding/languages/godot-scene.md',
  'skills/media-analysis/blender-motion.md',
];
const DOCUMENT_PRODUCTION_GUIDE = 'skills/coding/document-production.md';
const HOST_HANDOFFS_GUIDE = 'skills/coding/host-handoffs.md';
const EVERYDAY_GUIDES = ['skills/everyday-tasks/files.md', 'skills/everyday-tasks/practice.md'];
const CONFLICT_RULE = 'scripts/check-docs/conflicts.mjs';
const CLAUDE_ONLY_CHECK_SCRIPTS = ['scripts/check-blood-examples.mjs'];
const RUNNER_CHECK_SCRIPTS = ['scripts/check-docs/workflow-effects.mjs'];
const ORCHESTRATOR_PROFILE_PATHS = ['agents/orchestrator.md', 'profiles/README.md', 'workflows/AGENTS.orchestrator.md'];
const RUNNER_PACKAGE_PATHS = ['scripts/workflows/orchestrator.mjs'];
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
const CODE_AUDIT_SKILL_STUB = '.agents/skills/code-audit/SKILL.md';
const CLAUDE_TRAIN_VERSION_PATHS = ['scripts/train-version.mjs'];
const TRAIN_VERSION_GUIDE = 'skills/operations/train-version.md';
const ASSET_DESIGN_ENTRY = 'skills/asset-design/SKILL.md';
const ASSET_DESIGN_PATHS = [
  ASSET_DESIGN_ENTRY,
  'skills/asset-design/2d-assets.md',
  'skills/asset-design/3d-models.md',
  'skills/asset-design/motion-and-sound.md',
  'skills/asset-design/pixel-art.md',
];
const ASSET_DESIGN_STUB = '.agents/skills/asset-design/SKILL.md';
const PERSONALITY_PATHS = [
  'ainz_ooal_gown', 'albedo', 'cocytus', 'demiurge', 'hamusuke', 'narberal_gamma', 'pandoras_actor', 'sebas_tian',
].map((name) => `personalities/${name}.md`);
const ALIAS_PATH = 'scripts/hooks/lib/personality-aliases.mjs';
const REMOVED_PERSONALITY = 'personalities/sebastian_michaelis.md';
const SMALL_WARNING_PATHS = ['command-warnings', 'start-checkout', 'version-notice'].map((name) => `scripts/hooks/lib/${name}.mjs`);

function packageFixture(directory, host, count, { hash, first = ORIGINAL, added = [], removed }) {
  const paths = Array.from({ length: count }, (_, index) =>
    index === 0 ? first : index === 1 ? REMOVED_PERSONALITY : `data/file-${index}.txt`)
    .filter((path) => path !== removed).concat(added);
  const lock = {
    schema: 'doctrine-pack/1',
    host,
    files: Object.fromEntries(paths.map((path) => [path, hash])),
    missingInclude: [],
  };
  mkdirSync(join(directory, host), { recursive: true });
  writeFileSync(join(directory, host, 'generated.lock'), JSON.stringify(lock));
}

function inventories(t, { rename = false, additions = {} } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'doctrine-release-inventory-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const reviewed = join(temp, 'reviewed');
  const candidate = join(temp, 'candidate');
  for (const [host, count] of Object.entries(HOST_COUNTS)) {
    const baselineFirst = host === 'claude-code' ? CONNECTOR_GUIDE : ORIGINAL;
    packageFixture(reviewed, host, count, { hash: 'a'.repeat(64), first: baselineFirst });
    packageFixture(candidate, host, count, {
      hash: 'b'.repeat(64),
      first: rename && host === 'codex' ? REPLACEMENT : baselineFirst,
      added: additions[host],
      // Additions stand for the reviewed adjustment as a whole, which also drops the old butler profile.
      removed: additions[host] && REMOVED_PERSONALITY,
    });
  }
  return [reviewed, candidate];
}

function pluginInventory(t, { omit = [], renamed = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'doctrine-plugin-inventory-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const omitted = new Set(omit);
  const renames = new Map(renamed);
  for (const file of NAMESPACED_PLUGIN_FILES) {
    if (omitted.has(file) || renames.has(file)) continue;
    const target = join(root, file);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, 'fixture');
  }
  for (const [, replacement] of renames) {
    const target = join(root, replacement);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, 'fixture');
  }
  return root;
}

test('accepts the same locked paths with different content hashes across all hosts', (t) => {
  assert.equal(run(inventories(t), {}).code, 0);
});

test('rejects a same-count file replacement and reports both paths', (t) => {
  const result = run(inventories(t, { rename: true }), {});
  assert.equal(result.code, 1);
  assert.equal(result.out, `error: codex: missing ${ORIGINAL}\nerror: codex: unexpected ${REPLACEMENT}\n`);
});

test('checks namespaced Tools and CAS payloads independently from host locks', (t) => {
  const result = run([...inventories(t), '--plugins', pluginInventory(t)], {});
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /namespaced plugins/);
});

test('namespaced plugin inventory rejects missing and renamed entries', (t) => {
  const missing = 'plugins/imperium-cas/tools/cas.mjs';
  const renamed = 'plugins/imperium-tools/tools/plan.mjs';
  const replacement = 'plugins/imperium-tools/tools/plan-renamed.mjs';
  const result = run([...inventories(t), '--plugins', pluginInventory(t, {
    omit: [missing],
    renamed: [[renamed, replacement]],
  })], {});
  assert.equal(result.code, 1);
  assert.equal(result.out,
    `error: namespaced plugin: missing ${missing}\nerror: namespaced plugin: missing ${renamed}\nerror: namespaced plugin: unexpected ${replacement}\n`);
});

test('accepts only the reviewed host adjustment and detects stale adjustments', (t) => {
  const roots = inventories(t, { rename: true });
  const approved = { codex: { add: [REPLACEMENT], remove: [ORIGINAL] } };
  assert.equal(run(roots, approved).code, 0);
  const stale = run(roots, { codex: { remove: [REPLACEMENT] } });
  assert.equal(stale.code, 1);
  assert.equal(stale.out, `error: codex reviewed adjustment: already absent ${REPLACEMENT}\n`);
});

test('rejects a same-count host replacement', (t) => {
  const roots = inventories(t);
  rmSync(join(roots[1], 'generic'), { recursive: true, force: true });
  mkdirSync(join(roots[1], 'unreviewed'));
  const result = run(roots, {});
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: candidate package: missing generic\nerror: candidate package: unexpected unreviewed\n');
});

test('fails closed when an expected package has no lock', (t) => {
  const roots = inventories(t);
  rmSync(join(roots[1], 'generic', 'generated.lock'));
  const result = run(roots, {});
  assert.equal(result.code, 1);
  assert.match(result.out, /^error: candidate generic\/generated\.lock:/);
});


const POLICY_PATHS = [
  'scripts/hooks/pursue-policy.mjs',
  'scripts/pursue/policy-evidence.mjs',
  'scripts/pursue/policy.mjs',
  'skills/pursue/policy.md',
];

const PURSUE_TIMEOUT_PATHS = [
  'scripts/pursue/command-output.mjs',
  'scripts/pursue/windows-job-command.mjs',
  'scripts/pursue/windows-run.mjs',
];

const TOOLS_COPY_PATHS = [
  'scripts/context/README.md',
  'scripts/find-program.mjs',
  'scripts/hooks/lib/context-adopt.mjs',
  'scripts/lib/helpers.mjs',
  'scripts/lib/real-path.mjs',
  // DCT-OWNER/folders
  'scripts/build-folders.mjs',
  'scripts/build-folders/README.md',
  'scripts/build-folders/checks.mjs',
  'scripts/build-folders/layout.mjs',
  'scripts/hooks/lib/build-note.mjs',
  'scripts/hooks/lib/build-record.mjs',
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

const QUEUE_HOOK = 'scripts/hooks/request-queue.mjs';
// DOCTRINE-HANDOVER/1: the hand-over form, its schema and the gate check ship in every host package.
const HANDOVER_FILES = ['scripts/hooks/lib/handover.mjs', 'templates/handover.md', 'templates/handover.schema.json'];

// DCT-AEDILE-IMPL: the lane trial and its procedure ship with the Claude scripts only.
const AEDILE_TRIAL_FILES = ['scripts/aedile-trial.mjs', 'scripts/aedile-trial/README.md'];
// DCT-PUSH-FACTS: the push watch ships with the Claude scripts only.
const isPushWatch = (file) => file === 'scripts/push-watch.mjs' || file.startsWith('scripts/push-watch/');

function selectedAdditionsByHost() {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  return Object.fromEntries(loadRegistry(root).hosts.map((host) => {
    const runnerPack = host.id === 'codex' || host.id === 'antigravity';
    const selected = selectFiles(host, root).files;
    const skillContents = new Map(selected.filter((file) => [ASSET_DESIGN_ENTRY, CODE_AUDIT_SKILL].includes(file))
      .map((file) => [file, readFileSync(join(root, file))]));
    const generated = [...runnerFiles(host, root), ...skillStubs(host, skillContents)].map(([path]) => path);
    const files = [...new Set([...selected, ...generated])];
    const added = files.filter((file) => file === 'scripts/hooks/lib/protected-paths.mjs' ||
      (file === 'hooks/protected-paths.md' && host.id === 'claude-code') ||
      (file === 'hooks/guard-failure.md' && host.id === 'claude-code') ||
      file === 'scripts/pursue-checkin.mjs' || file === 'scripts/pursue-ledger.mjs' ||
      file === 'skills/pursue/check-in.md' || file === 'skills/pursue/pool-keeper.md' ||
      file === 'skills/pursue/ci-backlog.md' || file === 'scripts/pursue/ledger-seed.mjs' ||
      file.startsWith('scripts/pursue/check-in/') || file === 'workflows/security-assess.js' || ORCHESTRATOR_PROFILE_PATHS.includes(file) || (runnerPack && RUNNER_PACKAGE_PATHS.includes(file)) ||
      file.startsWith('orchestrations/security-assess/') || (file === 'scripts/pursue/ledger.mjs' && host.id !== 'claude-code') ||
      file.startsWith('scripts/plan/view/') || file === 'scripts/plan/reach.mjs' || file === 'scripts/plan/repos.mjs' ||
      (host.id === 'claude-code' && CODE_AUDIT_PATHS.includes(file)) || file === CODE_AUDIT_SKILL ||
      (host.id !== 'claude-code' && file === CODE_AUDIT_SKILL_STUB) ||
      (host.id === 'claude-code' && CLAUDE_TRAIN_VERSION_PATHS.includes(file)) || file === TRAIN_VERSION_GUIDE ||
      POLICY_PATHS.includes(file) || PURSUE_TIMEOUT_PATHS.includes(file) || TOOLS_COPY_PATHS.includes(file) || file === 'scripts/tools-sync/README.md' || file === 'scripts/merge-train/README.md' ||
      (file === CONNECTOR_GUIDE && host.id !== 'claude-code') ||
      file === 'guides/plan-claim.md' || file === 'scripts/hooks/plan-guard.mjs' || file === 'scripts/hooks/model-reason.mjs' || file === 'hooks/model-reason.md' ||
      file === 'scripts/hooks/lib/merge-evidence.mjs' || file === 'scripts/local-proof.mjs' ||
      file === 'scripts/local-rust-cache.mjs' || file === 'scripts/local-rust-cache-config.mjs' ||
      file === 'skills/ci-and-hardware/local-rust-cache.md' || file.startsWith('scripts/swarm-train') || ['skills/swarm/train.md', 'skills/swarm/launch.md'].includes(file) || file === WEB_IMPLEMENTATION_GUIDE || file === DOCUMENT_PRODUCTION_GUIDE || file === HOST_HANDOFFS_GUIDE ||
      EVERYDAY_GUIDES.includes(file) || file === CONFLICT_RULE ||
      (host.id === 'claude-code' && CLAUDE_ONLY_CHECK_SCRIPTS.includes(file)) ||
      ((runnerPack || host.id === 'claude-code') && RUNNER_CHECK_SCRIPTS.includes(file)) ||
      ASSET_DESIGN_PATHS.includes(file) || file === ASSET_DESIGN_STUB || SCENE_GUIDES.includes(file) ||
      file === DURABLE_RECORDS_GUIDE || file === 'skills/coding/languages/blood.md' || PERSONALITY_PATHS.includes(file) || file === ALIAS_PATH ||
      file.startsWith('scripts/ledger/queue/') || file === QUEUE_HOOK || file === 'hooks/request-queue.md' ||
      HANDOVER_FILES.includes(file) || AEDILE_TRIAL_FILES.includes(file) || isPushWatch(file) ||
      file === 'scripts/hooks/lib/index-gate.mjs' || SMALL_WARNING_PATHS.includes(file) || file === 'scripts/zero-tests.mjs' || /^scripts\/hooks\/lib\/(open-points|review-tool|transcript-calls)\.mjs$/.test(file) ||
      (['hooks/plan-review.md', 'scripts/hooks/plan-review.mjs'].includes(file) && host.id === 'claude-code') ||
      file === 'scripts/ledger/overview.mjs' || (file === 'commands/status.md' && host.id === 'claude-code'));
    return [host.id, added];
  }));
}

test('the reviewed adjustment matches the actual added paths selected for every host', (t) => {
  const additions = selectedAdditionsByHost();
  for (const host of Object.keys(HOST_COUNTS)) {
    const runnerPack = host === 'codex' || host === 'antigravity';
    assert.equal(additions[host].length, { 'claude-code': 235, codex: 188, antigravity: 187, generic: 182 }[host], host);
    assert.deepEqual(ORCHESTRATOR_PROFILE_PATHS.filter((file) => !additions[host].includes(file)), [], `${host} coordinator profile and docs`);
    assert.deepEqual(RUNNER_PACKAGE_PATHS.filter((file) => additions[host].includes(file)),
      runnerPack ? RUNNER_PACKAGE_PATHS : [], `${host} coordinator runner dependency`);
    assert.deepEqual(CODE_AUDIT_PATHS.filter((file) => additions[host].includes(file)),
      host === 'claude-code' ? CODE_AUDIT_PATHS : [], `${host} code-audit files`);
    assert.equal(additions[host].includes(CODE_AUDIT_SKILL), true, `${host} code-audit skill`);
    assert.equal(additions[host].includes(CODE_AUDIT_SKILL_STUB), host !== 'claude-code', `${host} code-audit skill stub`);
    assert.deepEqual(CLAUDE_TRAIN_VERSION_PATHS.filter((file) => additions[host].includes(file)),
      host === 'claude-code' ? CLAUDE_TRAIN_VERSION_PATHS : [], `${host} train-version script`);
    assert.ok(additions[host].includes(TRAIN_VERSION_GUIDE), `${host} train-version guide`);
    assert.equal(additions[host].filter((file) => file.startsWith('scripts/ledger/queue/')).length, 8, host);
    assert.ok(additions[host].includes('scripts/ledger/queue/split.mjs'), host);
    assert.equal(additions[host].includes(QUEUE_HOOK), ['claude-code', 'codex'].includes(host), host);
    assert.equal(additions[host].includes('scripts/tools-sync/README.md'), host === 'claude-code', host);
    assert.equal(additions[host].includes('scripts/merge-train/README.md'), host === 'claude-code', host);
    assert.equal(additions[host].includes('scripts/hooks/plan-guard.mjs'), host === 'claude-code', host);
    assert.equal(additions[host].includes('scripts/hooks/model-reason.mjs'), host === 'claude-code', host);
    assert.deepEqual(POLICY_PATHS.filter((file) => additions[host].includes(file)),
      host === 'claude-code' ? POLICY_PATHS : [], host);
    assert.deepEqual(PURSUE_TIMEOUT_PATHS.filter((file) => additions[host].includes(file)),
      host === 'claude-code' ? PURSUE_TIMEOUT_PATHS : [], host);
    assert.equal(additions[host].includes('orchestrations/security-assess/contract.json'), runnerPack, host);
    assert.ok(additions[host].includes(WEB_IMPLEMENTATION_GUIDE), host);
    assert.ok(additions[host].includes(DURABLE_RECORDS_GUIDE), host);
    assert.ok(additions[host].includes('skills/coding/languages/blood.md'), host);
    assert.deepEqual(CLAUDE_ONLY_CHECK_SCRIPTS.filter((file) => additions[host].includes(file)),
      host === 'claude-code' ? CLAUDE_ONLY_CHECK_SCRIPTS : [], host);
    assert.deepEqual(RUNNER_CHECK_SCRIPTS.filter((file) => additions[host].includes(file)),
      runnerPack || host === 'claude-code' ? RUNNER_CHECK_SCRIPTS : [], host);
    assert.deepEqual([...PERSONALITY_PATHS, ALIAS_PATH].filter((file) => !additions[host].includes(file)), [], host);
    assert.ok(additions[host].includes(DOCUMENT_PRODUCTION_GUIDE), host);
    assert.ok(additions[host].includes(HOST_HANDOFFS_GUIDE), host);
    assert.deepEqual(EVERYDAY_GUIDES.filter((file) => !additions[host].includes(file)), [], host);
    assert.equal(additions[host].includes(CONFLICT_RULE), host === 'claude-code', host);
    assert.equal(additions[host].filter(isPushWatch).length, host === 'claude-code' ? 13 : 0, host);
    assert.deepEqual(AEDILE_TRIAL_FILES.filter((file) => additions[host].includes(file)),
      host === 'claude-code' ? AEDILE_TRIAL_FILES : [], host);
    assert.equal(additions[host].includes(CONNECTOR_GUIDE), host !== 'claude-code', host);
    assert.deepEqual(ASSET_DESIGN_PATHS.filter((path) => !additions[host].includes(path)), [], host);
    assert.deepEqual(SCENE_GUIDES.filter((file) => !additions[host].includes(file)), [], host);
    assert.equal(additions[host].includes(ASSET_DESIGN_STUB), host !== 'claude-code', host);
    assert.ok(additions[host].includes('workflows/security-assess.js'), host);
    assert.ok(additions[host].includes('scripts/local-rust-cache.mjs'), host);
    assert.ok(additions[host].includes('scripts/local-rust-cache-config.mjs'), host);
    assert.ok(additions[host].includes('skills/ci-and-hardware/local-rust-cache.md'), host);
    assert.ok(additions[host].includes('scripts/pursue-checkin.mjs'), host);
    assert.ok(additions[host].includes('skills/pursue/check-in.md'), host);
    assert.ok(additions[host].includes('skills/pursue/pool-keeper.md'), host);
    assert.ok(additions[host].includes('skills/pursue/ci-backlog.md'), host);
    assert.ok(additions[host].includes('scripts/pursue/check-in/backlog-report.mjs'), host);
    assert.ok(additions[host].includes('scripts/pursue/check-in/pool-read.mjs'), host);
    assert.ok(additions[host].includes('scripts/pursue-ledger.mjs'), host);
    assert.ok(additions[host].includes('scripts/pursue/ledger-seed.mjs'), host);
    assert.ok(additions[host].includes('scripts/plan/view/style.css'), host);
    assert.deepEqual(TOOLS_COPY_PATHS.filter((file) => !additions[host].includes(file)), [], host);
  }
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 0, result.out);
});

test('the coordinator profile, docs, and runner dependency are required at their package boundaries', (t) => {
  const baseline = selectedAdditionsByHost();
  const required = Object.keys(HOST_COUNTS).flatMap((host) => ORCHESTRATOR_PROFILE_PATHS.map((file) => [host, file]));
  required.push(['codex', RUNNER_PACKAGE_PATHS[0]], ['antigravity', RUNNER_PACKAGE_PATHS[0]]);
  for (const [host, missing] of required) {
    const additions = Object.fromEntries(Object.entries(baseline).map(([id, files]) => [id, [...files]]));
    additions[host] = additions[host].filter((file) => file !== missing);
    const result = run(inventories(t, { additions }));
    assert.equal(result.code, 1, `${host} ${missing}`);
    assert.ok(result.out.includes(`error: ${host}: missing ${missing}\n`), result.out);
  }

  const additions = Object.fromEntries(Object.entries(baseline).map(([id, files]) => [id, [...files]]));
  const renamed = 'agents/coordinator.md';
  additions.codex = additions.codex.filter((file) => file !== ORCHESTRATOR_PROFILE_PATHS[0]);
  additions.codex.push(renamed);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.ok(result.out.includes(`error: codex: missing ${ORCHESTRATOR_PROFILE_PATHS[0]}\n`), result.out);
  assert.ok(result.out.includes(`error: codex: unexpected ${renamed}\n`), result.out);
});

test('the reviewed adjustment reports a missing Pursue runtime file in one host', (t) => {
  const additions = selectedAdditionsByHost();
  const missing = 'scripts/pursue/check-in/hardware.mjs';
  additions.codex = additions.codex.filter((file) => file !== missing);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: codex: missing ' + missing + '\n');
});

test('the portable backlog cannot ship without its renderer or context guide', (t) => {
  const additions = selectedAdditionsByHost();
  const renderer = 'scripts/pursue/check-in/backlog-report.mjs';
  const guide = 'skills/pursue/ci-backlog.md';
  additions.codex = additions.codex.filter((file) => file !== renderer);
  additions.generic = additions.generic.filter((file) => file !== guide);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: codex: missing ' + renderer + '\nerror: generic: missing ' + guide + '\n');
});

test('the portable pool cannot ship without the decision ledger', (t) => {
  const additions = selectedAdditionsByHost();
  const missing = 'scripts/pursue/ledger.mjs';
  additions.generic = additions.generic.filter((file) => file !== missing);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: generic: missing ' + missing + '\n');
});

test('the portable Pursue seed entry and module must both ship', (t) => {
  const additions = selectedAdditionsByHost();
  const entry = 'scripts/pursue-ledger.mjs';
  const module = 'scripts/pursue/ledger-seed.mjs';
  additions.codex = additions.codex.filter((file) => file !== entry);
  additions.generic = additions.generic.filter((file) => file !== module);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: codex: missing ' + entry + '\nerror: generic: missing ' + module + '\n');
});

test('the web implementation guide is required across all host packages', (t) => {
  const additions = Object.fromEntries(Object.entries(selectedAdditionsByHost()).map(([host, paths]) =>
    [host, paths.filter((path) => path !== WEB_IMPLEMENTATION_GUIDE)]));
  const result = run(inventories(t, { additions }));
  const expected = Object.keys(HOST_COUNTS).map((host) => `error: ${host}: missing ${WEB_IMPLEMENTATION_GUIDE}\n`);
  assert.equal(result.code, 1);
  assert.equal(result.out, expected.join(''));
});

test('the reviewed asset inventory requires canonical guides and portable discovery stubs', (t) => {
  const additions = selectedAdditionsByHost();
  const guide = 'skills/asset-design/2d-assets.md';
  additions['claude-code'] = additions['claude-code'].filter((path) => path !== guide);
  additions.codex = additions.codex.filter((path) => path !== ASSET_DESIGN_STUB);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, `error: claude-code: missing ${guide}\nerror: codex: missing ${ASSET_DESIGN_STUB}\n`);
});

test('requires the promoted connector guide in every portable package', (t) => {
  const additions = Object.fromEntries(Object.entries(selectedAdditionsByHost()).map(([host, paths]) =>
    [host, paths.filter((path) => path !== CONNECTOR_GUIDE)]));
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, ['antigravity', 'codex', 'generic']
    .map((host) => 'error: ' + host + ': missing ' + CONNECTOR_GUIDE + '\n').join(''));
});

test('release inventory rejects a missing document production guide', (t) => {
  const additions = selectedAdditionsByHost();
  additions.generic = additions.generic.filter((file) => file !== DOCUMENT_PRODUCTION_GUIDE);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: generic: missing ' + DOCUMENT_PRODUCTION_GUIDE + '\n');
});

test('release inventory rejects a missing host handoffs guide', (t) => {
  const additions = selectedAdditionsByHost();
  additions.generic = additions.generic.filter((file) => file !== HOST_HANDOFFS_GUIDE);
  const result = run(inventories(t, { additions }));
  assert.equal(result.code, 1);
  assert.equal(result.out, 'error: generic: missing ' + HOST_HANDOFFS_GUIDE + '\n');
});

test('the durable records guide is required across all host packages', (t) => {
  const additions = Object.fromEntries(Object.entries(selectedAdditionsByHost()).map(([host, paths]) =>
    [host, paths.filter((path) => path !== DURABLE_RECORDS_GUIDE)]));
  const result = run(inventories(t, { additions }));
  const expected = Object.keys(HOST_COUNTS).map((host) => `error: ${host}: missing ${DURABLE_RECORDS_GUIDE}\n`);
  assert.equal(result.code, 1);
  assert.equal(result.out, expected.join(''));
});
