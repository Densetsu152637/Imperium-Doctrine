// DCT-XHOST/XH7: the Antigravity adapter. Fixtures come from the documented formats (unverified against a live host).
// Checks: one Markdown agent per Doctrine agent with the documented keys and `model: inherit` by default, the override file
// pins only the tiers it names and only to inherit, flash or pro, a bad file is refused, the manifest, skill stubs and
// rules entry are present and under the documented cap, the package holds its own adapter doc and no other host's, and it installs.
import '../../sandbox-home.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES_CAP_BYTES } from '../../../scripts/hosts/adapters/antigravity.mjs';
import { GOOGLE_MODELS, googleAgentMarkdown, googleTierProblems } from '../../../scripts/hosts/adapters/google.mjs';
import { run } from '../../../scripts/hosts/host-build.mjs';
import { frontmatterObject } from '../../../scripts/hosts/lib/frontmatter.mjs';
import { install } from '../../../scripts/hosts/lib/install.mjs';
import { buildPackage, verifyLock } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const root = join(HERE, '../../..');
const anti = loadRegistry(root).hosts.find((h) => h.id === 'antigravity');
const DOCUMENTED_KEYS = new Set(['name', 'description', 'model']);
let work;

before(() => { work = mkdtempSync(join(tmpdir(), 'xhost-anti-')); });
after(() => rmSync(work, { recursive: true, force: true }));

const agentFiles = (dir) => readdirSync(join(dir, '.agents/agents')).sort();
const tierOf = (a) => /^tier: (\w+)$/m.exec(readFileSync(join(root, 'agents', `${a}.md`), 'utf8'))[1];

test('the documented fixture has the documented keys only and a documented model', () => {
  const doc = frontmatterObject(readFileSync(join(HERE, 'fixtures/agent.documented.md'), 'utf8'));
  for (const k of Object.keys(doc)) assert.ok(DOCUMENTED_KEYS.has(k), k);
  assert.ok(GOOGLE_MODELS.includes(doc.model));
});

test('one agent file per Doctrine agent, documented keys only, model inherit by default', () => {
  const { dir } = buildPackage(anti, { root, out: join(work, 'plain') });
  const agents = readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(agentFiles(dir), agents.map((a) => `doctrine-${a}.md`));
  for (const a of agents) {
    const text = readFileSync(join(dir, `.agents/agents/doctrine-${a}.md`), 'utf8');
    const fm = frontmatterObject(text);
    for (const k of Object.keys(fm)) assert.ok(DOCUMENTED_KEYS.has(k), `${a}: ${k}`);
    assert.equal(fm.name, `doctrine-${a}`);
    assert.equal(fm.model, 'inherit', `${a} must inherit`);
    assert.ok(fm.description.length > 10 && text.length > 400, a);
    assert.ok(!text.includes('${CLAUDE_PLUGIN_ROOT}'), `${a} keeps a plugin-root path`);
    assert.equal((text.match(/^---$/gm) ?? []).length, 2, `${a} frontmatter is not closed once`);
  }
  assert.deepEqual(verifyLock(dir), []);
});

test('an override file pins the model for the agents of that tier only; effort is ignored', () => {
  const tiers = JSON.parse(readFileSync(join(HERE, 'fixtures/tiers.override.json'), 'utf8'));
  const { dir } = buildPackage(anti, { root, out: join(work, 'tiered'), tiers });
  let pinned = 0;
  for (const f of agentFiles(dir)) {
    const a = f.slice('doctrine-'.length, -'.md'.length);
    const text = readFileSync(join(dir, '.agents/agents', f), 'utf8');
    const fm = frontmatterObject(text);
    assert.equal(fm.model, tiers[tierOf(a)]?.model ?? 'inherit', `${a} (${tierOf(a)})`);
    assert.ok(!/effort/i.test(text.split('\n---\n')[0]), `${a} carries an effort key`);
    if (fm.model !== 'inherit') pinned += 1;
  }
  assert.ok(pinned > 0, 'the fixture pins no agent');
});

