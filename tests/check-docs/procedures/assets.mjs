import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkEvals } from '../../../scripts/check-docs/evals.mjs';
import { collectSkills } from '../../../scripts/check-docs/skills.mjs';
import { LINK_RE, linkRel, roleOf, section, stripCode } from '../../../scripts/check-docs/markdown.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const leaf = 'workflows/AGENTS.leaf.md';
const skill = 'skills/asset-design/SKILL.md';
const assetOwner = 'doctrine:asset-design';
const mediaOwner = 'doctrine:media-analysis';
const mediaSkill = 'skills/media-analysis/SKILL.md';
const assetCue = 'Author original';
const inspectionCue = 'Actual images, audio or video';
const authoring = [
  { request: 'Make an original editable 3D model from this photo and export a GLB.', cue: '3D models', label: '3D models', guide: '3d-models.md' },
  { request: 'Draw an original flat SVG badge with editable groups and export a PNG.', cue: '2D assets', label: '2D assets', guide: '2d-assets.md' },
  { request: 'Draw a four-frame sprite sheet on a 16 × 16 grid and record timing.', cue: 'sprite sheets', label: 'Pixel art', guide: 'pixel-art.md' },
  { request: 'Use doctrine:asset-design to draw one original 16 × 16 inventory icon.', cue: 'pixel art', label: 'Pixel art', guide: 'pixel-art.md' },
];

function links(file, text) {
  return stripCode(text).flatMap((line) => [...line.matchAll(LINK_RE)].map(([, url]) => ({
    path: linkRel(root, file, url), anchor: url.split('#')[1],
  })));
}

// These fixtures interpret the request against the checked-in prose index.
function rowsForCue(index, cue) {
  return (section(index, 'Leaf index')?.lines ?? [])
    .filter((line) => line.startsWith('| '))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    .filter(([trigger]) => trigger.includes(cue));
}

function sharedOwners(index, cue) {
  return rowsForCue(index, cue).flatMap(([, load]) => load.match(/doctrine:[a-z-]+/g) ?? []);
}

function authoringGuide(index, entry, { cue, label }) {
  if (rowsForCue(index, cue).length !== 1 || sharedOwners(index, cue).join() !== assetOwner) return null;
  if (rowsForCue(index, assetCue).length !== 1 || sharedOwners(index, assetCue).join() !== assetOwner) return null;
  const rows = entry.split('\n').filter((line) => line.startsWith(`- [${label}]`));
  if (rows.length !== 1) return null;
  const [row] = rows;
  const targets = links(skill, row);
  return targets.length === 1 ? targets[0].path : null;
}

for (const entrance of ['workflows/AGENTS.root.md', leaf]) {
  test(`ASSETS: ${basename(entrance, '.md')} reaches the intended production guide through the shared index`, async (t) => {
    const index = read(leaf);
    const entry = read(skill);
    const common = links('AGENTS.md', read('AGENTS.md'));
    assert.ok(common.some(({ path }) => path === entrance), entrance);
    assert.ok(links(entrance, read(entrance)).some(({ path, anchor }) => path === leaf && anchor === 'leaf-index'), entrance);
    assert.equal(roleOf(entry), 'shared');
    for (const scenario of authoring) {
      await t.test(scenario.request, () => {
        const expected = `skills/asset-design/${scenario.guide}`;
        assert.equal(authoringGuide(index, entry, scenario), expected);
        assert.equal(roleOf(read(expected)), 'shared');
      });
    }
  });
}

test('ASSETS: deletion of any distinct authoring cue breaks only the affected guide route', () => {
  const entry = read(skill);
  const index = read(leaf);
  for (const scenario of authoring) {
    const [row] = rowsForCue(index, scenario.cue);
    assert.ok(row, scenario.cue);
    const before = `| ${row[0]} | ${row[1]} |`;
    const mutant = index.replace(before, before.replace(scenario.cue, ''));
    assert.notEqual(mutant, index);
    assert.equal(authoringGuide(mutant, entry, scenario), null, scenario.request);
    for (const other of authoring.filter((item) => item !== scenario)) {
      assert.equal(authoringGuide(mutant, entry, other), `skills/asset-design/${other.guide}`, other.request);
    }
  }
  const withoutIntent = index.replace(assetCue, 'Mentions');
  assert.notEqual(withoutIntent, index);
  for (const scenario of authoring) assert.equal(authoringGuide(withoutIntent, entry, scenario), null);
});

