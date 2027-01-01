// DCT-XHOST/XH6: the Codex adapter. Fixtures come from the documented formats (unverified against a live host).
// Checks: one TOML agent per Doctrine agent with the documented keys, tiers inherit unless the override file maps them,
// a bad override is rejected, the manifest and skill stubs are present, the Codex package carries its own adapter doc and
// no Claude-only or Antigravity files, and the package installs cleanly.
import '../../sandbox-home.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { agentToml, readTierOverrides, tierOverrideProblems } from '../../../scripts/hosts/adapters/codex.mjs';
import { run } from '../../../scripts/hosts/host-build.mjs';
import { install } from '../../../scripts/hosts/lib/install.mjs';
import { buildPackage, verifyLock } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';
import { fixtureBatch, PRIVATE } from '../../pursue/replay/ledger-seed.mjs';
import { request as workflowRequest } from '../../../scripts/workflows/profiles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const root = join(HERE, '../../..');
const codex = loadRegistry(root).hosts.find((h) => h.id === 'codex');
const DOCUMENTED_KEYS = new Set(['name', 'description', 'developer_instructions', 'model', 'model_reasoning_effort']);
let work;

before(() => { work = mkdtempSync(join(tmpdir(), 'xhost-codex-')); });
after(() => rmSync(work, { recursive: true, force: true }));

/** Parse the flat `key = "string"` lines of the TOML these files use (comments and blank lines skipped). */
function parseToml(text) {
  const out = {};
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const m = line.match(/^([a-z_]+) = (".*")$/);
    assert.ok(m, `not a key = "string" line: ${line.slice(0, 60)}`);
    out[m[1]] = JSON.parse(m[2]);
  }
  return out;
}

const tomlOf = (dir) => readdirSync(join(dir, '.codex/agents')).sort();

test('the documented fixture parses with the documented keys only', () => {
  const doc = parseToml(readFileSync(join(HERE, 'fixtures/agent.documented.toml'), 'utf8'));
  for (const k of Object.keys(doc)) assert.ok(DOCUMENTED_KEYS.has(k), k);
  assert.equal(doc.model_reasoning_effort, 'medium');
});

test('one agent file per Doctrine agent, documented keys only, no model or effort by default', () => {
  const { dir } = buildPackage(codex, { root, out: join(work, 'plain') });
  const agents = readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(tomlOf(dir), agents.map((a) => `doctrine-${a}.toml`));
  for (const a of agents) {
    const t = parseToml(readFileSync(join(dir, `.codex/agents/doctrine-${a}.toml`), 'utf8'));
    for (const k of Object.keys(t)) assert.ok(DOCUMENTED_KEYS.has(k), `${a}: ${k}`);
    assert.equal(t.name, `doctrine-${a}`);
    assert.ok(t.description.length > 10 && t.developer_instructions.length > 100, a);
    assert.ok(!('model' in t) && !('model_reasoning_effort' in t), `${a} must inherit`);
    assert.ok(!t.developer_instructions.includes('${CLAUDE_PLUGIN_ROOT}'), `${a} keeps a plugin-root path`);
    assert.ok(!t.developer_instructions.startsWith('---'), `${a} keeps its frontmatter`);
  }
  assert.deepEqual(verifyLock(dir), []);
});


test('the workflow adapter gives only the exact orchestrator profile coordinator framing', async () => {
  const root = join(work, 'workflow-profiles');
  mkdirSync(join(root, 'agents'), { recursive: true });
  writeFileSync(join(root, 'agents/orchestrator.md'), '---\nname: orchestrator\ndescription: coordinator\ntier: specialist\n---\nRole: orchestrator.');
  writeFileSync(join(root, 'agents/implementer.md'), '---\nname: implementer\ndescription: worker\ntier: specialist\n---\nRole: leaf.');
  const config = { root, choices: { specialist: { model: 'sonnet', effort: 'medium' } } };
  const options = { schema: {}, effort: 'medium' };
  const orchestrator = await workflowRequest(config, 'coordinate this batch', { ...options, agentType: 'doctrine:orchestrator' });
  const leaf = await workflowRequest(config, 'implement this task', { ...options, agentType: 'doctrine:implementer' });
  assert.match(orchestrator.prompt, /^Act as an orchestrator/);
  assert.match(leaf.prompt, /^Act as a leaf/);
});
test('the orchestrator is generated exactly once and leaves retain their role', () => {
  const { dir } = buildPackage(codex, { root, out: join(work, 'orchestrator') });
  const agents = readdirSync(join(root, 'agents')).filter((f) => f === 'orchestrator.md');
  assert.equal(agents.length, 1);
  const orchestrator = parseToml(readFileSync(join(dir, '.codex/agents/doctrine-orchestrator.toml'), 'utf8'));
  assert.match(orchestrator.developer_instructions, /Role: orchestrator\./);
  const implementer = parseToml(readFileSync(join(dir, '.codex/agents/doctrine-implementer.toml'), 'utf8'));
  assert.match(implementer.developer_instructions, /Role: leaf\./);
});

