import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check } from '../../../scripts/check-docs.mjs';
import { LINK_RE, linkRel, section } from '../../../scripts/check-docs/markdown.mjs';
import { renderPackage } from '../../../scripts/hosts/lib/pack.mjs';
import { loadRegistry } from '../../../scripts/hosts/lib/registry.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const skill = 'skills/everyday-tasks/SKILL.md';
const guide = 'skills/everyday-tasks/files.md';
const read = (path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');
const links = (path, text) => [...text.matchAll(LINK_RE)].map((match) => linkRel(root, path, match[1]));
const body = (heading) => section(read(guide), heading).lines.join('\n');

test('an ordinary file request reaches the files guide and nearby requests do not', async () => {
  const leafRows = section(read('workflows/AGENTS.leaf.md'), 'Leaf index').lines;
  assert.match(leafRows.find((line) => line.startsWith('| Non-code personal work')), /doctrine:everyday-tasks/);
  assert.match(read(skill), /^Role: shared\..*non-code work for a person.*spreadsheets, files,/m);

  const rows = section(read(skill), 'Supporting files').lines.filter((line) => line.startsWith('| ['));
  const rowsFor = (request) => rows.filter((line) => request.test(line.split('|')[2]));
  const [files, ...others] = rowsFor(/organising or copying files/);
  assert.deepEqual(others, []);
  assert.deepEqual(links(skill, files), [guide]);
  // A letter or a health question in the same skill loads its own owner, not this guide.
  for (const nearby of [/email, chat message, letter/, /Medical, legal, financial/]) {
    assert.equal(rowsFor(nearby).length, 1);
    assert.ok(!links(skill, rowsFor(nearby)[0]).includes(guide));
  }
  // Repository files and dataset statistics keep their owners.
  assert.match(read(guide), /Source files in a repository stay with `doctrine:coding`/);
  assert.match(read(guide), /statistical claims about a dataset with \[data analysis\]/);
  assert.deepEqual(await check({ root, paths: [skill, guide] }), []);
});

test('every rendered host package carries the files guide', () => {
  const { hosts, errors } = loadRegistry(root);
  assert.deepEqual(errors, []);
  for (const host of hosts) assert.ok(renderPackage(host, { root }).contents.has(guide), `${host.id}: files guide`);
});

test('formats and exports are checked on the reopened output and can fail', () => {
  assert.match(body('Choose the formats'), /opening the export itself, not the master\. Fail it if/);
  const workbook = body('Verify a workbook and its export');
  assert.match(workbook, /row count.*control total/);
  assert.match(workbook, /leading zeros/);
  assert.match(workbook, /change one input/);
  assert.match(workbook, /40 rows.*39 rows fails even if the file opens/);
});

test('organising checks collisions, keeps originals and requires an equal verified count', () => {
  const steps = body('Organise files reversibly');
  assert.match(steps, /without letter case, no destination already exists/);
  assert.match(steps, /Copy rather than move, and never overwrite/);
  assert.match(steps, /passes only when all three are equal.*11 verified is a failure/);
  assert.match(steps, /Removing them needs the user's separate yes/);
});
