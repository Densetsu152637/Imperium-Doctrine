import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { run } from '../../scripts/plan.mjs';
import { readyNodes } from '../../scripts/plan/graph.mjs';
import { parseEcosystemRoadmap } from '../../scripts/plan/roadmap-import.mjs';
import { newNode } from '../../scripts/plan/schema.mjs';
import { makeTmp, rmTmp } from '../hooks/helpers.mjs';

const fixture = fileURLToPath(new URL('fixture/ecosystem-roadmap.md', import.meta.url));
const source = 'https://github.com/owner/repo/blob/revision/docs/plans/roadmap.md';
const aliasMap = [
  '| Old ID | Revision 11.0 target | Group | Revision 10.17 status | Revision 10.17 depends on |',
  '| --- | --- | --- | --- | --- |',
  '| ai#355 | [ai#330](ecosystem-roadmap.md#pr-node-ai330) | build | done | none |',
  '| J1 | gate J1 (group build) | build | pending | ai#355 |',
  '| BUG/ALIAS | issue Imperium-AI#23 | build | pending | none |',
].join('\n');

test('roadmap import preserves aliases, issue moves, hard edges and operational gates', (t) => {
  const dir = makeTmp('doctrine-roadmap-');
  t.after(() => rmTmp(dir));
  const aliases = path.join(dir, 'aliases.md');
  fs.writeFileSync(aliases, aliasMap);
  const command = (...args) => run([...args, '--plan', dir, '--json']);
  const result = (...args) => {
    const r = command(...args);
    assert.ok(r.ok, r.error);
    assert.equal(r.code, 0, r.value);
    return JSON.parse(r.value);
  };
  const imported = result('import-md', fixture, '--source-ref', source, '--alias-map', aliases);
  assert.deepEqual([imported.imported, imported.edges, imported.gates, imported.moves, imported.source.historicalIdsVerified], [2, 1, 2, 1, 3]);
  const node = result('show', 'ai#355');
  assert.equal(node.id, 'ai#330');
  assert.equal(node.size, 'minor-set');
  assert.equal(node.owner, 'leaf');
  assert.deepEqual(node.prs, ['Densetsu152637/Imperium-AI#330', 'Densetsu152637/Imperium-Research#21']);
  assert.deepEqual(node.acceptance, [{ done: true, origin: 'ai#355', text: 'Verify [the original checks](#original-checks).\nA continuation.' }]);
  assert.equal(result('show', 'BUG/ALIAS').ref, 'Densetsu152637/Imperium-AI#23');
  assert.deepEqual(result('show', 'BUILD/2').depends, ['ai#330']);
  assert.deepEqual(result('gate', 'show', 'J2').dependsOnGates, ['J1']);
  assert.deepEqual(result('ready'), []);
  assert.match(command('gate', 'close', 'J2').error, /still needs gate J1/);
  result('gate', 'close', 'J1');
  result('gate', 'close', 'J2');
  assert.deepEqual(result('ready'), ['BUILD/2']);

  result('render');
  const rendered = fs.readFileSync(path.join(dir, 'render', 'plan.md'), 'utf8');
  assert.ok(rendered.includes(source + '#original-checks'));
  assert.ok(rendered.includes('https://github.com/owner/repo/blob/revision/docs/design/sample.md#entry'));
  assert.ok(rendered.includes('A former acceptance check.'));
  assert.equal(result('check').errors, 0);
});

test('roadmap import rejects mismatches in declared counts, gate syntax and historical aliases', () => {
  const text = fs.readFileSync(fixture, 'utf8');
  assert.match(parseEcosystemRoadmap(text.replace('2 nodes, 1 edges', '2 nodes, 2 edges')).error, /declares/);
  assert.match(parseEcosystemRoadmap(text.replace(/every input is done: gate J1/, 'every input is done: gate GHOST')).error, /invalid input/);
  assert.match(parseEcosystemRoadmap(text, { sourceRef: source, aliasMap: aliasMap.replace('gate J1', 'gate J2') }).error, /alias map disagrees/);
});

const roadmapReadyIds = (rows, gates = []) => {
  const nodes = rows.map(([id, importedStatus, fields]) => newNode({ id, source: { status: importedStatus }, ...fields }));
  const plan = { source: { ref: source, revision: '11.7' }, gates };
  return readyNodes(plan, new Map(nodes.map((node) => [node.id, node]))).map(({ id }) => id);
};

test('roadmap ready excludes stand-alone qualified and external input nodes', () => {
  const rows = [
    ['optional', 'pending (optional)'], ['deferred', 'pending (deferred, security-critical)'],
    ['candidate', 'pending (candidate)'], ['measured', 'pending (only when measured)'],
    ['input', 'pending', { kind: 'input' }], ['unrefined', 'pending', { kind: 'unrefined' }],
    ['security', 'pending (security-critical)'], ['pilot', 'pending (pilot, REVIEW-2 waived)'],
    ['live', 'pending'], ['done', 'pending', { status: 'done' }],
  ];
  assert.deepEqual(roadmapReadyIds(rows), ['live', 'pilot', 'security']);
});

test('roadmap ready follows demand through qualified inputs after side prerequisites finish', () => {
  const rows = (sideStatus, leafStatus = 'pending') => [
    ['root', 'pending', { depends: ['bridge', 'side'] }],
    ['bridge', 'pending (optional)', { depends: ['leaf', 'side'] }],
    ['leaf', 'pending (candidate)', { status: leafStatus }],
    ['side', 'pending', { status: sideStatus }],
  ];
  assert.deepEqual(roadmapReadyIds(rows('in progress')), []);
  assert.deepEqual(roadmapReadyIds(rows('done')), ['leaf']);
  assert.deepEqual(roadmapReadyIds(rows('done', 'done')), ['bridge']);
  assert.deepEqual(roadmapReadyIds(rows('done', 'blocked')), []);
  assert.deepEqual(roadmapReadyIds(rows('done', 'owner-deferred')), []);
  assert.deepEqual(roadmapReadyIds(rows('done'), [{ open: true, nodes: ['bridge'], groups: [] }]), []);
});