test('ASSETS: wrong and missing guide links fail even when the other modes are still present', () => {
  const index = read(leaf);
  const entry = read(skill);
  for (const scenario of authoring.slice(0, 3)) {
    const oldLink = `[${scenario.label}](${scenario.guide})`;
    assert.ok(entry.includes(oldLink));
    const missing = entry.replace(oldLink, scenario.label);
    const wrong = entry.replace(oldLink, `[${scenario.label}](SKILL.md)`);
    assert.equal(authoringGuide(index, missing, scenario), null, scenario.request);
    assert.equal(authoringGuide(index, wrong, scenario), skill, scenario.request);
    for (const neighbor of authoring.slice(0, 3).filter((item) => item !== scenario)) {
      assert.equal(authoringGuide(index, wrong, neighbor), `skills/asset-design/${neighbor.guide}`);
    }
  }
});

test('ASSETS: reference-only, video timing, UI review and partner writing use their existing owners', () => {
  const index = read(leaf);
  const nearMisses = [
    { cue: inspectionCue, owner: mediaOwner },
    { cue: 'supplied video timebase', owner: mediaOwner },
    { cue: 'UI implementation, tweak or review', owner: 'doctrine:user-journeys' },
    { cue: 'partner communications', owner: 'doctrine:everyday-tasks' },
  ];
  for (const { cue, owner } of nearMisses) {
    assert.equal(rowsForCue(index, cue).length, 1, cue);
    assert.deepEqual(sharedOwners(index, cue), [owner], cue);
  }
});

test('ASSETS: inspect a photo notch through vision and author the requested layered badge through 2D', () => {
  const index = read(leaf);
  const entry = read(skill);
  const [badge] = authoring.filter(({ cue }) => cue === '2D assets');
  const explicitInspection = entry.split('\n').find((line) => line.includes('explicit request to inspect a reference'));
  assert.ok(explicitInspection);
  assert.match(explicitInspection, /Inspection alone uses media analysis/);
  assert.ok(links(skill, explicitInspection).some(({ path }) => path === mediaSkill));
  const vision = read(mediaSkill).split('\n').find((line) => line.startsWith('- [Vision]'));
  assert.ok(vision);
  assert.ok(links(mediaSkill, vision).some(({ path }) => path === 'skills/media-analysis/vision.md'));
  assert.deepEqual(sharedOwners(index, inspectionCue), [mediaOwner]);
  assert.equal(authoringGuide(index, entry, badge), 'skills/asset-design/2d-assets.md');

  const withoutInspection = index.replace(inspectionCue, 'Inspection cue omitted');
  assert.notEqual(withoutInspection, index);
  assert.deepEqual(sharedOwners(withoutInspection, inspectionCue), []);
  assert.equal(authoringGuide(withoutInspection, entry, badge), 'skills/asset-design/2d-assets.md');
});

test('ASSETS: the docs checker rejects a missing eval prompt', () => {
  const skillsDir = readdirSync(join(root, 'skills'));
  const skillFiles = skillsDir.map((name) => `skills/${name}/SKILL.md`).filter((path) => existsSync(join(root, path)));
  const evalPrompt = 'evals/asset-design-skill/prompt.md';
  const repo = {
    skills: collectSkills(skillFiles, read),
    has: (path) => existsSync(join(root, path)),
    read,
  };
  const diagnostics = [];
  const add = (_level, file, _line, message) => diagnostics.push({ file, message });
  checkEvals({ ...repo, add });
  assert.deepEqual(diagnostics, []);
  checkEvals({ ...repo, add, has: (path) => path !== evalPrompt && repo.has(path) });
  assert.deepEqual(diagnostics.map(({ file }) => file), [skill]);
  assert.match(diagnostics[0].message, /asset-design.*has no evals\/asset-design-skill case/);
});
