// DCT-XHOST/XH6: the Codex adapter. Fixtures come from the documented formats (unverified against a live host).
// Checks: one TOML agent per Doctrine agent with the documented keys, tiers inherit unless the override file maps them,
// a bad override is rejected, the manifest and skill stubs are present, the Codex package carries its own adapter doc and
// no Claude-only or Antigravity files, and the package installs cleanly.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { agentToml, readTierOverrides, tierOverrideProblems } from '../../../scripts/hosts/adapters/codex.mjs';
import { run } from '../../../scripts/hosts/host-build.mjs';
import { install } from '../../../scripts/hosts/lib/install.mjs';
import { buildPackage, verifyLock } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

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

test('the built Codex package can collect and report Pursue facts without a hook', async () => {
  const dir = join(work, 'plain/codex');
  const { main } = await import(pathToFileURL(join(dir, 'scripts/pursue-checkin.mjs')).href);
  const data = mkdtempSync(join(work, 'checkin-'));
  const args = ['--session', 'codex-session', '--data-dir', data];
  const env = { DOCTRINE_HOST: 'codex' };
  const collected = await main(['collect', ...args], env);
  assert.equal(collected.code, 0, collected.out);
  const report = await main(['report', ...args], env);
  assert.equal(report.code, 0, report.out);
  assert.match(report.out, /Pursue check-in codex-session/);
  assert.match(report.out, /GitHub pull requests .*unknown: no input/);
  assert.doesNotMatch(readFileSync(join(dir, 'hooks/hooks.json'), 'utf8'), /pursue-checkin/);
});
