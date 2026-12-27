// The host registry: every hosts/<id>/host.json validates against hosts/host.schema.json, the registry derives the
// docs checker's host lists, and the per-package path filter honours the exclude list (F32).
import '../../sandbox-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG } from '../../../scripts/check-docs/config.mjs';
import { run } from '../../../scripts/hosts/host-build.mjs';
import { hostEntries, hostTokens, inPackage, loadRegistry, sectionSuffix } from '../../../scripts/hosts/lib/registry.mjs';
import { validate } from '../../../scripts/hosts/lib/schema.mjs';

const { hosts, errors } = loadRegistry();
const byId = Object.fromEntries(hosts.map((h) => [h.id, h]));

/** Copy the registry to a temp tree, apply `mutate(dir)`, and return the loaded registry. */
function mutated(mutate) {
  const dir = mkdtempSync(join(tmpdir(), 'xhost-registry-'));
  try {
    cpSync('hosts', join(dir, 'hosts'), { recursive: true });
    mutate(dir);
    return loadRegistry(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the shipped registry is valid and lists the four hosts', () => {
  assert.deepEqual(errors, []);
  assert.deepEqual(hosts.map((h) => h.id), ['antigravity', 'claude-code', 'codex', 'generic']);
});

test('host-build --list and --check succeed on the shipped registry', () => {
  const list = run(['--list']);
  assert.equal(list.code, 0);
  assert.equal(list.out.trim().split('\n').length, 4);
  assert.deepEqual(run(['--check']), { code: 0, out: 'ok: 4 hosts valid\n' });
  assert.equal(run([]).code, 2);
});

test('a host that breaks the schema is reported', () => {
  const m = mutated((d) => {
    const file = join(d, 'hosts/codex/host.json');
    const host = JSON.parse(readFileSync(file, 'utf8'));
    host.lane = 'bogus';
    delete host.entry;
    writeFileSync(file, JSON.stringify(host));
  });
  assert.ok(m.errors.some((e) => e.includes('hosts/codex/host.json') && e.includes('bogus')));
  assert.ok(m.errors.some((e) => e.includes('missing required "entry"')));
});

test('an id that differs from its directory is reported', () => {
  const m = mutated((d) => {
    const file = join(d, 'hosts/generic/host.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), id: 'other' }));
  });
  assert.ok(m.errors.some((e) => e.includes('does not match its directory')));
});

test('the schema checker rejects unexpected keys and wrong types', () => {
  const schema = { type: 'object', required: ['a'], additionalProperties: false, properties: { a: { type: 'string' } } };
  assert.deepEqual(validate({ a: 'x' }, schema), []);
  assert.equal(validate({ a: 1 }, schema).length, 1);
  assert.equal(validate({ a: 'x', b: 1 }, schema).length, 1);
  assert.equal(validate({}, schema).length, 1);
});

test('F31: the Claude host reproduces the docs checker lists unchanged', () => {
  assert.deepEqual(hostTokens(hosts), CONFIG.lanes.hostTokens);
  assert.ok(hostEntries(hosts).every((e) => CONFIG.lanes.hostEntries.includes(e)));
  assert.deepEqual(hostEntries(hosts), ['CLAUDE.md']);
  assert.equal(sectionSuffix(hosts).source, '\\((?:Claude) lane\\)\\s*$');
  assert.ok(CONFIG.lanes.sectionSuffix.test('## Hooks (Claude lane)'));
  assert.ok(sectionSuffix(hosts).test('## Hooks (Claude lane)'));
  assert.ok(!sectionSuffix(hosts).test('## Hooks (Codex lane)'));
});

test('F31: non-Claude hosts add no forbidden tokens and no lane label', () => {
  for (const id of ['codex', 'antigravity', 'generic']) {
    assert.deepEqual(byId[id].tokens, []);
    assert.equal(byId[id].laneLabel, '');
  }
});

test('F32: the Antigravity package holds no Gemini CLI file and no other host adapter', () => {
  const lane = (p) => (p.startsWith('scripts/hooks/hosts/') || p.startsWith('hosts/') ? byId.antigravity.lane : 'core');
  const ag = byId.antigravity;
  assert.equal(inPackage(ag, 'scripts/hooks/hosts/gemini-cli.mjs', lane), false);
  assert.equal(inPackage(ag, 'hosts/gemini-cli.md', lane), false);
  assert.equal(inPackage(ag, 'scripts/hooks/hosts/codex.mjs', lane), false);
  assert.equal(inPackage(ag, 'scripts/hooks/hosts/antigravity.mjs', lane), true);
  assert.equal(inPackage(ag, 'scripts/hooks/answer-guard.mjs', lane), false);
});

test('include lists win over the lane filter and exclude wins over include', () => {
  const host = { lane: 'codex', package: { include: ['scripts/hooks/lib'], exclude: ['scripts/hooks/lib/private'] } };
  const lane = () => 'claude';
  assert.equal(inPackage(host, 'scripts/hooks/lib/a.mjs', lane), true);
  assert.equal(inPackage(host, 'scripts/hooks/lib/private/b.mjs', lane), false);
  assert.equal(inPackage(host, 'scripts/other.mjs', lane), false);
});

test('Claude stays unchanged by the registry: it has no included or excluded packaging', () => {
  assert.deepEqual(byId['claude-code'].package.include, []);
  assert.deepEqual(byId['claude-code'].package.exclude, []);
  assert.equal(byId['claude-code'].persona.optIn, false);
  assert.deepEqual(byId['claude-code'].tiers.map, { economy: 'haiku', specialist: 'sonnet', frontier: 'opus' });
  for (const id of ['codex', 'antigravity', 'generic']) assert.equal(byId[id].persona.optIn, true);
});