test('an override file pins model and effort for the agents of that tier only', () => {
  const tiers = readTierOverrides(join(HERE, 'fixtures/tiers.override.json'));
  const { dir } = buildPackage(codex, { root, out: join(work, 'tiered'), tiers });
  const tierOf = (a) => /^tier: (\w+)$/m.exec(readFileSync(join(root, 'agents', `${a}.md`), 'utf8'))[1];
  for (const f of tomlOf(dir)) {
    const a = f.slice('doctrine-'.length, -'.toml'.length);
    const t = parseToml(readFileSync(join(dir, '.codex/agents', f), 'utf8'));
    const tier = tierOf(a);
    assert.equal(t.model, tiers[tier]?.model, `${a} (${tier}) model`);
    assert.equal(t.model_reasoning_effort, tiers[tier]?.effort, `${a} (${tier}) effort`);
  }
});

test('a bad override file is refused, by the validator and by the CLI', () => {
  assert.deepEqual(tierOverrideProblems(null), []);
  assert.deepEqual(tierOverrideProblems({}), []);
  assert.match(tierOverrideProblems({ ultra: {} })[0], /unknown tier/);
  assert.match(tierOverrideProblems({ economy: { effort: 'max' } })[0], /effort must be one of/);
  assert.match(tierOverrideProblems({ economy: { model: '' } })[0], /model must be a non-empty/);
  assert.match(tierOverrideProblems({ economy: { speed: 1 } })[0], /unknown key/);
  assert.match(tierOverrideProblems([])[0], /JSON object/);
  const bad = join(work, 'bad.json');
  writeFileSync(bad, JSON.stringify({ economy: { effort: 'max' } }));
  const r = run(['--build', '--host', 'codex', '--out', join(work, 'cli-bad'), '--tiers', bad]);
  assert.equal(r.code, 1);
  assert.match(r.out, /effort must be one of/);
  assert.equal(existsSync(join(work, 'cli-bad')), false);
});

test('the CLI builds with a valid override file', () => {
  const r = run(['--build', '--host', 'codex', '--out', join(work, 'cli-ok'), '--tiers', join(HERE, 'fixtures/tiers.override.json')]);
  assert.equal(r.code, 0, r.out);
  assert.ok(existsSync(join(work, 'cli-ok/codex/.codex/agents/doctrine-implementer.toml')));
});

test('agent text with quotes, backslashes and newlines survives the TOML string encoding', () => {
  const src = '---\nname: x\ndescription: "Doctrine leaf: it says hi"\ntier: economy\n---\nLine one "quoted" \\ back\nLine two\n';
  const t = parseToml(agentToml('x', src, null));
  assert.equal(t.description, 'Doctrine leaf: it says hi');
  assert.equal(t.developer_instructions, 'Line one "quoted" \\ back\nLine two');
});