test('a bad override file is refused, by the validator and by the CLI', () => {
  assert.deepEqual(googleTierProblems(null), []);
  assert.deepEqual(googleTierProblems({}), []);
  assert.deepEqual(googleTierProblems({ economy: { model: 'pro', effort: 'high' } }), []);
  assert.match(googleTierProblems({ ultra: {} })[0], /unknown tier/);
  assert.match(googleTierProblems({ economy: { model: 'gpt' } })[0], /model must be one of/);
  assert.match(googleTierProblems({ economy: { speed: 1 } })[0], /unknown key/);
  assert.match(googleTierProblems({ economy: 3 })[0], /must be an object/);
  assert.match(googleTierProblems([])[0], /JSON object/);
  const bad = join(work, 'bad.json');
  writeFileSync(bad, JSON.stringify({ economy: { model: 'ultra' } }));
  const r = run(['--build', '--host', 'antigravity', '--out', join(work, 'cli-bad'), '--tiers', bad]);
  assert.equal(r.code, 1);
  assert.match(r.out, /antigravity: tier "economy": model must be one of/);
  assert.equal(existsSync(join(work, 'cli-bad')), false);
  writeFileSync(bad, '{not json');
  assert.equal(run(['--build', '--host', 'antigravity', '--out', join(work, 'cli-bad'), '--tiers', bad]).code, 1);
});

test('the CLI builds with a valid override file', () => {
  const r = run(['--build', '--host', 'antigravity', '--out', join(work, 'cli-ok'), '--tiers', join(HERE, 'fixtures/tiers.override.json')]);
  assert.equal(r.code, 0, r.out);
  assert.match(readFileSync(join(work, 'cli-ok/antigravity/.agents/agents/doctrine-implementer.md'), 'utf8'), /^model: (inherit|flash|pro)$/m);
});

test('agent text with a colon in the description survives the frontmatter encoding', () => {
  const src = '---\nname: x\ndescription: "Doctrine leaf: it says hi"\ntier: economy\n---\nBody line\n';
  const out = googleAgentMarkdown('x', src, { economy: { model: 'flash' } }, 'test');
  const fm = frontmatterObject(out);
  assert.equal(fm.name, 'doctrine-x');
  assert.equal(fm.model, 'flash');
  assert.ok(out.trimEnd().endsWith('Body line'));
});

test('the package has the manifest, skill stubs, rules entry under the cap, its adapter doc and no other host adapter', () => {
  const dir = join(work, 'plain/antigravity');
  const manifest = JSON.parse(readFileSync(join(dir, 'antigravity-package.json'), 'utf8'));
  assert.equal(manifest.name, 'doctrine');
  assert.equal(manifest.rules, 'AGENTS.md');
  assert.deepEqual(manifest.skills, ['.agents/skills']);
  assert.equal(manifest.agents, '.agents/agents');
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.ok(existsSync(join(dir, '.agents/skills/coding/SKILL.md')));
  assert.ok(existsSync(join(dir, 'skills/coding/SKILL.md')));
  assert.ok(readFileSync(join(dir, 'AGENTS.md')).length < RULES_CAP_BYTES);
  assert.ok(existsSync(join(dir, 'hosts/antigravity.md')));
  for (const other of ['claude-code', 'codex', 'gemini-cli']) assert.equal(existsSync(join(dir, `hosts/${other}.md`)), false, other);
  assert.equal(existsSync(join(dir, '.codex')), false);
  assert.equal(existsSync(join(dir, 'hooks')), false);
  assert.equal(existsSync(join(dir, 'hooks.example.json')), true);
  assert.equal(existsSync(join(dir, 'scripts/hooks/git-guard.mjs')), true);
});

test('registry: Antigravity declares the opt-in shell guard, inherited tiers, opt-in persona', () => {
  assert.equal(anti.hooks.mode, 'native');
  assert.equal(anti.guards['git-guard'], 'hook');
  assert.equal(anti.guards['skill-guard'], 'command');
  assert.equal(anti.tiers.mode, 'inherit');
  assert.equal(anti.persona.optIn, true);
  assert.equal(anti.status, 'unverified');
});

test('the Antigravity package installs into a project directory', () => {
  const target = mkdtempSync(join(work, 'target-'));
  install(join(work, 'plain/antigravity'), target);
  assert.ok(existsSync(join(target, '.agents/agents/doctrine-critic.md')));
  assert.ok(existsSync(join(target, 'AGENTS.md')));
});

test('the Codex package is unaffected: no Antigravity files', () => {
  const codex = loadRegistry(root).hosts.find((h) => h.id === 'codex');
  const { dir } = buildPackage(codex, { root, out: join(work, 'codex') });
  assert.equal(existsSync(join(dir, '.agents/agents')), false);
  assert.equal(existsSync(join(dir, 'antigravity-package.json')), false);
});
