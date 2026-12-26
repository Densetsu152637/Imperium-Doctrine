import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const repoRoot = new URL('../../../', import.meta.url);
const readRepo = (file) => readFileSync(new URL(file, repoRoot), 'utf8');
const skillPath = 'skills/ci-and-hardware/SKILL.md';
const leafPath = 'workflows/AGENTS.leaf.md';
const rootPath = 'workflows/AGENTS.root.md';

const equipment = readRepo(skillPath).match(/^## Equipment acceptance\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1];
assert.ok(equipment, 'the equipment acceptance procedure is available under its stable heading');

function workedRecord(record, criteria) {
  const workedExample = equipment.split(/^### /m).find((section) => section.startsWith(record + '\n'));
  assert.ok(workedExample, 'missing worked example ' + record);
  const rows = workedExample.split('\n').filter((line) => line.startsWith('| '));
  return criteria.map((criterion) => {
    const row = rows.find((line) => line.startsWith('| ' + criterion + ' |'));
    assert.ok(row, 'worked record must include ' + criterion);
    return row.split('|').slice(2, -1).map((cell) => cell.trim());
  });
}

test('equipment acceptance fails the synthetic narrow link even when device identity matches', () => {
  const [identity, width] = workedRecord('Narrow link and idle evidence', ['Identity', 'Negotiated width']);
  assert.equal(identity[0], identity[1]);
  assert.equal(identity[2], 'pass');
  assert.ok(Number(width[1].slice(1)) < Number(width[0].slice(1)));
  assert.equal(width[2], 'fail');
  assert.match(equipment, /Hold acceptance on the link mismatch/);
  assert.match(equipment, /Confirm the configured slot and its lane-sharing map/);
});

test('equipment acceptance keeps stability and recovery open after healthy synthetic idle evidence', () => {
  const [health, stability, backup] = workedRecord('Narrow link and idle evidence', [
    'Health at idle', 'Stability', 'Backup readiness',
  ]);
  assert.deepEqual(health, ['no alerts', 'no alerts', 'pass']);
  assert.deepEqual(stability, ['approved workload and observation window', 'idle only', 'unverified']);
  assert.deepEqual(backup, ['approved recovery evidence', 'unavailable', 'unverified']);
  assert.match(equipment, /Native proof is required for actual equipment acceptance/);
});

test('equipment acceptance checks topology and performance despite a healthy link and completed workload', () => {
  const [identity, link, workload, topology, performance] = workedRecord('Full-width link and completed workload', [
    'Identity', 'Negotiated link', 'Workload completion', 'Upstream path', 'Read throughput',
  ]);
  assert.deepEqual(identity, ['storage-A', 'storage-A', 'pass']);
  assert.deepEqual(link, ['8 GT/s at x4', '8 GT/s at x4', 'pass']);
  assert.deepEqual(workload, ['complete', 'complete', 'pass']);
  assert.notEqual(topology[0], topology[1]);
  assert.equal(topology[2], 'fail');
  assert.ok(Number.parseInt(performance[1], 10) < Number.parseInt(performance[0], 10));
  assert.equal(performance[2], 'fail');
  assert.match(equipment, /Compare observed upstream topology and measured performance with the plan in every acceptance run/);
  assert.match(equipment, /Hold acceptance on both criteria/);
});

const route = /^\| Planning or reviewing physical equipment acceptance \| \[Equipment acceptance\]\(([^)]+)\) \|$/m;

test('equipment acceptance standalone route preview resolves from the shared owner index', () => {
  const leaf = readRepo(leafPath);
  const root = readRepo(rootPath);
  const proposedRow = '| Planning or reviewing physical equipment acceptance | [Equipment acceptance](../skills/ci-and-hardware/SKILL.md#equipment-acceptance) |';
  const index = leaf.match(/^## Leaf index\r?\n([\s\S]*)/m)?.[1] ?? '';
  assert.match(index, /\| Extensive tests on shared hardware \|/);
  assert.match(root, /^Shared owners:.*\[leaf index\]\(AGENTS\.leaf\.md#leaf-index\)/m);

  // DISCOVERY owns the installed route. Exercise its proposed entry in memory until it is available.
  const preview = route.test(index) ? index : index + '\n' + proposedRow + '\n';
  const target = preview.match(route)?.[1];
  assert.ok(target, 'equipment planning has a standalone route');
  const link = new URL(target, new URL(leafPath, repoRoot));
  assert.equal(link.pathname, new URL(skillPath, repoRoot).pathname);
  assert.equal(link.hash, '#equipment-acceptance');
  assert.equal(route.test(preview.replace(route, '')), false);
});