test('the package has the manifest, skill stubs, its adapter doc and no other host adapter', () => {
  const dir = join(work, 'plain/codex');
  const manifest = JSON.parse(readFileSync(join(dir, '.codex-plugin/plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'doctrine');
  assert.equal(manifest.skills, './skills/');
  assert.equal(manifest.interface.displayName, 'Imperium Doctrine');
  assert.equal(manifest.interface.developerName, manifest.author.name);
  assert.match(manifest.repository, /Imperium-Doctrine$/);
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.ok(existsSync(join(dir, '.agents/skills/coding/SKILL.md')));
  assert.ok(existsSync(join(dir, 'skills/coding/SKILL.md')));
  assert.ok(existsSync(join(dir, 'AGENTS.md')));
  assert.ok(existsSync(join(dir, 'hosts/codex.md')));
  assert.equal(existsSync(join(dir, 'hosts/claude-code.md')), false);
  assert.equal(existsSync(join(dir, 'hosts/antigravity.md')), false);
  assert.equal(existsSync(join(dir, 'hooks/hooks.json')), true);
  assert.equal(existsSync(join(dir, 'scripts/hooks/git-guard.mjs')), true);
});

test('registry: Codex declares the opt-in shell guard and inherited tiers', () => {
  assert.equal(codex.hooks.mode, 'native');
  assert.equal(codex.guards['git-guard'], 'hook');
  assert.equal(codex.guards['skill-guard'], 'command');
  assert.equal(codex.tiers.mode, 'inherit');
  assert.equal(codex.persona.optIn, true);
  assert.equal(codex.status, 'unverified');
});

test('the Codex package installs into a project directory and the files match the lock', () => {
  const target = mkdtempSync(join(work, 'target-'));
  install(join(work, 'plain/codex'), target);
  assert.ok(existsSync(join(target, '.codex/agents/doctrine-critic.toml')));
  assert.ok(existsSync(join(target, 'AGENTS.md')));
});

test('the installed Codex seed CLI needs explicit paths and appends synthetic history once', () => {
  const target = realpathSync(mkdtempSync(join(work, 'seed-install-')));
  const relativeCli = 'scripts/pursue-ledger.mjs';
  assert.ok(install(join(work, 'plain/codex'), target).written.includes(relativeCli));
  const data = realpathSync(mkdtempSync(join(work, 'seed-data-')));
  const inputDir = realpathSync(mkdtempSync(join(work, 'seed-input-')));
  const input = join(inputDir, PRIVATE + '.json');
  const implicitData = join(work, 'unused-environment-data');
  const ledger = join(data, 'pursue', 'ledger.jsonl');
  const batch = fixtureBatch();
  writeFileSync(input, JSON.stringify(batch));

  const invoke = (...args) => {
    const result = spawnSync(process.execPath, [
      '--permission',
      '--allow-fs-read=' + target,
      '--allow-fs-read=' + inputDir,
      '--allow-fs-read=' + data,
      '--allow-fs-write=' + data,
      join(target, relativeCli), ...args,
    ], {
      cwd: target, env: { ...process.env, NODE_OPTIONS: '', DOCTRINE_DATA_DIR: implicitData },
      encoding: 'utf8', timeout: 5000,
    });
    assert.ifError(result.error);
    assert.ok(![input, data, PRIVATE].some((value) => (result.stdout + result.stderr).includes(value)));
    return result;
  };
  const args = ['--file', input, 'seed', '--data-dir', data];
  assert.equal(invoke('seed', '--file', input).status, 2);
  assert.equal(invoke('seed', '--file', input, '--data-dir', 'relative').status, 2);
  assert.equal(invoke('seed', '--file', 'relative', '--data-dir', data).status, 2);
  assert.equal(invoke(...args, '--data-dir', data).status, 2);
  assert.equal(invoke(...args, '--' + PRIVATE).status, 2);
  assert.equal(existsSync(ledger), false);
  const first = invoke(...args);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout.trim(), 'historical entries added: 16');
  const original = readFileSync(ledger, 'utf8');
  assert.deepEqual(original.trim().split('\n').map((row) => JSON.parse(row)), batch.entries);
  const next = invoke(...args);
  assert.equal(next.status, 0, next.stderr);
  assert.equal(next.stdout.trim(), 'historical entries added: 0');
  assert.equal(readFileSync(ledger, 'utf8'), original);
  assert.equal(existsSync(implicitData), false);
});

test('the installed Pursue CLI renders a stale snapshot with source files and network unavailable', async () => {
  const target = realpathSync(mkdtempSync(join(work, 'checkin-install-')));
  const relativeCli = 'scripts/pursue-checkin.mjs';
  const installed = install(join(work, 'plain/codex'), target);
  assert.ok(installed.written.includes(relativeCli));
  const cli = join(target, relativeCli);
  const { main } = await import(pathToFileURL(cli).href);
  const data = realpathSync(mkdtempSync(join(work, 'checkin-')));
  const original = join(mkdtempSync(join(work, 'checkin-source-')), 'imperium.json');
  const now = Date.now();
  const capturedAt = now - 240_000;
  const sourceAt = capturedAt - 60_000;
  writeFileSync(original, JSON.stringify({
    observed_at: sourceAt, sessions: [{ session_id: 'observed-test-worker', status: 'working', last_turn_at: sourceAt }],
  }));
  const session = 'codex-session';
  const args = ['--session', session, '--data-dir', data];
  const env = { DOCTRINE_HOST: 'codex' };
  const collected = await main([
    'collect', ...args, '--imperium-json', original, '--hardware-root', join(data, 'empty-hardware-lock'),
  ], env, { clock: () => capturedAt });
  assert.equal(collected.code, 0, collected.out);
  const key = createHash('sha256').update(session).digest('hex');
  const state = join(data, 'pursue', 'check-ins', key, 'state.json');
  const snapshotBytes = readFileSync(state);
  unlinkSync(original);

  const noNetwork = [
    "import { Socket } from 'node:net';",
    "import { Socket as DatagramSocket } from 'node:dgram';",
    "const rejectNetwork = () => process.exit(125);",
    "Socket.prototype.connect = rejectNetwork;",
    "DatagramSocket.prototype.connect = rejectNetwork;",
    "DatagramSocket.prototype.send = rejectNetwork;",
    "globalThis.fetch = rejectNetwork;",
  ].join('\n');
  const nodeOptions = [
    '--permission',
    '--allow-fs-read=' + target,
    '--allow-fs-read=' + data,
    '--import=data:text/javascript,' + encodeURIComponent(noNetwork),
  ];
  const start = performance.now();
  const report = spawnSync(process.execPath, [...nodeOptions, cli, 'report', ...args], {
    cwd: target, env: { ...process.env, ...env, NODE_OPTIONS: '' }, encoding: 'utf8', timeout: 1000,
  });
  const elapsed = performance.now() - start;

  assert.ifError(report.error);
  assert.equal(report.status, 0, report.stderr);
  assert.ok(elapsed < 1000, 'process entry and report took ' + elapsed + ' ms');
  assert.match(report.stdout, /Pursue check-in codex-session \| snapshot \d+s old \| stale/);
  assert.match(report.stdout, /Imperium sessions \(\d+s old\)\n  observed-test-worker working/);
  assert.deepEqual(readFileSync(state), snapshotBytes);
  assert.doesNotMatch(readFileSync(join(target, 'hooks/hooks.json'), 'utf8'), /pursue-checkin/);
});
